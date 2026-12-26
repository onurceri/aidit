import { Router, type Request, type Response } from 'express';
import type { HistoryListResponse, HistoryRequestAction } from '../../../shared/history.js';
import { canonicalizePath } from '../canonicalPath.js';
import {
  getAwaitingUser,
  getOperation,
  listOperations,
  markReviewed,
  type HistoryLimits,
} from '../db/operations.js';
import { awaitsReview, toDetail, toEntry } from '../history/present.js';
import { applyRecovery, diffTarget, planRecovery, previewRecovery } from '../history/recover.js';
import {
  applyCleanup,
  historyUsage,
  previewCleanup,
  type CleanupRequest,
} from '../history/retention.js';
import { REGISTRY_ID } from '../history/registryHistory.js';
import { reinitializeWatcher } from '../watcher/fileWatcher.js';
import { getWorkspaceDir } from '../workspace.js';
import { OperationError } from '../writer/errors.js';
import { reconcileOperations } from '../writer/operations.js';
import { parseRequestId } from './requestId.js';

const router: ReturnType<typeof Router> = Router();

const MAX_PAGE = 100;

const invalid = (message: string) => new OperationError(message, 400, 'invalid_request');

const handle =
  (action: (req: Request) => object) =>
  (req: Request, res: Response): void => {
    try {
      res.status(200).json(action(req));
    } catch (err) {
      if (err instanceof OperationError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message, ...err.details });
        return;
      }
      console.error('[history]', err instanceof Error ? err.message : 'request failed');
      const status = Number((err as { statusCode?: unknown } | null)?.statusCode);
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: 'request_failed',
        message: err instanceof Error ? err.message : 'Request failed',
      });
    }
  };

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined);

function dateParam(value: unknown, name: string): string | undefined {
  const raw = text(value);
  if (raw === undefined) return undefined;
  if (Number.isNaN(Date.parse(raw))) throw invalid(`"${name}" must be a date`);
  return new Date(raw).toISOString();
}

function intParam(value: unknown, name: string): number | undefined {
  const raw = text(value);
  if (raw === undefined) return undefined;
  if (!/^\d{1,15}$/.test(raw)) throw invalid(`"${name}" must be a number`);
  return Number(raw);
}

router.get(
  '/',
  handle((req): HistoryListResponse => {
    const { query } = req;
    const workspaceDir = canonicalizePath(getWorkspaceDir());
    const limit = Math.min(Math.max(intParam(query.limit, 'limit') ?? 50, 1), MAX_PAGE);
    const view = query.view === 'global' || query.view === 'all' ? query.view : 'workspace';
    const rows = listOperations({
      view,
      workspaceDir,
      agent: text(query.agent),
      area: text(query.area),
      action: text(query.action),
      status: text(query.status),
      deleted: query.deleted === 'true',
      from: dateParam(query.from, 'from'),
      to: dateParam(query.to, 'to'),
      path: text(query.path),
      before: intParam(query.cursor, 'cursor'),
      limit: limit + 1,
    });
    const page = rows.slice(0, limit);
    return {
      workspaceDir,
      entries: page.map(toEntry),
      nextCursor: rows.length > limit ? page[page.length - 1].seq : null,
    };
  }),
);

/** Operations that stopped halfway and wait for the user. */
router.get(
  '/recovery',
  handle(() => {
    reconcileOperations();
    return { entries: getAwaitingUser().map(toEntry) };
  }),
);

router.get('/usage', handle(historyUsage));

function cleanupRequest(body: Record<string, unknown>): CleanupRequest {
  if (body.all === true) return { all: true };
  const { maxOperations, maxMegabytes } = body;
  if (maxOperations === undefined && maxMegabytes === undefined) return { all: false };
  const inRange = (value: unknown, min: number, max: number) =>
    Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
  if (!inRange(maxOperations, 1, 10_000)) throw invalid('Keep between 1 and 10000 changes');
  if (!inRange(maxMegabytes, 16, 10_240)) throw invalid('Use between 16 and 10240 MB');
  return { all: false, limits: { maxOperations, maxMegabytes } as HistoryLimits };
}

router.post(
  '/cleanup/preview',
  handle((req) => previewCleanup(cleanupRequest(req.body))),
);

router.post(
  '/cleanup',
  handle((req) => {
    if (!Number.isInteger(req.body.expectedDeletes)) {
      throw invalid('"expectedDeletes" must be the number from the preview');
    }
    applyCleanup(cleanupRequest(req.body), req.body.expectedDeletes);
    return historyUsage();
  }),
);

function findOperation(req: Request) {
  const operation = getOperation(String(req.params.id));
  if (operation) return operation;
  throw new OperationError('This change is no longer in History', 404, 'not_found');
}

router.get(
  '/:id',
  handle((req) => {
    const operation = findOperation(req);
    const { blockers } = planRecovery(operation.id, { action: 'revert' });
    return toDetail(operation, { possible: blockers.length === 0, blockers });
  }),
);

router.get(
  '/:id/files/:position',
  handle((req) =>
    diffTarget(findOperation(req).id, intParam(req.params.position, 'position') as number),
  ),
);

function parseAction(body: Record<string, unknown>): HistoryRequestAction {
  if (body.action === 'revert') return { action: 'revert' };
  const { position, side } = body;
  if (
    body.action === 'restore' &&
    Number.isInteger(position) &&
    (side === 'before' || side === 'after')
  ) {
    return { action: 'restore', position: position as number, side };
  }
  throw invalid('"action" must be "revert", or "restore" with a "position" and a "side"');
}

router.post(
  '/:id/preview',
  handle((req) => previewRecovery(findOperation(req).id, parseAction(req.body))),
);

router.post(
  '/:id/apply',
  handle((req) => {
    const operation = findOperation(req);
    const action = parseAction(req.body);
    const requestId = parseRequestId(req.body.requestId);
    const token = text(req.body.token);
    if (!requestId) throw invalid('"requestId" is required');
    if (!token) throw invalid('"token" from the preview is required');
    const result = applyRecovery(operation.id, action, {
      token,
      requestId,
      confirmGlobal: req.body.confirmGlobal === true,
    });
    if (operation.area === 'paths') {
      reinitializeWatcher().catch((err: unknown) => {
        console.error(`[history] ${REGISTRY_ID} watcher reinit error:`, err);
      });
    }
    return result;
  }),
);

/** The user looked at an incomplete change and keeps the files as they are. */
router.post(
  '/:id/review',
  handle((req) => {
    const operation = findOperation(req);
    if (!awaitsReview(operation) || !operation.finished_at) {
      throw new OperationError('This change does not wait for a review', 409, 'not_awaiting');
    }
    markReviewed(operation.id);
    return { reviewed: true };
  }),
);

export default router;
