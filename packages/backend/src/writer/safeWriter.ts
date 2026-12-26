import { readFileSync, existsSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { canonicalizePath } from '../canonicalPath.js';
import { insertWriteLog } from '../db/writeLog.js';
import { createBackup, pruneBackups, readBackupContent } from './backupManager.js';
import { detectFormat } from '../scanner/formats.js';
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
import { OperationError, SafeWriteError } from './errors.js';
import {
  runOperation,
  type OperationDetails,
  type OperationMeta,
  type PlannedTarget,
} from './operations.js';
import type { ConfigResult } from '../scanner/types.js';

export { SafeWriteError };

export type WriteTrigger = 'user_form' | 'user_json' | 'sync' | 'restore';

export interface WriteOptions {
  expectedLastModified?: string;
  /** How History names this write, when the caller knows better. */
  record?: Partial<OperationMeta>;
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
  cwd?: string;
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
    cwd,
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

/** The per-file backup and write log that the config's own history shows. */
export function configHooks(
  pathEntryId: string,
  writePath: string,
  trigger: WriteTrigger,
  content: string,
): Pick<PlannedTarget, 'backup' | 'written'> {
  return {
    backup: (before) =>
      before.length === 0 ? null : createBackup(pathEntryId, before.toString('utf-8'), writePath),
    written: ({ before, backupPath, operationId }) => {
      pruneBackups(pathEntryId, undefined, writePath);
      insertWriteLog({
        path_entry_id: pathEntryId,
        absolute_path: writePath,
        backup_path: backupPath ?? '',
        content_before: before.content?.toString('utf-8') ?? '',
        content_after: content,
        triggered_by: trigger,
        operation_id: operationId,
      });
    },
  };
}

function operationMeta(
  target: WriteTarget,
  trigger: WriteTrigger,
  record: Partial<OperationMeta> = {},
): OperationMeta {
  return {
    area: 'mcp',
    action: trigger === 'restore' ? 'restore' : 'edit',
    item: basename(target.absolutePath),
    agent: target.agent,
    workspaceDir: target.virtual?.workspaceDir ?? target.cwd,
    ...record,
  };
}

/** A structured change is named after the server the user picked. */
function serverRecord(operation: ServerOperation, trigger: WriteTrigger): Partial<OperationMeta> {
  if (operation.op !== 'upsert') return { action: operation.op, item: operation.name };
  const { originalName, server } = operation;
  const renamed = originalName !== undefined && originalName !== server.name;
  return {
    item: renamed ? `${originalName} → ${server.name}` : server.name,
    action: trigger === 'sync' ? 'copy' : renamed ? 'rename' : operation.create ? 'create' : 'edit',
  };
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
    assertValidConfig(content, format, dialect);
  }

  runOperation(operationMeta(target, trigger, options.record), [
    {
      ...configHooks(pathEntryId, writePath, trigger, content),
      logicalId: `config:${pathEntryId}`,
      path: absolutePath,
      realPath: writePath,
      scope: target.scope,
      agent: target.agent,
      after: { content: Buffer.from(content, 'utf-8') },
      newMode: 0o600,
      projection:
        target.virtual?.kind === 'claude-local-project' ? target.virtual.workspaceDir : undefined,
      check: () => assertExpectedLastModified(writePath, options.expectedLastModified),
    },
  ]);

  return readTargetConfig(target);
}

function assertValidConfig(...args: Parameters<typeof validateConfig>): void {
  const validation = validateConfig(...args);
  if (validation.valid) return;
  const error = new SafeWriteError(
    validation.errors.map((e) => `${e.field}: ${e.message}`).join('; '),
    400,
  );
  throw Object.assign(error, { errors: validation.errors });
}

function validateClaudeProjection(
  target: WriteTarget,
  nextMcpServers: Record<string, unknown>,
): void {
  const { dialect } = preferredDialect(target.agent, target.absolutePath);
  assertValidConfig(
    JSON.stringify({ mcpServers: nextMcpServers }),
    'json',
    dialect ?? 'mcp-servers',
  );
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

    assertValidConfig(content, 'json', 'mcp-servers');
    const nextMcpServers = validateClaudeProjectionContent(content);
    return writeClaudeProjection(target, virtual, nextMcpServers, triggeredBy, options);
  }
  return writeAtomically(target, content, triggeredBy, options);
}

/** The file's content after a structured change, validated but not written. */
function contentAfterChange(
  target: WriteTarget,
  current: string,
  operation: ServerOperation,
): string {
  const format = detectFormat(target.absolutePath);
  if (target.virtual?.kind === 'claude-local-project') {
    const { workspaceDir } = target.virtual;
    const next = applyServerOperation(
      claudeProjectionEditText(current, workspaceDir),
      'json',
      'mcp-servers',
      {},
      operation,
      target.agent,
    );
    const servers = validateClaudeProjectionContent(next);
    validateClaudeProjection(target, servers);
    return mergeClaudeProjection(current, workspaceDir, servers, format);
  }
  const { dialect, options } = preferredDialect(target.agent, target.absolutePath);
  const next = applyServerOperation(current, format, dialect, options, operation, target.agent);
  assertValidConfig(next, format, dialect);
  return next;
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
  const writePath = canonicalizePath(target.absolutePath);
  assertExpectedLastModified(writePath, options.expectedLastModified);
  const next = contentAfterChange(target, readCurrent(writePath), operation);
  const record = { ...serverRecord(operation, triggeredBy), ...options.record };
  return writeAtomically(target, next, triggeredBy, { ...options, record }, true);
}

export interface BatchItem {
  pathEntryId: string;
  server: Extract<ServerOperation, { op: 'upsert' }>['server'];
  create?: boolean;
  expectedLastModified?: string;
}

export interface BatchItemResult {
  pathEntryId: string;
  serverName: string;
  ok: boolean;
  error?: string;
}

export interface BatchResult {
  operationId: string | null;
  results: BatchItemResult[];
}

/**
 * Applies one confirmed set of server changes as a single operation. Changes to the same
 * file are computed on top of each other and written once. A server its agent cannot
 * store is reported and left out; a file that changed since the preview stops the whole
 * set before anything is written.
 */
export function applyServerBatch(
  items: BatchItem[],
  record: Partial<OperationMeta>,
  cwd?: string,
): BatchResult {
  const files = new Map<string, { target: WriteTarget; next: string }>();
  const results: BatchItemResult[] = [];
  const servers: NonNullable<OperationDetails['servers']> = [];

  for (const { pathEntryId, server, create, expectedLastModified } of items) {
    const result: BatchItemResult = { pathEntryId, serverName: server.name, ok: false };
    results.push(result);
    let filePath = pathEntryId;
    try {
      const target = resolveTarget(pathEntryId, cwd);
      filePath = target.displayPath;
      const writePath = canonicalizePath(target.absolutePath);
      assertExpectedLastModified(writePath, expectedLastModified);
      let file = files.get(writePath);
      if (!file) {
        file = { target, next: readCurrent(writePath) };
      }
      file.next = contentAfterChange(target, file.next, { op: 'upsert', server, create });
      // A shared file reached both directly and through one project is one whole file.
      if (!target.virtual) file.target = target;
      files.set(writePath, file);
      result.ok = true;
    } catch (err) {
      if (!(err instanceof SafeWriteError)) throw err;
      if (err.statusCode === 409) {
        throw new OperationError(
          `Nothing was written. "${server.name}" in ${filePath}: ${err.message}`,
          409,
          'conflict',
          { path: filePath, serverName: server.name },
        );
      }
      result.error = err.message;
    }
    servers.push({
      file: filePath,
      name: server.name,
      action: create ? 'add' : 'write',
      ok: result.ok,
    });
  }
  if (files.size === 0) return { operationId: null, results };

  const changed = [...files].map(([writePath, { target, next }]): PlannedTarget => ({
    ...configHooks(target.pathEntryId, writePath, 'sync', next),
    logicalId: `config:${target.pathEntryId}`,
    path: target.absolutePath,
    realPath: writePath,
    scope: target.scope,
    agent: target.agent,
    after: { content: Buffer.from(next, 'utf-8') },
    newMode: 0o600,
    projection: target.virtual?.workspaceDir,
  }));
  const agents = new Set([...files.values()].map((file) => file.target.agent));
  const { operationId } = runOperation(
    {
      area: 'mcp',
      action: 'sync',
      item: `${servers.filter((item) => item.ok).length} servers`,
      agent: agents.size === 1 ? [...agents][0] : null,
      workspaceDir: cwd,
      ...record,
      details: { servers },
    },
    changed,
  );
  return { operationId, results };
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
