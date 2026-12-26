import { Router, type Response } from 'express';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve as resolveNodePath, dirname, extname, join, basename } from 'node:path';
import { AGENTS, getAgentInfo } from '../registry/agents.js';
import { getEnabledPaths, type ResolvedPathEntry } from '../registry/pathRegistry.js';
import {
  isLinkedSkillPath,
  readFrontmatter,
  sanitizeSkillSlug,
  scanSkillsDir,
  skillSlugFromPath,
} from '../scanner/skillsScanner.js';
import type { SkillsDirResult } from '../scanner/types.js';
import { OperationError } from '../writer/errors.js';
import { createSkillAccess, entryBase, type SkillAccess } from '../writer/skillAccess.js';
import {
  SkillCopyError,
  executeFolderCopy,
  planFolderCopy,
  summarizePlan,
  type FolderCopyPlan,
} from '../writer/skillFolderCopy.js';
import {
  SkillWriteConflictError,
  hashContent,
  listSkillBackups,
  readSkillBackupContent,
  readSkillSnapshot,
  safeWriteSkillFile,
  type SafeSkillWriteOptions,
  type SkillBackupEntry,
  type WriteRecord,
} from '../writer/skillsWriter.js';

const router: ReturnType<typeof Router> = Router();

/** Extensions the skills editor may create or overwrite. */
const WRITABLE_EXTENSIONS = new Set(['.md', '.mdc', '.markdown', '.txt']);

/** Global skills are only written when the request says so explicitly. */
function needsConfirmation(target: SkillAccess, body: Record<string, unknown>): boolean {
  return target.requiresGlobalConfirm && body.confirmGlobal !== true;
}

function skillRecord(
  target: SkillAccess,
  action: WriteRecord['action'],
  source?: SkillAccess,
): WriteRecord {
  return {
    area: 'skill',
    action,
    item: skillSlugFromPath(target.path),
    logicalId: `skill:${target.path}`,
    scope: target.requiresGlobalConfirm ? 'global' : 'project',
    agent: target.entry.agent,
    sourceAgent: source?.entry.agent,
  };
}

function loadEnabledPaths(cwd?: string): ResolvedPathEntry[] | null {
  try {
    return getEnabledPaths(cwd);
  } catch {
    return null;
  }
}

function sendRegistryError(res: Response): void {
  res.status(500).json({ error: 'registry_load_failed', message: 'Failed to load path registry' });
}

function isWritableExtension(filePath: string): boolean {
  return WRITABLE_EXTENSIONS.has(extname(filePath).toLowerCase());
}

interface ConflictTokens {
  options: SafeSkillWriteOptions;
  invalid?: string;
}

function parseConflictTokens(body: Record<string, unknown>): ConflictTokens {
  const options: SafeSkillWriteOptions = {};
  if (Object.prototype.hasOwnProperty.call(body, 'expectedLastModified')) {
    const value = body.expectedLastModified;
    if (value !== null && typeof value !== 'string') {
      return { options, invalid: 'expectedLastModified must be a string or null' };
    }
    options.expectedLastModified = value;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'expectedContentHash')) {
    const value = body.expectedContentHash;
    if (value !== null && typeof value !== 'string') {
      return { options, invalid: 'expectedContentHash must be a string or null' };
    }
    options.expectedContentHash = value;
  }
  return { options };
}

function conflictBody(snapshot: ReturnType<typeof readSkillSnapshot>): Record<string, unknown> {
  return {
    path: snapshot.path,
    exists: snapshot.exists,
    content: snapshot.content,
    lastModified: snapshot.lastModified,
    contentHash: snapshot.contentHash,
  };
}

function sendConflict(res: Response, err: SkillWriteConflictError): void {
  const current = conflictBody(err.current);
  res.status(409).json({
    error: 'conflict',
    message: err.message,
    current,
    destination: current,
  });
}

function sendSkillError(res: Response, err: unknown, fallbackCode: string): void {
  if (err instanceof SkillWriteConflictError) {
    sendConflict(res, err);
    return;
  }
  const statusCode =
    typeof err === 'object' && err !== null && 'statusCode' in err
      ? Number((err as { statusCode?: unknown }).statusCode)
      : 500;
  const code =
    err instanceof OperationError || (err as { code?: unknown } | null)?.code === 'path_changed'
      ? String((err as { code: unknown }).code)
      : statusCode === 404
        ? 'not_found'
        : statusCode === 400
          ? 'invalid_request'
          : fallbackCode;
  res.status(statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
    error: code,
    message: err instanceof Error ? err.message : String(err),
    ...(err instanceof OperationError ? err.details : {}),
  });
}

router.get('/', (req, res) => {
  const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : undefined;

  let enabledPaths;
  try {
    enabledPaths = getEnabledPaths(cwd);
  } catch {
    res
      .status(500)
      .json({ error: 'registry_load_failed', message: 'Failed to load path registry' });
    return;
  }

  const skillsDirs = enabledPaths.filter((e) => e.type === 'skills-dir');

  const access = createSkillAccess(enabledPaths);
  const global: SkillsDirResult[] = [];
  const project: SkillsDirResult[] = [];

  for (const entry of skillsDirs) {
    if (!existsSync(entry.resolvedPath)) continue;

    try {
      const scanned = scanSkillsDir(entry.resolvedPath, entry.scope);
      const dirNeedsConfirm = access.requiresGlobalConfirm(entry, entryBase(entry));
      const result: SkillsDirResult & { writable: boolean; requiresGlobalConfirm: boolean } = {
        ...scanned,
        skills: scanned.skills.map((skill) => ({
          ...skill,
          requiresGlobalConfirm: access.requiresGlobalConfirm(entry, skill.absolutePath),
        })),
        agentId: entry.agent,
        agentLabel: getAgentInfo(entry.agent)?.label ?? entry.label,
        writable: !dirNeedsConfirm,
        requiresGlobalConfirm: dirNeedsConfirm,
      };
      if (result.skills.length === 0) continue;

      if (entry.scope === 'global') {
        global.push(result);
      } else {
        project.push(result);
      }
    } catch {
      // Skip directories that fail to scan
    }
  }

  res.status(200).json({ global, project });
});

router.get('/destinations', (req, res) => {
  const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : undefined;
  const enabledPaths = loadEnabledPaths(cwd);
  if (!enabledPaths) {
    sendRegistryError(res);
    return;
  }

  const access = createSkillAccess(enabledPaths);
  const destinations = enabledPaths
    .filter((entry) => entry.type === 'skills-dir')
    .map((entry) => ({
      id: entry.id,
      label: entry.label,
      agentId: entry.agent,
      agentLabel: getAgentInfo(entry.agent)?.label ?? entry.label,
      path: entryBase(entry),
      scope: entry.scope,
      writable: !access.requiresGlobalConfirm(entry, entryBase(entry)),
      requiresGlobalConfirm: access.requiresGlobalConfirm(entry, entryBase(entry)),
      exists: existsSync(entryBase(entry)),
    }));

  // Say which tools can't be chosen instead of leaving them out silently.
  const covered = new Set(destinations.map((destination) => destination.agentId));
  const unavailable = AGENTS.filter((agent) => !covered.has(agent.id)).map((agent) => agent.label);

  res.status(200).json({ destinations, unavailable });
});

router.get('/file', (req, res) => {
  const requestedPath = typeof req.query.path === 'string' ? req.query.path : null;

  if (!requestedPath) {
    res.status(400).json({ error: 'missing_param', message: 'Query parameter "path" is required' });
    return;
  }

  const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : undefined;
  const resolvedRequested = resolveNodePath(requestedPath);

  const enabledPaths = loadEnabledPaths(cwd);
  if (!enabledPaths) {
    sendRegistryError(res);
    return;
  }

  const target = createSkillAccess(enabledPaths).resolve(resolvedRequested);
  if (!target) {
    res.status(403).json({
      error: 'path_not_allowed',
      message: "The requested path is not within the registry's declared paths",
    });
    return;
  }

  if (!existsSync(target.realPath)) {
    res.status(404).json({
      error: 'file_not_found',
      message: `File not found: ${resolvedRequested}`,
    });
    return;
  }

  let content: string;
  let lastModified: string;
  let contentHash: string;

  try {
    if (!statSync(target.realPath).isFile()) {
      res.status(400).json({ error: 'not_a_file', message: 'Path is not a file' });
      return;
    }
    content = readFileSync(target.realPath, 'utf-8');
    const stat = statSync(target.realPath);
    lastModified = stat.mtime.toISOString();
    contentHash = hashContent(content);
  } catch (err) {
    res.status(500).json({
      error: 'read_failed',
      message: `Failed to read file: ${err instanceof Error ? err.message : String(err)}`,
    });
    return;
  }

  res.status(200).json({
    path: resolvedRequested,
    content,
    lastModified,
    contentHash,
    scope: target.entry.scope,
    writable: !target.requiresGlobalConfirm,
    requiresGlobalConfirm: target.requiresGlobalConfirm,
    realPath: target.realPath,
    isSymlink: isLinkedSkillPath(entryBase(target.entry), resolvedRequested),
  });
});

router.post('/file', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const { path: requestedPath, content } = body;

  if (!requestedPath || typeof requestedPath !== 'string') {
    res.status(400).json({ error: 'missing_param', message: 'Body parameter "path" is required' });
    return;
  }

  if (content === undefined || content === null || typeof content !== 'string') {
    res
      .status(400)
      .json({ error: 'missing_param', message: 'Body parameter "content" is required' });
    return;
  }

  const cwd = typeof body.cwd === 'string' ? body.cwd : undefined;
  const resolvedPath = resolveNodePath(requestedPath);

  if (!isWritableExtension(resolvedPath)) {
    res.status(400).json({
      error: 'invalid_extension',
      message: `Only ${[...WRITABLE_EXTENSIONS].join(', ')} files can be written`,
    });
    return;
  }

  const enabledPaths = loadEnabledPaths(cwd);
  if (!enabledPaths) {
    sendRegistryError(res);
    return;
  }

  const target = createSkillAccess(enabledPaths).resolve(resolvedPath);
  if (!target) {
    res.status(403).json({
      error: 'path_not_allowed',
      message: 'Path is not within a registry-declared skills directory',
    });
    return;
  }

  if (!isWritableExtension(target.realPath)) {
    res.status(400).json({
      error: 'invalid_extension',
      message: 'The link target is not a file type that can be written',
    });
    return;
  }

  // Editing or creating a global skill affects every project, so it is opt-in.
  if (needsConfirmation(target, body)) {
    res.status(403).json({
      error: 'readonly',
      message: 'Shared (global) skills are read-only unless "confirmGlobal" is true',
    });
    return;
  }

  const { options, invalid } = parseConflictTokens(body);
  if (invalid) {
    res.status(400).json({ error: 'invalid_body', message: invalid });
    return;
  }

  try {
    const result = safeWriteSkillFile(resolvedPath, content, {
      ...options,
      realPath: target.realPath,
      record: skillRecord(target, existsSync(target.realPath) ? 'edit' : 'create'),
    });
    res.status(200).json({
      path: result.path,
      realPath: result.realPath,
      content: result.content,
      lastModified: result.lastModified,
      contentHash: result.contentHash,
      backupPath: result.backupPath,
      operationId: result.operationId,
      undoId: result.created ? result.operationId : null,
    });
  } catch (err) {
    sendSkillError(res, err, 'write_failed');
  }
});

router.get('/backups', (req, res) => {
  const requestedPath = typeof req.query.path === 'string' ? req.query.path : null;
  if (!requestedPath) {
    res.status(400).json({ error: 'missing_param', message: 'Query parameter "path" is required' });
    return;
  }

  const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : undefined;
  const resolvedPath = resolveNodePath(requestedPath);
  const enabledPaths = loadEnabledPaths(cwd);
  if (!enabledPaths) {
    sendRegistryError(res);
    return;
  }

  const target = createSkillAccess(enabledPaths).resolve(resolvedPath);
  if (!target) {
    res.status(403).json({
      error: 'path_not_allowed',
      message: "The requested path is not within the registry's declared paths",
    });
    return;
  }

  try {
    const backups: SkillBackupEntry[] = listSkillBackups(resolvedPath, target.realPath);
    res.status(200).json({
      path: resolvedPath,
      backups,
      writable: !target.requiresGlobalConfirm,
      requiresGlobalConfirm: target.requiresGlobalConfirm,
    });
  } catch (err) {
    sendSkillError(res, err, 'backups_list_failed');
  }
});

router.get('/backups/content', (req, res) => {
  const requestedPath = typeof req.query.path === 'string' ? req.query.path : null;
  const filename = typeof req.query.filename === 'string' ? req.query.filename : null;
  if (!requestedPath || !filename) {
    res.status(400).json({
      error: 'missing_param',
      message: 'Query parameters "path" and "filename" are required',
    });
    return;
  }

  const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : undefined;
  const resolvedPath = resolveNodePath(requestedPath);
  const enabledPaths = loadEnabledPaths(cwd);
  if (!enabledPaths) {
    sendRegistryError(res);
    return;
  }

  const target = createSkillAccess(enabledPaths).resolve(resolvedPath);
  if (!target) {
    res.status(403).json({
      error: 'path_not_allowed',
      message: "The requested path is not within the registry's declared paths",
    });
    return;
  }

  try {
    const content = readSkillBackupContent(resolvedPath, filename, target.realPath);
    res.status(200).json({ path: resolvedPath, filename, content });
  } catch (err) {
    sendSkillError(res, err, 'backup_read_failed');
  }
});

router.post('/restore', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const requestedPath = typeof body.path === 'string' ? body.path : null;
  const filename = typeof body.filename === 'string' ? body.filename : null;

  if (!requestedPath || !filename) {
    res.status(400).json({
      error: 'missing_param',
      message: 'Body parameters "path" and "filename" are required',
    });
    return;
  }

  const resolvedPath = resolveNodePath(requestedPath);
  if (!isWritableExtension(resolvedPath)) {
    res.status(400).json({
      error: 'invalid_extension',
      message: `Only ${[...WRITABLE_EXTENSIONS].join(', ')} files can be restored`,
    });
    return;
  }

  const cwd = typeof body.cwd === 'string' ? body.cwd : undefined;
  const enabledPaths = loadEnabledPaths(cwd);
  if (!enabledPaths) {
    sendRegistryError(res);
    return;
  }

  const target = createSkillAccess(enabledPaths).resolve(resolvedPath);
  if (!target) {
    res.status(403).json({
      error: 'path_not_allowed',
      message: 'Path is not within a registry-declared skills directory',
    });
    return;
  }

  if (!isWritableExtension(target.realPath)) {
    res.status(400).json({
      error: 'invalid_extension',
      message: 'The link target is not a file type that can be restored',
    });
    return;
  }

  if (needsConfirmation(target, body)) {
    res.status(403).json({
      error: 'readonly',
      message: 'Shared (global) skills are read-only unless "confirmGlobal" is true',
    });
    return;
  }

  const { options, invalid } = parseConflictTokens(body);
  if (invalid) {
    res.status(400).json({ error: 'invalid_body', message: invalid });
    return;
  }

  try {
    const content = readSkillBackupContent(resolvedPath, filename, target.realPath);
    const result = safeWriteSkillFile(resolvedPath, content, {
      ...options,
      realPath: target.realPath,
      record: skillRecord(target, 'restore'),
    });
    res.status(200).json({
      path: result.path,
      realPath: result.realPath,
      content: result.content,
      lastModified: result.lastModified,
      contentHash: result.contentHash,
      backupPath: result.backupPath,
      operationId: result.operationId,
      restoredFrom: filename,
    });
  } catch (err) {
    sendSkillError(res, err, 'restore_failed');
  }
});

interface ResolvedCopyDestination {
  destinationPath: string;
  destinationDir: string;
  target: SkillAccess;
  slug: string;
}

function resolveCopyDestination(
  body: Record<string, unknown>,
  source: SkillAccess,
  entries: ResolvedPathEntry[],
):
  | { ok: true; value: ResolvedCopyDestination }
  | { ok: false; status: number; error: string; message: string } {
  const destinationDirRaw = typeof body.destinationDir === 'string' ? body.destinationDir : null;
  const destinationPathRaw = typeof body.destinationPath === 'string' ? body.destinationPath : null;

  if (!destinationDirRaw && !destinationPathRaw) {
    return {
      ok: false,
      status: 400,
      error: 'missing_param',
      message: 'Body parameter "destinationDir" or "destinationPath" is required',
    };
  }

  let destinationDir: string;
  let destinationPath: string;
  let slug: string;

  if (destinationPathRaw) {
    destinationPath = resolveNodePath(destinationPathRaw);
    if (!isWritableExtension(destinationPath)) {
      return {
        ok: false,
        status: 400,
        error: 'invalid_extension',
        message: `Only ${[...WRITABLE_EXTENSIONS].join(', ')} files can be copied`,
      };
    }
    destinationDir = dirname(destinationPath);
    slug = skillSlugFromPath(destinationPath);
  } else {
    destinationDir = resolveNodePath(destinationDirRaw as string);
    const rawName =
      typeof body.name === 'string' && body.name.trim()
        ? body.name
        : skillSlugFromPath(source.path);
    const cleanSlug = sanitizeSkillSlug(rawName);
    if (!cleanSlug) {
      return {
        ok: false,
        status: 400,
        error: 'invalid_name',
        message: 'Skill name must be a plain folder name (letters, numbers, ".", "_", "-")',
      };
    }
    slug = cleanSlug;
    destinationPath = join(destinationDir, slug, 'SKILL.md');
  }

  const target = createSkillAccess(entries).resolve(destinationPath);
  if (!target) {
    return {
      ok: false,
      status: 403,
      error: 'path_not_allowed',
      message: 'Destination is not within a registry-declared skills directory',
    };
  }

  if (!isWritableExtension(target.realPath)) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_extension',
      message: 'The destination link target is not a file type that can be written',
    };
  }

  if (needsConfirmation(target, body)) {
    return {
      ok: false,
      status: 403,
      error: 'readonly',
      message: 'Global skills are read-only as destinations unless "confirmGlobal" is true',
    };
  }

  if (target.realPath === source.realPath) {
    return {
      ok: false,
      status: 400,
      error: 'same_path',
      message: 'Source and destination are the same file',
    };
  }

  return {
    ok: true,
    value: { destinationPath, destinationDir, target, slug },
  };
}

function validateCopySource(
  sourcePathRaw: unknown,
  entries: ResolvedPathEntry[],
):
  | {
      ok: true;
      sourcePath: string;
      target: SkillAccess;
      content: string;
      snapshot: ReturnType<typeof readSkillSnapshot>;
    }
  | { ok: false; status: number; error: string; message: string } {
  if (!sourcePathRaw || typeof sourcePathRaw !== 'string') {
    return {
      ok: false,
      status: 400,
      error: 'missing_param',
      message: 'Body parameter "sourcePath" is required',
    };
  }

  const sourcePath = resolveNodePath(sourcePathRaw);
  const target = createSkillAccess(entries).resolve(sourcePath);
  if (!target) {
    return {
      ok: false,
      status: 403,
      error: 'path_not_allowed',
      message: 'Source is not within a registry-declared skills directory',
    };
  }

  let snapshot: ReturnType<typeof readSkillSnapshot>;
  try {
    if (!existsSync(target.realPath)) {
      return {
        ok: false,
        status: 404,
        error: 'file_not_found',
        message: `Source file not found: ${sourcePath}`,
      };
    }
    snapshot = readSkillSnapshot(target.realPath);
  } catch (err) {
    return {
      ok: false,
      status: 400,
      error: 'not_a_file',
      message: err instanceof Error ? err.message : 'Source is not a file',
    };
  }

  if (!isWritableExtension(sourcePath)) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_extension',
      message: `Only ${[...WRITABLE_EXTENSIONS].join(', ')} files can be copied`,
    };
  }

  return {
    ok: true,
    sourcePath,
    target,
    content: snapshot.content,
    snapshot,
  };
}

/** Builds the folder plan for `includeAssets`; throws SkillCopyError on any failed check. */
function planAssets(
  body: Record<string, unknown>,
  source: { sourcePath: string },
  destinationPath: string,
  content: string,
  entries: ResolvedPathEntry[],
): FolderCopyPlan {
  if (basename(source.sourcePath) !== 'SKILL.md' || basename(destinationPath) !== 'SKILL.md') {
    throw new SkillCopyError(
      400,
      'invalid_request',
      '"includeAssets" requires both the source and destination to be a SKILL.md',
    );
  }
  return planFolderCopy({
    sourcePath: source.sourcePath,
    destinationPath,
    content,
    access: createSkillAccess(entries),
    confirmGlobal: body.confirmGlobal === true,
  });
}

function sendCopyError(res: Response, err: unknown): void {
  if (err instanceof SkillCopyError) {
    res.status(err.statusCode).json({ error: err.code, message: err.message, ...err.details });
    return;
  }
  sendSkillError(res, err, 'copy_failed');
}

function skillInfoFromContent(sourcePath: string, content: string) {
  const meta = readFrontmatter(content);
  const fallbackName = skillSlugFromPath(sourcePath);
  const paragraph = content
    .replace(/^---[\s\S]*?---/, '')
    .split(/\r?\n/)
    .find((line) => line.trim() && !line.startsWith('#'));
  return {
    name: meta.name ?? fallbackName,
    description: meta.description ?? paragraph?.trim().slice(0, 300) ?? '',
    suggestedSlug: fallbackName,
  };
}

router.post('/copy/preview', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const cwd = typeof body.cwd === 'string' ? body.cwd : undefined;
  const enabledPaths = loadEnabledPaths(cwd);
  if (!enabledPaths) {
    sendRegistryError(res);
    return;
  }

  const source = validateCopySource(body.sourcePath, enabledPaths);
  if (!source.ok) {
    res.status(source.status).json({ error: source.error, message: source.message });
    return;
  }

  const dest = resolveCopyDestination(body, source.target, enabledPaths);
  if (!dest.ok) {
    res.status(dest.status).json({ error: dest.error, message: dest.message });
    return;
  }

  let destinationSnapshot: ReturnType<typeof readSkillSnapshot>;
  try {
    destinationSnapshot = readSkillSnapshot(dest.value.target.realPath);
  } catch (err) {
    res.status(400).json({
      error: 'not_a_file',
      message: err instanceof Error ? err.message : 'Invalid destination path',
    });
    return;
  }

  let assets: ReturnType<typeof summarizePlan> | undefined;
  if (body.includeAssets === true) {
    try {
      const plan = planAssets(
        body,
        source,
        dest.value.destinationPath,
        source.content,
        enabledPaths,
      );
      assets = summarizePlan(plan);
    } catch (err) {
      sendCopyError(res, err);
      return;
    }
  }

  const info = skillInfoFromContent(source.sourcePath, source.content);
  res.status(200).json({
    source: {
      path: source.sourcePath,
      scope: source.target.entry.scope,
      name: info.name,
      description: info.description,
      suggestedSlug: info.suggestedSlug,
      content: source.content,
      lastModified: source.snapshot.lastModified,
      contentHash: source.snapshot.contentHash,
    },
    destination: {
      path: dest.value.destinationPath,
      directory: dest.value.destinationDir,
      scope: dest.value.target.entry.scope,
      slug: dest.value.slug,
      writable: !dest.value.target.requiresGlobalConfirm,
      requiresGlobalConfirm: dest.value.target.requiresGlobalConfirm,
      exists: destinationSnapshot.exists,
      content: destinationSnapshot.exists ? destinationSnapshot.content : null,
      lastModified: destinationSnapshot.lastModified,
      contentHash: destinationSnapshot.contentHash,
    },
    conflict: destinationSnapshot.exists || (assets?.files.some((file) => file.exists) ?? false),
    content: source.content,
    ...assets,
  });
});

router.post('/copy', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const cwd = typeof body.cwd === 'string' ? body.cwd : undefined;
  const enabledPaths = loadEnabledPaths(cwd);
  if (!enabledPaths) {
    sendRegistryError(res);
    return;
  }

  const source = validateCopySource(body.sourcePath, enabledPaths);
  if (!source.ok) {
    res.status(source.status).json({ error: source.error, message: source.message });
    return;
  }

  const dest = resolveCopyDestination(body, source.target, enabledPaths);
  if (!dest.ok) {
    res.status(dest.status).json({ error: dest.error, message: dest.message });
    return;
  }

  if (body.content !== undefined && typeof body.content !== 'string') {
    res.status(400).json({ error: 'invalid_body', message: '"content" must be a string' });
    return;
  }
  const content = typeof body.content === 'string' ? body.content : source.content;

  const { options, invalid } = parseConflictTokens(body);
  if (invalid) {
    res.status(400).json({ error: 'invalid_body', message: invalid });
    return;
  }

  try {
    const { destinationPath, target } = dest.value;
    const plan =
      body.includeAssets === true
        ? planAssets(body, source, destinationPath, content, enabledPaths)
        : undefined;
    const before = { ...readSkillSnapshot(target.realPath), path: destinationPath };
    const anyExists = before.exists || (plan?.files.some((file) => file.exists) ?? false);
    if (anyExists && body.overwrite !== true) {
      const conflict = new SkillWriteConflictError(
        'Destination already exists; confirm overwrite to copy',
        before,
      );
      sendConflict(res, conflict);
      return;
    }
    // `overwrite: true` explicitly authorizes replacing an existing destination.
    // Any optimistic tokens supplied from the preview still guard against
    // changes made after the preview was loaded.
    let backupPath: string | null;
    let operationId: string | null;
    let assets: Record<string, unknown> = {};
    const record = skillRecord(target, 'copy', source.target);
    if (plan) {
      const copied = executeFolderCopy(plan, options, record);
      operationId = copied.operationId;
      backupPath = copied.files.find((file) => file.path === 'SKILL.md')?.backupPath ?? null;
      assets = { files: copied.files, skipped: plan.skipped };
    } else {
      ({ backupPath, operationId } = safeWriteSkillFile(destinationPath, content, {
        ...options,
        realPath: target.realPath,
        record,
      }));
    }
    const info = skillInfoFromContent(destinationPath, content);
    res.status(200).json({
      path: destinationPath,
      realPath: target.realPath,
      content,
      lastModified: statSync(target.realPath).mtime.toISOString(),
      contentHash: hashContent(content),
      backupPath,
      operationId,
      undoId: anyExists ? null : operationId,
      copiedFrom: source.sourcePath,
      skill: {
        name: info.name,
        description: info.description,
        slug: dest.value.slug,
      },
      destination: {
        path: destinationPath,
        directory: dest.value.destinationDir,
        scope: target.entry.scope,
        writable: !target.requiresGlobalConfirm,
        requiresGlobalConfirm: target.requiresGlobalConfirm,
        exists: true,
      },
      ...assets,
    });
  } catch (err) {
    sendCopyError(res, err);
  }
});

export default router;
