import type { HistoryCleanupPreview, HistoryUsageResponse } from '../../../shared/history.js';
import { prepare, transaction } from '../db/db.js';
import {
  compactDatabase,
  deleteOperations,
  finishedOperations,
  getHistoryLimits,
  getHistoryUsage,
  operationsOverLimit,
  type HistoryLimits,
} from '../db/operations.js';
import { setSetting } from '../db/settings.js';
import { OperationError } from '../writer/errors.js';

export interface CleanupRequest {
  /** New limits to store. Lowering them deletes what no longer fits. */
  limits?: HistoryLimits;
  /** Deletes every finished operation, whatever the limits are. */
  all: boolean;
}

export function historyUsage(): HistoryUsageResponse {
  const usage = getHistoryUsage();
  const pragma = (name: string) =>
    Number(Object.values(prepare<[], Record<string, number>>(`PRAGMA ${name}`).get() ?? {})[0]);
  return {
    operations: usage.operations,
    awaitingReview: usage.awaiting,
    bytes: usage.bytes,
    databaseBytes: pragma('page_count') * pragma('page_size'),
    ...getHistoryLimits(),
    oldest: oldestExcept([]),
  };
}

function oldestExcept(deleted: string[]): string | null {
  return (
    prepare<[string], { oldest: string | null }>(
      `SELECT min(created_at) AS oldest FROM operations
       WHERE id NOT IN (SELECT value FROM json_each(?))`,
    ).get([JSON.stringify(deleted)])?.oldest ?? null
  );
}

const affected = ({ limits, all }: CleanupRequest) =>
  all ? finishedOperations() : operationsOverLimit(limits ?? getHistoryLimits());

export function previewCleanup(request: CleanupRequest): HistoryCleanupPreview {
  const ids = affected(request);
  const usage = getHistoryUsage();
  const kept = prepare<[string], { bytes: number | null }>(
    `WITH kept AS (SELECT before_hash, after_hash FROM operation_targets
       WHERE operation_id NOT IN (SELECT value FROM json_each(?)))
     SELECT sum(size) AS bytes FROM snapshots
     WHERE hash IN (SELECT before_hash FROM kept UNION SELECT after_hash FROM kept)`,
  ).get([JSON.stringify(ids)]);
  return {
    deletes: ids.length,
    keeps: usage.operations - ids.length,
    awaitingReview: usage.awaiting,
    freesBytes: usage.bytes - (kept?.bytes ?? 0),
    oldestKept: oldestExcept(ids),
  };
}

/** Deletes for good. `expectedDeletes` is the number the user agreed to. */
export function applyCleanup(request: CleanupRequest, expectedDeletes: number): void {
  const ids = affected(request);
  if (ids.length !== expectedDeletes) {
    throw new OperationError(
      'History changed since the preview. Nothing was deleted',
      409,
      'stale_preview',
    );
  }
  transaction(() => {
    if (request.limits) {
      setSetting('history_max_operations', request.limits.maxOperations);
      setSetting('history_max_megabytes', request.limits.maxMegabytes);
    }
    deleteOperations(ids);
  });
  if (ids.length === 0) return;
  try {
    compactDatabase();
  } catch (err) {
    // The records are gone. Only giving the space back failed, e.g. on a full disk.
    console.error('[history] compacting failed:', err instanceof Error ? err.message : err);
  }
}
