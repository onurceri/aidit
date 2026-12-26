import { createHash } from 'node:crypto';
import { db, prepare, transaction } from './db.js';
import { getSetting } from './settings.js';

export type OperationArea = 'mcp' | 'skill' | 'instruction' | 'prompt' | 'command' | 'paths';
export type OperationAction =
  | 'create'
  | 'edit'
  | 'delete'
  | 'rename'
  | 'toggle'
  | 'copy'
  | 'sync'
  | 'import'
  | 'reset'
  | 'restore'
  | 'revert';

/** `failed` means nothing was written. */
export type OperationStatus =
  'prepared' | 'applying' | 'completed' | 'failed' | 'partial' | 'needs_review';

export type TargetResult = 'pending' | 'applied' | 'not_applied' | 'not_attempted' | 'uncertain';

/** A zero-byte file is `empty`, never `missing`. */
export type FileExistence = 'missing' | 'empty' | 'non-empty';

export interface OperationRow {
  seq: number;
  id: string;
  request_id: string | null;
  created_at: string;
  finished_at: string | null;
  workspace_dir: string;
  area: OperationArea;
  action: OperationAction;
  item: string;
  agent: string | null;
  source_agent: string | null;
  has_global: number;
  has_project: number;
  status: OperationStatus;
  error_code: string | null;
  /** The operation this one reverted. It may have been cleaned up since. */
  reverts_id: string | null;
  details: string;
}

export interface TargetRow {
  operation_id: string;
  position: number;
  /** What aidit resolves again before any later write, e.g. `config:<entryId>`. */
  logical_id: string;
  path: string;
  /** Physical file at the time. A record, not a permission to write there. */
  real_path: string;
  /** Workspace whose part of a shared file this is about, if not the whole file. */
  projection: string | null;
  scope: 'global' | 'project';
  agent: string | null;
  before_state: FileExistence;
  before_hash: string | null;
  before_size: number | null;
  before_mode: number | null;
  after_state: FileExistence;
  after_hash: string | null;
  after_size: number | null;
  after_mode: number | null;
  result: TargetResult;
  error_code: string | null;
}

export type NewOperation = Omit<OperationRow, 'seq' | 'finished_at' | 'error_code'>;

const UNFINISHED = `status IN ('prepared', 'applying')`;
/** Nothing may be cleaned up while the user still has to decide about it. */
const AWAITS_USER = `(${UNFINISHED} OR (status IN ('partial', 'needs_review')
  AND id NOT IN (SELECT operation_id FROM operation_reviews)))`;

const insertOperationStmt = prepare<object>(`
  INSERT INTO operations (id, request_id, created_at, workspace_dir, area, action, item, agent,
    source_agent, has_global, has_project, status, reverts_id, details)
  VALUES (@id, @request_id, @created_at, @workspace_dir, @area, @action, @item, @agent,
    @source_agent, @has_global, @has_project, @status, @reverts_id, @details)
`);
const insertTargetStmt = prepare<object>(`
  INSERT INTO operation_targets VALUES (@operation_id, @position, @logical_id, @path, @real_path,
    @projection, @scope, @agent, @before_state, @before_hash, @before_size, @before_mode,
    @after_state, @after_hash, @after_size, @after_mode, @result, @error_code)
`);
const insertFolderStmt = prepare<[string, string]>(
  `INSERT INTO operation_folders (operation_id, path) VALUES (?, ?)`,
);
const insertSnapshotStmt = prepare<object>(
  `INSERT OR IGNORE INTO snapshots (hash, size, content) VALUES (@hash, @size, @content)`,
);
const snapshotStmt = prepare<[string], { content: Uint8Array }>(
  `SELECT content FROM snapshots WHERE hash = ?`,
);
const byIdStmt = prepare<[string], OperationRow>(`SELECT * FROM operations WHERE id = ?`);
const byRequestStmt = prepare<[string], OperationRow>(
  `SELECT * FROM operations WHERE request_id = ?`,
);
const targetsStmt = prepare<[string], TargetRow>(
  `SELECT * FROM operation_targets WHERE operation_id = ? ORDER BY position`,
);
const foldersStmt = prepare<[string], { path: string }>(
  `SELECT path FROM operation_folders WHERE operation_id = ? ORDER BY length(path) DESC`,
);
const updateStatusStmt = prepare<object>(`
  UPDATE operations SET status = @status, error_code = @error_code, finished_at = @finished_at
  WHERE id = @id
`);
const updateTargetStmt = prepare<object>(`
  UPDATE operation_targets SET result = @result, error_code = @error_code, after_mode = @after_mode
  WHERE operation_id = @operation_id AND position = @position
`);
const revertsOfStmt = prepare<[string], OperationRow>(
  `SELECT * FROM operations WHERE reverts_id = ? AND action = 'revert' AND status = 'completed'
   ORDER BY seq DESC`,
);
const newerStmt = prepare<[number, string], OperationRow>(
  `SELECT * FROM operations WHERE seq > ? AND status != 'failed' AND id IN
     (SELECT operation_id FROM operation_targets WHERE real_path = ? AND result != 'not_attempted')
   ORDER BY seq DESC`,
);
const unfinishedStmt = prepare<[], OperationRow>(`SELECT * FROM operations WHERE ${UNFINISHED}`);
const awaitingStmt = prepare<[], OperationRow>(
  `SELECT * FROM operations WHERE ${AWAITS_USER} ORDER BY seq DESC`,
);
const reviewStmt = prepare<[string, string]>(
  `INSERT OR IGNORE INTO operation_reviews (operation_id, reviewed_at) VALUES (?, ?)`,
);
const reviewedStmt = prepare<[string], { reviewed_at: string }>(
  `SELECT reviewed_at FROM operation_reviews WHERE operation_id = ?`,
);

export function insertOperation(
  operation: NewOperation,
  targets: TargetRow[],
  folders: string[],
  contents: Map<string, Buffer>,
): void {
  transaction(() => {
    insertOperationStmt.run(operation);
    for (const [hash, content] of contents) {
      insertSnapshotStmt.run({ hash, size: content.length, content });
      // An older damaged row under the same hash must not be trusted as the new copy.
      if (!readSnapshot(hash)) {
        prepare<[Uint8Array, number, string]>(
          `UPDATE snapshots SET content = ?, size = ? WHERE hash = ?`,
        ).run([content, content.length, hash]);
      }
    }
    for (const target of targets) insertTargetStmt.run(target);
    for (const folder of folders) insertFolderStmt.run([operation.id, folder]);
  });
}

/** The stored bytes, or null when they are gone or no longer match their hash. */
export function readSnapshot(hash: string): Buffer | null {
  const row = snapshotStmt.get([hash]);
  if (!row) return null;
  const content = Buffer.from(row.content);
  return createHash('sha256').update(content).digest('hex') === hash ? content : null;
}

export const getOperation = (id: string) => byIdStmt.get([id]);
export const getOperationByRequest = (requestId: string) => byRequestStmt.get([requestId]);
export const getTargets = (id: string) => targetsStmt.all([id]);
export const getFolders = (id: string) => foldersStmt.all([id]).map((row) => row.path);
export const getRevertsOf = (id: string) => revertsOfStmt.all([id]);
export const getUnfinished = () => unfinishedStmt.all();
export const getAwaitingUser = () => awaitingStmt.all();
export const isReviewed = (id: string) => reviewedStmt.get([id]) !== undefined;
export const markReviewed = (id: string) => reviewStmt.run([id, new Date().toISOString()]);

/** Later operations that touched the same file, newest first. */
export const getNewer = (seq: number, realPath: string) => newerStmt.all([seq, realPath]);

export function setStatus(
  id: string,
  status: OperationStatus,
  errorCode: string | null = null,
): void {
  const running = status === 'prepared' || status === 'applying';
  updateStatusStmt.run({
    id,
    status,
    error_code: errorCode,
    finished_at: running ? null : new Date().toISOString(),
  });
}

export function setTargetResult(target: TargetRow): void {
  updateTargetStmt.run({
    operation_id: target.operation_id,
    position: target.position,
    result: target.result,
    error_code: target.error_code,
    after_mode: target.after_mode,
  });
}

export interface OperationFilter {
  view?: 'workspace' | 'global' | 'all';
  workspaceDir: string;
  agent?: string;
  area?: string;
  action?: string;
  status?: string;
  /** Operations that removed at least one file. */
  deleted?: boolean;
  from?: string;
  to?: string;
  path?: string;
  before?: number;
  limit: number;
}

export interface OperationListRow extends OperationRow {
  created: number;
  modified: number;
  removed: number;
  target_count: number;
}

const COUNTS = `
  (SELECT count(*) FROM operation_targets t WHERE t.operation_id = o.id) AS target_count,
  (SELECT count(*) FROM operation_targets t WHERE t.operation_id = o.id AND t.result = 'applied'
     AND t.before_state = 'missing') AS created,
  (SELECT count(*) FROM operation_targets t WHERE t.operation_id = o.id AND t.result = 'applied'
     AND t.before_state != 'missing' AND t.after_state != 'missing') AS modified,
  (SELECT count(*) FROM operation_targets t WHERE t.operation_id = o.id AND t.result = 'applied'
     AND t.after_state = 'missing') AS removed`;

export function listOperations(filter: OperationFilter): OperationListRow[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  const add = (sql: string, ...values: (string | number)[]) => {
    where.push(sql);
    params.push(...values);
  };
  if (filter.view === 'global') add('o.has_global = 1');
  else if (filter.view !== 'all') {
    add('(o.has_global = 1 OR (o.has_project = 1 AND o.workspace_dir = ?))', filter.workspaceDir);
  }
  if (filter.agent) add('(o.agent = ? OR o.source_agent = ?)', filter.agent, filter.agent);
  if (filter.area) add('o.area = ?', filter.area);
  if (filter.action) add('o.action = ?', filter.action);
  if (filter.status) add('o.status = ?', filter.status);
  if (filter.from) add('o.created_at >= ?', filter.from);
  if (filter.to) add('o.created_at < ?', filter.to);
  if (filter.before !== undefined) add('o.seq < ?', filter.before);
  if (filter.path) {
    add(
      'o.id IN (SELECT operation_id FROM operation_targets WHERE real_path = ? OR path = ?)',
      filter.path,
      filter.path,
    );
  }
  if (filter.deleted) {
    add(
      `o.id IN (SELECT operation_id FROM operation_targets
        WHERE after_state = 'missing' AND result = 'applied')`,
    );
  }
  return prepare<(string | number)[], OperationListRow>(
    `SELECT o.*, ${COUNTS} FROM operations o
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY o.seq DESC LIMIT ?`,
  ).all([...params, filter.limit]);
}

export function getListRow(id: string): OperationListRow | undefined {
  return prepare<[string], OperationListRow>(
    `SELECT o.*, ${COUNTS} FROM operations o WHERE o.id = ?`,
  ).get([id]);
}

export interface HistoryLimits {
  maxOperations: number;
  maxMegabytes: number;
}

export function getHistoryLimits(): HistoryLimits {
  const read = (key: string, fallback: number) => {
    const value = Number(getSetting<unknown>(key));
    return Number.isInteger(value) && value > 0 ? value : fallback;
  };
  return {
    maxOperations: read('history_max_operations', 100),
    maxMegabytes: read('history_max_megabytes', 256),
  };
}

export const maxHistoryBytes = (limits = getHistoryLimits()) => limits.maxMegabytes * 1024 * 1024;

export interface HistoryUsage {
  operations: number;
  awaiting: number;
  bytes: number;
}

export function getHistoryUsage(): HistoryUsage {
  const count = (sql: string) => Number(prepare<[], { n: number | null }>(sql).get()?.n ?? 0);
  return {
    operations: count(`SELECT count(*) AS n FROM operations`),
    awaiting: count(`SELECT count(*) AS n FROM operations WHERE ${AWAITS_USER}`),
    bytes: count(`SELECT sum(size) AS n FROM snapshots`),
  };
}

/**
 * Finished operations beyond the limits, oldest first and always whole. Once one does
 * not fit, everything older goes too, so what is left has no gaps. `keepNewest` spares
 * the most recent one, which has just been promised to the user.
 */
export function operationsOverLimit(limits: HistoryLimits, keepNewest = true): string[] {
  const usage = getHistoryUsage();
  const budget = maxHistoryBytes(limits);
  if (usage.operations - usage.awaiting <= limits.maxOperations && usage.bytes <= budget) return [];

  const sizes = prepare<[string], { hash: string; size: number }>(
    `SELECT hash, size FROM snapshots WHERE hash IN
       (SELECT before_hash FROM operation_targets WHERE operation_id = ?1
        UNION SELECT after_hash FROM operation_targets WHERE operation_id = ?1)`,
  );
  const kept = new Set<string>();
  let bytes = 0;
  const cost = (id: string) => sizes.all([id]).filter((row) => !kept.has(row.hash));
  const keep = (rows: { hash: string; size: number }[]) => {
    for (const row of rows) {
      kept.add(row.hash);
      bytes += row.size;
    }
  };
  for (const row of getAwaitingUser()) keep(cost(row.id));

  const finished = prepare<[], { id: string }>(
    `SELECT id FROM operations WHERE NOT ${AWAITS_USER} ORDER BY seq DESC`,
  ).all();
  for (const [index, { id }] of finished.entries()) {
    const rows = cost(id);
    const fits =
      index < limits.maxOperations &&
      bytes + rows.reduce((sum, row) => sum + row.size, 0) <= budget;
    if (!fits && !(keepNewest && index === 0)) {
      return finished.slice(index).map((row) => row.id);
    }
    keep(rows);
  }
  return [];
}

/** Every operation that may be deleted on request. */
export function finishedOperations(): string[] {
  return prepare<[], { id: string }>(`SELECT id FROM operations WHERE NOT ${AWAITS_USER}`)
    .all()
    .map((row) => row.id);
}

export function deleteOperations(ids: string[]): void {
  if (ids.length === 0) return;
  const remove = prepare<[string]>(`DELETE FROM operations WHERE id = ? AND NOT ${AWAITS_USER}`);
  transaction(() => {
    for (const id of ids) remove.run([id]);
    db.exec(`DELETE FROM snapshots WHERE hash NOT IN (
      SELECT before_hash FROM operation_targets WHERE before_hash IS NOT NULL
      UNION SELECT after_hash FROM operation_targets WHERE after_hash IS NOT NULL)`);
  });
}

/** Gives freed space back and removes deleted contents from the database file. */
export function compactDatabase(): void {
  db.exec('VACUUM');
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
}
