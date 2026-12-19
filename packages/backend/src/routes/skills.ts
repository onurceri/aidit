import { Router, type Response } from 'express';
import { readFileSync, existsSync, statSync, realpathSync } from 'node:fs';
import {
  resolve as resolveNodePath,
  dirname,
  extname,
  relative,
  isAbsolute,
  basename,
  join,
} from 'node:path';
import { getAgentInfo } from '../registry/agents.js';
import { getEnabledPaths, type ResolvedPathEntry } from '../registry/pathRegistry.js';
import {
  readFrontmatter,
  sanitizeSkillSlug,
  scanSkillsDir,
  skillSlugFromPath,
} from '../scanner/skillsScanner.js';
import type { SkillsDirResult } from '../scanner/types.js';
import {
  SkillWriteConflictError,
  hashContent,
  listSkillBackups,
  readSkillBackupContent,
  readSkillSnapshot,
  safeWriteSkillFile,
  type SafeSkillWriteOptions,
  type SkillBackupEntry,
} from '../writer/skillsWriter.js';

const router: ReturnType<typeof Router> = Router();

/** Extensions the skills editor may create or overwrite. */
const WRITABLE_EXTENSIONS = new Set(['.md', '.mdc', '.markdown', '.txt']);

function isInside(child: string, parent: string): boolean {
  if (child === parent) return true;
  const rel = relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

/** realpath of the path, or of its nearest existing ancestor joined with the rest. */
function realpathLoose(p: string): string {
  const tail: string[] = [];
  let current = p;
  for (;;) {
    try {
      const real = realpathSync(current);
      return tail.length > 0 ? resolveNodePath(real, ...tail.reverse()) : real;
    } catch {
      const parent = dirname(current);
      if (parent === current) return p;
      tail.push(basename(current));
      current = parent;
    }
  }
}

function entryBase(entry: ResolvedPathEntry): string {
  return entry.resolvedPath.replace(/\/\*{2,}$/, '');
}

/**
 * Finds the enabled skills-dir entry that contains `requested`. Both the lexical
 * path and its symlink-resolved form must stay inside the entry, so `..` segments
 * and symlinks cannot escape a registered directory. When entries overlap, the
 * most specific (longest) directory wins.
 */
function findContainingSkillsEntry(
  requested: string,
  entries: ResolvedPathEntry[],
): ResolvedPathEntry | undefined {
  const realRequested = realpathLoose(requested);
  const matches = entries.filter((entry) => {
    if (entry.type !== 'skills-dir') return false;
    const base = entryBase(entry);
    return isInside(requested, base) && isInside(realRequested, realpathLoose(base));
  });
  if (matches.length <= 1) return matches[0];
  return matches.sort((a, b) => entryBase(b).length - entryBase(a).length)[0];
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
    statusCode === 404 ? 'not_found' : statusCode === 400 ? 'invalid_request' : fallbackCode;
  res.status(statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
    error: code,
    message: err instanceof Error ? err.message : String(err),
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

  const global: SkillsDirResult[] = [];
  const project: SkillsDirResult[] = [];

  for (const entry of skillsDirs) {
    if (!existsSync(entry.resolvedPath)) continue;

    try {
      const result: SkillsDirResult & { writable: boolean } = {
        ...scanSkillsDir(entry.resolvedPath, entry.scope),
        agentId: entry.agent,
        agentLabel: getAgentInfo(entry.agent)?.label ?? entry.label,
        writable: entry.scope === 'project',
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

  const destinations = enabledPaths
    .filter((entry) => entry.type === 'skills-dir')
    .map((entry) => ({
      id: entry.id,
      label: entry.label,
      agentId: entry.agent,
      agentLabel: getAgentInfo(entry.agent)?.label ?? entry.label,
      path: entryBase(entry),
      scope: entry.scope,
      writable: entry.scope === 'project',
      exists: existsSync(entryBase(entry)),
    }));

  res.status(200).json({ destinations });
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

  const parentEntry = findContainingSkillsEntry(resolvedRequested, enabledPaths);
  if (!parentEntry) {
    res.status(403).json({
      error: 'path_not_allowed',
      message: "The requested path is not within the registry's declared paths",
    });
    return;
  }

  if (!existsSync(resolvedRequested)) {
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
    if (!statSync(resolvedRequested).isFile()) {
      res.status(400).json({ error: 'not_a_file', message: 'Path is not a file' });
      return;
    }
    content = readFileSync(resolvedRequested, 'utf-8');
    const stat = statSync(resolvedRequested);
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
    scope: parentEntry.scope,
    writable: parentEntry.scope === 'project',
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

  const parentEntry = findContainingSkillsEntry(resolvedPath, enabledPaths);
  if (!parentEntry) {
    res.status(403).json({
      error: 'path_not_allowed',
      message: 'Path is not within a registry-declared skills directory',
    });
    return;
  }

  // Global skills are read-only, including creating new files in a global directory.
  if (parentEntry.scope !== 'project') {
    res.status(403).json({
      error: 'readonly',
      message: 'Shared (global) skills are read-only and cannot be edited or created',
    });
    return;
  }

  const { options, invalid } = parseConflictTokens(body);
  if (invalid) {
    res.status(400).json({ error: 'invalid_body', message: invalid });
    return;
  }

  try {
    const result = safeWriteSkillFile(resolvedPath, content, options);
    res.status(200).json({
      path: result.path,
      content: result.content,
      lastModified: result.lastModified,
      contentHash: result.contentHash,
      backupPath: result.backupPath,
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

  const parentEntry = findContainingSkillsEntry(resolvedPath, enabledPaths);
  if (!parentEntry) {
    res.status(403).json({
      error: 'path_not_allowed',
      message: "The requested path is not within the registry's declared paths",
    });
    return;
  }

  try {
    const backups: SkillBackupEntry[] = listSkillBackups(resolvedPath);
    res.status(200).json({
      path: resolvedPath,
      backups,
      writable: parentEntry.scope === 'project',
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

  if (!findContainingSkillsEntry(resolvedPath, enabledPaths)) {
    res.status(403).json({
      error: 'path_not_allowed',
      message: "The requested path is not within the registry's declared paths",
    });
    return;
  }

  try {
    const content = readSkillBackupContent(resolvedPath, filename);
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

  const parentEntry = findContainingSkillsEntry(resolvedPath, enabledPaths);
  if (!parentEntry) {
    res.status(403).json({
      error: 'path_not_allowed',
      message: 'Path is not within a registry-declared skills directory',
    });
    return;
  }

  if (parentEntry.scope !== 'project') {
    res.status(403).json({
      error: 'readonly',
      message: 'Shared (global) skills are read-only and cannot be restored',
    });
    return;
  }

  const { options, invalid } = parseConflictTokens(body);
  if (invalid) {
    res.status(400).json({ error: 'invalid_body', message: invalid });
    return;
  }

  try {
    const content = readSkillBackupContent(resolvedPath, filename);
    const result = safeWriteSkillFile(resolvedPath, content, options);
    res.status(200).json({
      path: result.path,
      content: result.content,
      lastModified: result.lastModified,
      contentHash: result.contentHash,
      backupPath: result.backupPath,
      restoredFrom: filename,
    });
  } catch (err) {
    sendSkillError(res, err, 'restore_failed');
  }
});

interface ResolvedCopyDestination {
  destinationPath: string;
  destinationDir: string;
  entry: ResolvedPathEntry;
  slug: string;
}

function resolveCopyDestination(
  body: Record<string, unknown>,
  sourcePath: string,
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
      typeof body.name === 'string' && body.name.trim() ? body.name : skillSlugFromPath(sourcePath);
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

  const entry = findContainingSkillsEntry(destinationPath, entries);
  if (!entry) {
    return {
      ok: false,
      status: 403,
      error: 'path_not_allowed',
      message: 'Destination is not within a registry-declared skills directory',
    };
  }

  if (entry.scope !== 'project') {
    return {
      ok: false,
      status: 403,
      error: 'readonly',
      message: 'Destinations must be project skills directories; global skills are read-only',
    };
  }

  if (destinationPath === sourcePath) {
    return {
      ok: false,
      status: 400,
      error: 'same_path',
      message: 'Source and destination are the same file',
    };
  }

  return {
    ok: true,
    value: { destinationPath, destinationDir, entry, slug },
  };
}

function validateCopySource(
  sourcePathRaw: unknown,
  entries: ResolvedPathEntry[],
):
  | {
      ok: true;
      sourcePath: string;
      entry: ResolvedPathEntry;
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
  const entry = findContainingSkillsEntry(sourcePath, entries);
  if (!entry) {
    return {
      ok: false,
      status: 403,
      error: 'path_not_allowed',
      message: 'Source is not within a registry-declared skills directory',
    };
  }

  let snapshot: ReturnType<typeof readSkillSnapshot>;
  try {
    if (!existsSync(sourcePath)) {
      return {
        ok: false,
        status: 404,
        error: 'file_not_found',
        message: `Source file not found: ${sourcePath}`,
      };
    }
    snapshot = readSkillSnapshot(sourcePath);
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
    entry,
    content: snapshot.content,
    snapshot,
  };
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

  const dest = resolveCopyDestination(body, source.sourcePath, enabledPaths);
  if (!dest.ok) {
    res.status(dest.status).json({ error: dest.error, message: dest.message });
    return;
  }

  let destinationSnapshot: ReturnType<typeof readSkillSnapshot>;
  try {
    destinationSnapshot = readSkillSnapshot(dest.value.destinationPath);
  } catch (err) {
    res.status(400).json({
      error: 'not_a_file',
      message: err instanceof Error ? err.message : 'Invalid destination path',
    });
    return;
  }

  const info = skillInfoFromContent(source.sourcePath, source.content);
  res.status(200).json({
    source: {
      path: source.sourcePath,
      scope: source.entry.scope,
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
      scope: dest.value.entry.scope,
      slug: dest.value.slug,
      writable: dest.value.entry.scope === 'project',
      exists: destinationSnapshot.exists,
      content: destinationSnapshot.exists ? destinationSnapshot.content : null,
      lastModified: destinationSnapshot.lastModified,
      contentHash: destinationSnapshot.contentHash,
    },
    conflict: destinationSnapshot.exists,
    content: source.content,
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

  const dest = resolveCopyDestination(body, source.sourcePath, enabledPaths);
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
    const before = readSkillSnapshot(dest.value.destinationPath);
    if (before.exists && body.overwrite !== true) {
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
    const result = safeWriteSkillFile(dest.value.destinationPath, content, options);
    const info = skillInfoFromContent(dest.value.destinationPath, content);
    res.status(200).json({
      path: result.path,
      content: result.content,
      lastModified: result.lastModified,
      contentHash: result.contentHash,
      backupPath: result.backupPath,
      copiedFrom: source.sourcePath,
      skill: {
        name: info.name,
        description: info.description,
        slug: dest.value.slug,
      },
      destination: {
        path: result.path,
        directory: dest.value.destinationDir,
        scope: dest.value.entry.scope,
        writable: true,
        exists: true,
      },
    });
  } catch (err) {
    sendSkillError(res, err, 'copy_failed');
  }
});

export default router;
