import { prepare } from './db.js';
import { getSetting } from './settings.js';
import { canonicalizePath } from '../canonicalPath.js';

export interface WriteLogRow {
  id: number;
  written_at: string;
  path_entry_id: string;
  absolute_path: string;
  backup_path: string;
  content_before: string;
  content_after: string;
  triggered_by: 'user_form' | 'user_json' | 'sync' | 'restore';
  /** Null for writes made before operation history existed. */
  operation_id: string | null;
}

export interface WriteLogInput {
  path_entry_id: string;
  absolute_path: string;
  backup_path: string;
  content_before: string;
  content_after: string;
  triggered_by: 'user_form' | 'user_json' | 'sync' | 'restore';
  operation_id?: string;
}

const insertStmt = prepare<object>(`
  INSERT INTO write_log (written_at, path_entry_id, absolute_path, backup_path, content_before, content_after, triggered_by, operation_id)
  VALUES (@written_at, @path_entry_id, @absolute_path, @backup_path, @content_before, @content_after, @triggered_by, @operation_id)
`);

const historyStmt = prepare<[string], WriteLogRow>(
  `SELECT * FROM write_log WHERE path_entry_id = ? ORDER BY written_at DESC, id DESC`,
);

const deleteByIdStmt = prepare<[number]>(`DELETE FROM write_log WHERE id = ?`);

const getByTimestampStmt = prepare<[string], WriteLogRow>(
  `SELECT * FROM write_log WHERE written_at = ?`,
);

const getByIdStmt = prepare<[number], WriteLogRow>(`SELECT * FROM write_log WHERE id = ?`);

function normalizeRetention(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
  }
  return 10;
}

function getLogRetention(): number {
  for (const key of [
    'write_log_retention',
    'history_retention',
    'log_retention',
    'backup_retention',
  ]) {
    const value = getSetting<number | string>(key);
    if (value !== undefined) return normalizeRetention(value);
  }
  return 10;
}

function canonicalPathOf(row: WriteLogRow): string {
  return canonicalizePath(row.absolute_path);
}

/** Returns history for one entry, optionally scoped to one canonical file target. */
export function getHistory(pathEntryId: string, absolutePath?: string): WriteLogRow[] {
  const rows = historyStmt.all([pathEntryId]);
  if (!absolutePath) return rows;
  const target = canonicalizePath(absolutePath);
  return rows.filter((row) => canonicalPathOf(row) === target);
}

export function pruneWriteLog(
  pathEntryId: string,
  absolutePath?: string,
  maxCount?: number,
): number {
  const retention = normalizeRetention(maxCount ?? getLogRetention());
  const rows = getHistory(pathEntryId, absolutePath);
  const toDelete = rows.slice(retention);
  for (const row of toDelete) {
    deleteByIdStmt.run([row.id]);
  }
  return toDelete.length;
}

export function insertWriteLog(input: WriteLogInput): number {
  const absolutePath = canonicalizePath(input.absolute_path);
  const result = insertStmt.run({
    ...input,
    operation_id: input.operation_id ?? null,
    absolute_path: absolutePath,
    written_at: new Date().toISOString(),
  });
  const id = Number(result.lastInsertRowid);
  try {
    pruneWriteLog(input.path_entry_id, absolutePath);
  } catch {
    /* retention is best-effort and must not fail the write */
  }
  return id;
}

export function getByTimestamp(timestamp: string): WriteLogRow | undefined {
  return getByTimestampStmt.get([timestamp]);
}

export function getById(id: number): WriteLogRow | undefined {
  return getByIdStmt.get([id]);
}
