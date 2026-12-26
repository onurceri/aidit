import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  statSync,
  chmodSync,
} from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { randomBytes } from 'node:crypto';
import { canonicalizePath } from '../canonicalPath.js';
import { insertWriteLog } from '../db/writeLog.js';
import { createBackup, pruneBackups, readBackupContent } from './backupManager.js';
import { detectFormat, parseContent } from '../scanner/formats.js';
import { readConfig, preferredDialect } from '../scanner/readConfig.js';
import {
  claudeProjectionEditText,
  mergeClaudeProjection,
  projectionFromVirtual,
  resolveConfigLocation,
  validateClaudeProjectionContent,
  type VirtualConfigTarget,
} from '../scanner/virtualConfigs.js';
import { validateConfig } from '../validation/validator.js';
import { applyServerOperation, type ServerOperation } from './mcpMutations.js';
import { SafeWriteError } from './errors.js';
import type { ConfigResult } from '../scanner/types.js';

export { SafeWriteError };

export type WriteTrigger = 'user_form' | 'user_json' | 'sync' | 'restore';

export interface WriteOptions {
  expectedLastModified?: string;
}

interface WriteTarget {
  pathEntryId: string;
  /** Physical file path used for format detection, backups and atomic writes. */
  absolutePath: string;
  /** Display/identity path exposed in the returned ConfigResult. */
  displayPath: string;
  scope: 'global' | 'project';
  agent: string | null;
  virtual?: VirtualConfigTarget;
}

function resolveTarget(pathEntryId: string, cwd?: string): WriteTarget {
  const resolved = resolveConfigLocation(pathEntryId, cwd);
  if (!resolved.ok) {
    throw new SafeWriteError(resolved.message, resolved.status);
  }
  const { location } = resolved;
  return {
    pathEntryId,
    absolutePath: location.physicalPath,
    displayPath: location.absolutePath,
    scope: location.scope,
    agent: location.agent,
    virtual: location.virtual,
  };
}

function readTargetConfig(target: WriteTarget): ConfigResult {
  return readConfig({
    pathEntryId: target.pathEntryId,
    absolutePath: target.displayPath,
    scope: target.scope,
    agent: target.agent,
    virtual: projectionFromVirtual(target.virtual),
  });
}

function readCurrent(absolutePath: string): string {
  return existsSync(absolutePath) ? readFileSync(absolutePath, 'utf-8') : '';
}

function assertExpectedLastModified(writePath: string, expected?: string): void {
  if (expected === undefined) return;
  if (typeof expected !== 'string' || Number.isNaN(Date.parse(expected))) {
    throw new SafeWriteError('expectedLastModified must be a valid ISO timestamp', 400);
  }
  const actual = existsSync(writePath)
    ? statSync(writePath).mtime.toISOString()
    : new Date(0).toISOString();
  const expectedIso = new Date(expected).toISOString();
  if (actual !== expectedIso) {
    throw new SafeWriteError(
      'File changed on disk since it was loaded (lastModified mismatch)',
      409,
    );
  }
}

/**
 * Backup → validate → atomic write. The write target is canonicalized so symlinks
 * are followed and the link itself is preserved (the rename replaces the real
 * target, not the symlink). The temp file is created next to the real target so
 * the final rename stays on one filesystem, and keeps the original file mode.
 */
function writeAtomically(
  target: WriteTarget,
  content: string,
  trigger: WriteTrigger,
  options: WriteOptions = {},
  skipValidation = false,
): ConfigResult {
  const { pathEntryId, absolutePath } = target;
  const format = detectFormat(absolutePath);
  const { dialect } = preferredDialect(target.agent, absolutePath);

  const writePath = canonicalizePath(absolutePath);
  assertExpectedLastModified(writePath, options.expectedLastModified);

  if (!skipValidation) {
    const validation = validateConfig(content, format, dialect);
    if (!validation.valid) {
      const error = new SafeWriteError(
        validation.errors.map((e) => `${e.field}: ${e.message}`).join('; '),
        400,
      );
      throw Object.assign(error, { errors: validation.errors });
    }
  }

  const contentBefore = readCurrent(writePath);

  let backupPath = '';
  if (contentBefore) {
    try {
      backupPath = createBackup(pathEntryId, contentBefore, writePath);
    } catch (err) {
      throw new SafeWriteError(
        `Failed to create backup: ${err instanceof Error ? err.message : String(err)}`,
        500,
      );
    }
  }

  const targetDir = dirname(writePath);
  mkdirSync(targetDir, { recursive: true });
  const tempPath = join(
    targetDir,
    `.${basename(writePath)}.aidit-${randomBytes(6).toString('hex')}`,
  );
  const mode = existsSync(writePath) ? statSync(writePath).mode & 0o777 : 0o600;

  try {
    writeFileSync(tempPath, content, { encoding: 'utf-8', mode, flag: 'wx' });
    try {
      chmodSync(tempPath, mode);
    } catch {
      /* best effort on filesystems without chmod */
    }
    renameSync(tempPath, writePath);
  } catch (err) {
    try {
      unlinkSync(tempPath);
    } catch {
      /* ignore */
    }
    throw new SafeWriteError(
      `Failed to write file: ${err instanceof Error ? err.message : String(err)}`,
      500,
    );
  }

  try {
    pruneBackups(pathEntryId, undefined, writePath);
  } catch {
    /* non-fatal */
  }

  insertWriteLog({
    path_entry_id: pathEntryId,
    absolute_path: writePath,
    backup_path: backupPath,
    content_before: contentBefore,
    content_after: content,
    triggered_by: trigger,
  });

  return readTargetConfig(target);
}

function validateClaudeProjection(
  target: WriteTarget,
  nextMcpServers: Record<string, unknown>,
): void {
  const { dialect } = preferredDialect(target.agent, target.absolutePath);
  const validation = validateConfig(
    JSON.stringify({ mcpServers: nextMcpServers }),
    'json',
    dialect ?? 'mcp-servers',
  );
  if (!validation.valid) {
    const error = new SafeWriteError(
      validation.errors.map((e) => `${e.field}: ${e.message}`).join('; '),
      400,
    );
    throw Object.assign(error, { errors: validation.errors });
  }
}

function writeClaudeProjection(
  target: WriteTarget,
  virtual: VirtualConfigTarget,
  nextMcpServers: Record<string, unknown>,
  trigger: WriteTrigger,
  options: WriteOptions,
): ConfigResult {
  const writePath = canonicalizePath(target.absolutePath);
  assertExpectedLastModified(writePath, options.expectedLastModified);
  // Every projection write (raw editor, structured edit and restore) validates
  // only the active workspace projection before merging it into the latest file.
  validateClaudeProjection(target, nextMcpServers);
  const current = readCurrent(writePath);
  const merged = mergeClaudeProjection(
    current,
    virtual.workspaceDir,
    nextMcpServers,
    detectFormat(target.absolutePath),
  );
  return writeAtomically(target, merged, trigger, options, true);
}

function projectionServersFromPhysical(
  content: string,
  virtual: VirtualConfigTarget,
): Record<string, unknown> {
  const projectionText = claudeProjectionEditText(content, virtual.workspaceDir);
  return validateClaudeProjectionContent(projectionText);
}

/** Replaces the whole file with `content` (raw editor saves, restores). */
export function safeWrite(
  pathEntryId: string,
  content: string,
  triggeredBy: WriteTrigger = 'user_json',
  cwd?: string,
  options: WriteOptions = {},
): ConfigResult {
  const target = resolveTarget(pathEntryId, cwd);
  if (target.virtual?.kind === 'claude-local-project') {
    const virtual = target.virtual;
    if (triggeredBy === 'restore') {
      // Restore snapshots are whole physical files. Extract only this workspace's
      // mcpServers and merge them into the latest physical doc so unrelated
      // projects/top-level settings changed since the snapshot are preserved.
      const nextMcpServers = projectionServersFromPhysical(content, virtual);
      return writeClaudeProjection(target, virtual, nextMcpServers, triggeredBy, options);
    }

    const validation = validateConfig(content, 'json', 'mcp-servers');
    if (!validation.valid) {
      const error = new SafeWriteError(
        validation.errors.map((e) => `${e.field}: ${e.message}`).join('; '),
        400,
      );
      throw Object.assign(error, { errors: validation.errors });
    }
    const nextMcpServers = validateClaudeProjectionContent(content);
    return writeClaudeProjection(target, virtual, nextMcpServers, triggeredBy, options);
  }
  return writeAtomically(target, content, triggeredBy, options);
}

/** Applies a structured server change (add / edit / delete / toggle). */
export function applyServerChange(
  pathEntryId: string,
  operation: ServerOperation,
  triggeredBy: WriteTrigger = 'user_form',
  cwd?: string,
  options: WriteOptions = {},
): ConfigResult {
  const target = resolveTarget(pathEntryId, cwd);
  if (target.virtual?.kind === 'claude-local-project') {
    const virtual = target.virtual;
    const writePath = canonicalizePath(target.absolutePath);
    assertExpectedLastModified(writePath, options.expectedLastModified);
    const current = readCurrent(writePath);
    const projectionText = claudeProjectionEditText(current, virtual.workspaceDir);
    const next = applyServerOperation(
      projectionText,
      'json',
      'mcp-servers',
      {},
      operation,
      target.agent,
    );
    const { parsed, error } = parseContent(next, 'json');
    if (error || !parsed) {
      throw new SafeWriteError(error ?? 'Claude Code project config could not be parsed', 400);
    }
    const nextMcpServers = validateClaudeProjectionContent(next);
    return writeClaudeProjection(target, virtual, nextMcpServers, triggeredBy, options);
  }
  const { dialect, options: dialectOptions } = preferredDialect(target.agent, target.absolutePath);
  const writePath = canonicalizePath(target.absolutePath);
  assertExpectedLastModified(writePath, options.expectedLastModified);
  const current = readCurrent(writePath);
  const next = applyServerOperation(
    current,
    detectFormat(target.absolutePath),
    dialect,
    dialectOptions,
    operation,
    target.agent,
  );
  return writeAtomically(target, next, triggeredBy, options);
}

export function restoreBackup(
  pathEntryId: string,
  filename: string,
  cwd?: string,
  options: WriteOptions = {},
): ConfigResult {
  const target = resolveTarget(pathEntryId, cwd);
  const writePath = canonicalizePath(target.absolutePath);
  const content = readBackupContent(pathEntryId, filename, writePath);
  if (target.virtual?.kind === 'claude-local-project') {
    const virtual = target.virtual;
    const nextMcpServers = projectionServersFromPhysical(content, virtual);
    return writeClaudeProjection(target, virtual, nextMcpServers, 'restore', options);
  }
  return writeAtomically(target, content, 'restore', options);
}
