import { Router, type Response } from 'express';
import { existsSync } from 'node:fs';
import { readConfig } from '../scanner/readConfig.js';
import {
  claudeProjectionEditText,
  projectionFromVirtual,
  resolveConfigLocation,
  type VirtualConfigTarget,
} from '../scanner/virtualConfigs.js';
import {
  safeWrite,
  applyServerBatch,
  applyServerChange,
  SafeWriteError,
  type BatchItem,
} from '../writer/safeWriter.js';
import { OperationError } from '../writer/errors.js';
import type { OperationDetails } from '../writer/operations.js';
import { getOperationByRequest } from '../db/operations.js';
import { parseRequestId } from './requestId.js';
import type { ServerOperation } from '../writer/mcpMutations.js';
import type { NormalizedServer } from '../scanner/dialects.js';
import { getHistory, getById as getWriteLogById } from '../db/writeLog.js';
import { getByAbsolutePath as getDiscoveredFile } from '../db/discoveredFiles.js';
import { canonicalizePath } from '../canonicalPath.js';

const router: ReturnType<typeof Router> = Router();

function queryCwd(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function requestCwd(req: { query?: unknown; body?: unknown }): string | undefined {
  const query = req.query as Record<string, unknown> | undefined;
  const fromQuery = queryCwd(query?.cwd);
  if (fromQuery) return fromQuery;
  const body = req.body as Record<string, unknown> | undefined;
  return queryCwd(body?.cwd);
}

function queryExpectedLastModified(body: Record<string, unknown>): {
  value?: string;
  error?: string;
} {
  if (!('expectedLastModified' in body) || body.expectedLastModified === undefined) {
    return {};
  }
  const value = body.expectedLastModified;
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    return { error: 'expectedLastModified must be an ISO timestamp string' };
  }
  return { value };
}

function queryExpectedAbsolutePath(body: Record<string, unknown>): {
  value?: string;
  error?: string;
} {
  if (!('expectedAbsolutePath' in body) || body.expectedAbsolutePath === undefined) {
    return {};
  }
  const value = body.expectedAbsolutePath;
  if (typeof value !== 'string' || value.trim() === '') {
    return { error: 'expectedAbsolutePath must be a non-empty string' };
  }
  return { value };
}

function assertExpectedAbsolutePath(
  pathEntryId: string,
  cwd: string | undefined,
  expected?: string,
): void {
  if (expected === undefined) return;
  const resolvedLocation = resolveConfigLocation(pathEntryId, cwd);
  if (!resolvedLocation.ok) {
    throw new SafeWriteError(resolvedLocation.message, resolvedLocation.status);
  }
  const { location } = resolvedLocation;
  const physical = canonicalizePath(location.physicalPath);
  const expectedPath = canonicalizePath(expected);
  const matchesDisplay = expected === location.absolutePath;
  if (!matchesDisplay && physical !== expectedPath) {
    throw new SafeWriteError(
      `Resolved write target "${location.absolutePath}" does not match expected path "${expected}"`,
      409,
    );
  }
}

function sendWriteError(res: Response, err: unknown, code = 'write_failed'): void {
  if (err instanceof SafeWriteError) {
    const errors = (err as SafeWriteError & { errors?: unknown }).errors;
    const recorded = err instanceof OperationError ? err : null;
    const errorCode = recorded?.code ?? (err.statusCode === 409 ? 'conflict' : code);
    res
      .status(err.statusCode)
      .json({ error: errorCode, message: err.message, errors, ...recorded?.details });
    return;
  }
  res.status(500).json({
    error: code,
    message: err instanceof Error ? err.message : 'Unknown write error',
  });
}

router.get('/:pathEntryId', (req, res) => {
  const { pathEntryId } = req.params;
  const cwd = queryCwd(req.query.cwd);

  const resolved = resolveConfigLocation(pathEntryId, cwd);
  if (!resolved.ok) {
    res.status(resolved.status).json({
      error: resolved.error,
      message: resolved.message,
      pathEntryId,
    });
    return;
  }

  const { location } = resolved;
  if (!existsSync(location.physicalPath)) {
    res.status(404).json({
      error: 'file_not_found',
      message: `Resolved path "${location.physicalPath}" does not exist on disk`,
      pathEntryId,
      absolutePath: location.absolutePath,
    });
    return;
  }

  const result = readConfig({
    pathEntryId,
    absolutePath: location.absolutePath,
    scope: location.scope,
    agent: location.agent,
    virtual: projectionFromVirtual(location.virtual),
  });
  res.status(200).json({
    ...result,
    firstSeenAt: getDiscoveredFile(location.absolutePath)?.first_seen_at,
  });
});

/** Replace the whole file (raw editor). */
router.patch('/:pathEntryId', (req, res) => {
  const { pathEntryId } = req.params;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const { content } = body;

  if (typeof content !== 'string') {
    res.status(400).json({
      error: 'invalid_body',
      message: 'Request body must include "content" as a string',
    });
    return;
  }

  const expected = queryExpectedLastModified(body);
  if (expected.error) {
    res.status(400).json({ error: 'invalid_body', message: expected.error });
    return;
  }
  const expectedTarget = queryExpectedAbsolutePath(body);
  if (expectedTarget.error) {
    res.status(400).json({ error: 'invalid_body', message: expectedTarget.error });
    return;
  }

  try {
    const cwd = requestCwd(req);
    assertExpectedAbsolutePath(pathEntryId, cwd, expectedTarget.value);
    res.status(200).json(
      safeWrite(pathEntryId, content, 'user_json', cwd, {
        expectedLastModified: expected.value,
      }),
    );
  } catch (err) {
    sendWriteError(res, err);
  }
});

function parseServer(value: unknown): NormalizedServer | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const transport = v.transport;
  if (typeof v.name !== 'string' || !['stdio', 'sse', 'http'].includes(String(transport))) {
    return null;
  }
  const strings = (x: unknown): string[] | undefined =>
    Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : undefined;
  const record = (x: unknown): Record<string, string> | undefined => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return undefined;
    return Object.fromEntries(
      Object.entries(x as Record<string, unknown>).filter(
        (e): e is [string, string] => typeof e[1] === 'string',
      ),
    );
  };
  const server: NormalizedServer = {
    name: v.name,
    transport: transport as NormalizedServer['transport'],
    command: typeof v.command === 'string' ? v.command : undefined,
    args: strings(v.args),
    env: record(v.env),
    url: typeof v.url === 'string' ? v.url : undefined,
    headers: record(v.headers),
    enabled: v.enabled !== false,
  };
  if (Object.prototype.hasOwnProperty.call(v, 'oauth') && v.oauth !== undefined) {
    server.oauth = v.oauth as NormalizedServer['oauth'];
  }
  return server;
}

/**
 * Structured server edits. Body:
 *   { op: 'upsert', server, originalName? } | { op: 'delete', name } | { op: 'toggle', name, enabled }
 * The backend translates the change into the agent's own config dialect and format.
 */
router.post('/:pathEntryId/servers', (req, res) => {
  const { pathEntryId } = req.params;
  const body = (req.body ?? {}) as Record<string, unknown>;
  let operation: ServerOperation | null = null;

  if (body.op === 'upsert') {
    const server = parseServer(body.server);
    if (server) {
      operation = {
        op: 'upsert',
        server,
        originalName: typeof body.originalName === 'string' ? body.originalName : undefined,
        create: body.create === true,
      };
    }
  } else if (body.op === 'delete' && typeof body.name === 'string') {
    operation = { op: 'delete', name: body.name };
  } else if (
    body.op === 'toggle' &&
    typeof body.name === 'string' &&
    typeof body.enabled === 'boolean'
  ) {
    operation = { op: 'toggle', name: body.name, enabled: body.enabled };
  }

  if (!operation) {
    res.status(400).json({ error: 'invalid_body', message: 'Invalid server operation' });
    return;
  }

  const expected = queryExpectedLastModified(body);
  if (expected.error) {
    res.status(400).json({ error: 'invalid_body', message: expected.error });
    return;
  }
  const expectedTarget = queryExpectedAbsolutePath(body);
  if (expectedTarget.error) {
    res.status(400).json({ error: 'invalid_body', message: expectedTarget.error });
    return;
  }

  const trigger = body.trigger === 'sync' ? 'sync' : 'user_form';
  try {
    const cwd = requestCwd(req);
    assertExpectedAbsolutePath(pathEntryId, cwd, expectedTarget.value);
    res.status(200).json(
      applyServerChange(pathEntryId, operation, trigger, cwd, {
        expectedLastModified: expected.value,
      }),
    );
  } catch (err) {
    sendWriteError(res, err);
  }
});

/**
 * One confirmed set of server changes, possibly in several files. Body:
 *   { items: [{ pathEntryId, server, create?, expectedLastModified?, expectedAbsolutePath? }],
 *     item?, sourceAgent?, requestId? }
 */
router.post('/batch', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const invalid = (message: string) => res.status(400).json({ error: 'invalid_body', message });
  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 2000) {
    invalid('"items" must be a list of 1 to 2000 server changes');
    return;
  }
  const requestId = parseRequestId(body.requestId);
  if (requestId === null) {
    invalid('"requestId" must be a short string');
    return;
  }

  const items: BatchItem[] = [];
  try {
    const cwd = requestCwd(req);
    for (const raw of body.items as unknown[]) {
      const entry = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const server = parseServer(entry.server);
      const expected = queryExpectedLastModified(entry);
      const expectedTarget = queryExpectedAbsolutePath(entry);
      if (typeof entry.pathEntryId !== 'string' || !server) {
        invalid('Every item needs a "pathEntryId" and a "server"');
        return;
      }
      if (expected.error || expectedTarget.error) {
        invalid(expected.error ?? expectedTarget.error ?? '');
        return;
      }
      assertExpectedAbsolutePath(entry.pathEntryId, cwd, expectedTarget.value);
      items.push({
        pathEntryId: entry.pathEntryId,
        server,
        create: entry.create === true,
        expectedLastModified: expected.value,
      });
    }

    const previous = requestId && getOperationByRequest(requestId);
    if (previous) {
      const { servers = [] } = JSON.parse(previous.details) as OperationDetails;
      if (
        previous.status !== 'completed' ||
        servers.length !== items.length ||
        servers.some((server, i) => server.name !== items[i].server.name)
      ) {
        throw new SafeWriteError('This request was already used. See History for its result', 409);
      }
      res.status(200).json({
        operationId: previous.id,
        results: servers.map((server, i) => ({
          pathEntryId: items[i].pathEntryId,
          serverName: server.name,
          ok: server.ok,
          ...(server.ok ? {} : { error: 'Could not be written to this config' }),
        })),
      });
      return;
    }
    const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
    const item = text(body.item);
    const sourceAgent = text(body.sourceAgent);
    res
      .status(200)
      .json(applyServerBatch(items, { ...(item ? { item } : {}), sourceAgent, requestId }, cwd));
  } catch (err) {
    sendWriteError(res, err);
  }
});

/** Never expose unrelated Claude projects or global settings from physical history. */
function historyContent(virtual: VirtualConfigTarget | undefined, content: string): string {
  if (virtual?.kind !== 'claude-local-project') return content;
  try {
    return claudeProjectionEditText(content, virtual.workspaceDir);
  } catch {
    return '';
  }
}

router.get('/:pathEntryId/history', (req, res) => {
  const { pathEntryId } = req.params;

  const resolved = resolveConfigLocation(pathEntryId, requestCwd(req));
  if (!resolved.ok) {
    res.status(resolved.status).json({ error: resolved.error, message: resolved.message });
    return;
  }

  const absolutePath = canonicalizePath(resolved.location.physicalPath);
  const entries = getHistory(pathEntryId, absolutePath);

  const mapped = entries.map((e) => {
    const contentBefore = historyContent(resolved.location.virtual, e.content_before);
    const contentAfter = historyContent(resolved.location.virtual, e.content_after);
    return {
      id: e.id,
      writtenAt: e.written_at,
      trigger: e.triggered_by,
      operationId: e.operation_id,
      backupPath: e.backup_path,
      contentBeforePreview: contentBefore.slice(0, 200),
      contentAfterPreview: contentAfter.slice(0, 200),
    };
  });

  res.status(200).json({ pathEntryId, entries: mapped });
});

router.get('/:pathEntryId/history/:writeLogId', (req, res) => {
  const { pathEntryId, writeLogId } = req.params;

  const resolved = resolveConfigLocation(pathEntryId, requestCwd(req));
  if (!resolved.ok) {
    res.status(resolved.status).json({ error: resolved.error, message: resolved.message });
    return;
  }

  const targetPath = canonicalizePath(resolved.location.physicalPath);
  const entry = getWriteLogById(Number(writeLogId));
  if (
    !entry ||
    entry.path_entry_id !== pathEntryId ||
    canonicalizePath(entry.absolute_path) !== targetPath
  ) {
    res.status(404).json({ error: 'not_found', message: 'Write log entry not found' });
    return;
  }

  res.status(200).json({
    id: entry.id,
    writtenAt: entry.written_at,
    trigger: entry.triggered_by,
    contentBefore: historyContent(resolved.location.virtual, entry.content_before),
    contentAfter: historyContent(resolved.location.virtual, entry.content_after),
  });
});

router.post('/:pathEntryId/history/:writeLogId/restore', (req, res) => {
  const { pathEntryId, writeLogId } = req.params;

  const { expectedLastModified } = (req.body ?? {}) as { expectedLastModified?: unknown };
  if (expectedLastModified !== undefined && typeof expectedLastModified !== 'string') {
    res.status(400).json({
      error: 'invalid_body',
      message: '"expectedLastModified" must be a string when provided',
    });
    return;
  }

  const cwd = requestCwd(req);
  const resolved = resolveConfigLocation(pathEntryId, cwd);
  if (!resolved.ok) {
    res.status(resolved.status).json({ error: resolved.error, message: resolved.message });
    return;
  }

  const targetPath = canonicalizePath(resolved.location.physicalPath);
  const entry = getWriteLogById(Number(writeLogId));
  if (
    !entry ||
    entry.path_entry_id !== pathEntryId ||
    canonicalizePath(entry.absolute_path) !== targetPath
  ) {
    res.status(404).json({ error: 'not_found', message: 'Write log entry not found' });
    return;
  }

  try {
    const options = { expectedLastModified };
    res.status(200).json(safeWrite(pathEntryId, entry.content_after, 'restore', cwd, options));
  } catch (err) {
    sendWriteError(res, err, 'restore_failed');
  }
});

export default router;
