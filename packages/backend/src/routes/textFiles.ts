import type { Request, Response, Router } from 'express';
import { existsSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import type { OperationAction, OperationArea } from '../db/operations.js';
import {
  SkillWriteConflictError,
  deleteTextFile,
  listSkillBackups,
  readSkillBackupContent,
  readSkillSnapshot,
  safeWriteSkillFile,
  type SafeSkillWriteOptions,
  type WriteRecord,
} from '../writer/skillsWriter.js';
import { OperationError } from '../writer/errors.js';

export const MAX_TEXT_BYTES = 1024 * 1024;

/** A file a route has authorised. Read and write `realPath`; `path` may be a link to it. */
export interface TextTarget {
  path: string;
  realPath: string;
  requiresGlobalConfirm: boolean;
}

export interface TextFileOptions {
  /** Finds the file behind an id; null refuses it. Runs again for every request. */
  resolve: (id: string) => TextTarget | null;
  /** Refuses content the owning tool could not load. Returns the reason. */
  validate?: (content: string, id: string) => string | null;
  /** Rejects a write to an existing file that aidit can only show. Returns the reason. */
  readOnlyReason?: (content: string, id: string) => string | null;
  /** Extra facts about the content, sent along with it. */
  details?: (content: string, id: string) => object;
  /** Files that may be deleted. None by default. */
  canDelete?: (id: string) => boolean;
  /** Which part of aidit and which tool a file belongs to, for History. */
  owner: (id: string) => { area: OperationArea; agent: string | null };
}

class RequestError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export function sendTextError(res: Response, err: unknown): void {
  if (err instanceof SkillWriteConflictError) {
    res.status(409).json({ error: 'conflict', message: err.message, current: err.current });
    return;
  }
  const { statusCode, code } = (err ?? {}) as { statusCode?: unknown; code?: unknown };
  const status = typeof statusCode === 'number' ? statusCode : 500;
  if (status >= 500) console.error('[text files]', err instanceof Error ? err.message : err);
  res.status(status).json({
    error: typeof code === 'string' && typeof statusCode === 'number' ? code : 'request_failed',
    message: err instanceof Error ? err.message : 'Request failed',
    ...(err instanceof OperationError ? err.details : {}),
  });
}

function stringParam(value: unknown, name: string): string {
  if (typeof value === 'string' && value !== '') return value;
  throw new RequestError(400, 'missing_param', `"${name}" is required`);
}

function conflictTokens(body: Record<string, unknown>): SafeSkillWriteOptions {
  const hash = body.expectedContentHash;
  // Unlike the older skill routes, a write must always say which version it replaces.
  if (hash !== null && typeof hash !== 'string') {
    throw new RequestError(
      400,
      'invalid_body',
      '"expectedContentHash" must be the hash of the version being replaced, or null for a new file',
    );
  }
  return { expectedContentHash: hash };
}

/**
 * Read, write, backup and restore for text files that a client names by id, never by
 * path. Shared by instructions, prompts and commands.
 */
export function addTextFileRoutes(router: Router, options: TextFileOptions): void {
  const authorize = (value: unknown): { id: string; target: TextTarget } => {
    const id = stringParam(value, 'id');
    const target = options.resolve(id);
    if (!target) {
      throw new RequestError(403, 'path_not_allowed', 'This file is not one aidit can open');
    }
    return { id, target };
  };

  const readOnlyReason = (content: string, id: string): string | null =>
    content.includes('\uFFFD')
      ? 'This file is not valid UTF-8 text, so aidit only shows it.'
      : (options.readOnlyReason?.(content, id) ?? null);

  const describe = (id: string, target: TextTarget) => {
    const snapshot = readSkillSnapshot(target.realPath);
    return {
      id,
      path: target.path,
      realPath: target.realPath,
      requiresGlobalConfirm: target.requiresGlobalConfirm,
      readOnlyReason: readOnlyReason(snapshot.content, id),
      content: snapshot.content,
      contentHash: snapshot.contentHash,
      lastModified: snapshot.lastModified,
      ...(options.details ? { details: options.details(snapshot.content, id) } : {}),
    };
  };

  /** Checks what every change needs, before anything is touched. */
  const assertAllowed = (target: TextTarget, body: Record<string, unknown>): void => {
    if (target.requiresGlobalConfirm && body.confirmGlobal !== true) {
      throw new RequestError(
        403,
        'readonly',
        'This file affects every project. Writing it needs "confirmGlobal": true',
      );
    }
    // The link may have been pointed at another file since the user opened it.
    if (body.expectedRealPath !== undefined && body.expectedRealPath !== target.realPath) {
      throw new RequestError(
        409,
        'path_changed',
        'The file now resolves to a different location. Nothing was written',
      );
    }
  };

  const recordFor = (
    id: string,
    target: TextTarget,
    action: OperationAction,
    sourceId?: string,
  ): WriteRecord => ({
    ...options.owner(id),
    action,
    item: basename(target.path),
    logicalId: `text:${id}`,
    scope: target.requiresGlobalConfirm || id.startsWith('library:global:') ? 'global' : 'project',
    sourceAgent: sourceId === undefined ? undefined : options.owner(sourceId).agent,
  });

  const write = (
    id: string,
    target: TextTarget,
    content: string,
    body: Record<string, unknown>,
    action?: 'restore' | 'copy',
  ) => {
    const restoring = action === 'restore';
    assertAllowed(target, body);
    if (Buffer.byteLength(content) > MAX_TEXT_BYTES) {
      throw new RequestError(413, 'too_large', 'The text is larger than 1 MB');
    }
    const invalid = restoring ? null : (options.validate?.(content, id) ?? null);
    if (invalid) throw new RequestError(400, 'invalid_content', invalid);
    const existed = existsSync(target.realPath);
    if (existed && !restoring) {
      const reason = readOnlyReason(readSkillSnapshot(target.realPath).content, id);
      if (reason) throw new RequestError(403, 'unsupported', reason);
    }
    const sourceId = action === 'copy' ? String(body.sourceId) : undefined;
    const { backupPath, operationId } = safeWriteSkillFile(target.path, content, {
      ...conflictTokens(body),
      realPath: target.realPath,
      record: recordFor(id, target, action ?? (existed ? 'edit' : 'create'), sourceId),
    });
    return {
      ...describe(id, target),
      hasBackup: backupPath !== null,
      operationId,
      undoId: existed ? null : operationId,
    };
  };

  const handle =
    (action: (req: Request) => object) =>
    (req: Request, res: Response): void => {
      try {
        res.status(200).json(action(req));
      } catch (err) {
        sendTextError(res, err);
      }
    };

  router.get(
    '/file',
    handle((req) => {
      const { id, target } = authorize(req.query.id);
      if (!existsSync(target.realPath)) {
        throw new RequestError(404, 'file_not_found', 'The file is no longer there');
      }
      if (statSync(target.realPath).size > MAX_TEXT_BYTES) {
        throw new RequestError(413, 'too_large', 'The file is larger than 1 MB');
      }
      return describe(id, target);
    }),
  );

  router.post(
    '/file',
    handle((req) => {
      const body = req.body as Record<string, unknown>;
      const { id, target } = authorize(body.id);
      if (typeof body.content !== 'string') {
        throw new RequestError(400, 'missing_param', '"content" is required');
      }
      if (body.sourceId !== undefined) {
        const source = authorize(body.sourceId).target;
        if (source.realPath === target.realPath) {
          throw new RequestError(400, 'same_path', 'Source and destination are the same file');
        }
      }
      return write(
        id,
        target,
        body.content,
        body,
        body.sourceId === undefined ? undefined : 'copy',
      );
    }),
  );

  if (options.canDelete) {
    const { canDelete } = options;
    router.post(
      '/delete',
      handle((req) => {
        const body = req.body as Record<string, unknown>;
        const { id, target } = authorize(body.id);
        if (!canDelete(id)) {
          throw new RequestError(403, 'unsupported', 'aidit does not delete this kind of file');
        }
        assertAllowed(target, body);
        const { expectedContentHash } = conflictTokens(body);
        if (typeof expectedContentHash !== 'string') {
          throw new RequestError(400, 'invalid_body', '"expectedContentHash" is required');
        }
        const { backupPath, operationId } = deleteTextFile(
          target.path,
          target.realPath,
          expectedContentHash,
          recordFor(id, target, 'delete'),
        );
        return { id, path: target.path, backup: basename(backupPath), operationId };
      }),
    );
  }

  router.get(
    '/backups',
    handle((req) => {
      const { target } = authorize(req.query.id);
      return { backups: listSkillBackups(target.path, target.realPath) };
    }),
  );

  router.get(
    '/backups/content',
    handle((req) => {
      const { target } = authorize(req.query.id);
      const filename = stringParam(req.query.filename, 'filename');
      return { content: readSkillBackupContent(target.path, filename, target.realPath) };
    }),
  );

  router.post(
    '/restore',
    handle((req) => {
      const body = req.body as Record<string, unknown>;
      const { id, target } = authorize(body.id);
      const filename = stringParam(body.filename, 'filename');
      const content = readSkillBackupContent(target.path, filename, target.realPath);
      return write(id, target, content, body, 'restore');
    }),
  );
}
