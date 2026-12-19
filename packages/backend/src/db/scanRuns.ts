import { prepare } from './db.js';

export interface ScanRunRow {
  id: number;
  started_at: string;
  finished_at: string;
  duration_ms: number;
  agents_found: number;
  mcp_total: number;
  skills_total: number;
  triggered_by: 'startup' | 'manual' | 'file_change' | 'api';
}

export interface ScanRunInput {
  started_at: string;
  finished_at: string;
  duration_ms: number;
  agents_found: number;
  mcp_total: number;
  skills_total: number;
  triggered_by: 'startup' | 'manual' | 'file_change' | 'api';
}

/** Maximum number of scan history rows retained in SQLite. */
export const MAX_SCAN_RUNS = 200;

const insertStmt = prepare<object>(`
  INSERT INTO scan_runs (started_at, finished_at, duration_ms, agents_found, mcp_total, skills_total, triggered_by)
  VALUES (@started_at, @finished_at, @duration_ms, @agents_found, @mcp_total, @skills_total, @triggered_by)
`);

const recentStmt = prepare<[number], ScanRunRow>(
  `SELECT * FROM scan_runs ORDER BY started_at DESC, id DESC LIMIT ?`,
);

const latestStmt = prepare<[], ScanRunRow>(
  `SELECT * FROM scan_runs ORDER BY started_at DESC, id DESC LIMIT 1`,
);

const pruneStmt = prepare<{ keep: number }>(`
  DELETE FROM scan_runs
  WHERE id NOT IN (
    SELECT id FROM scan_runs ORDER BY id DESC LIMIT @keep
  )
`);

export function pruneScanRuns(keep = MAX_SCAN_RUNS): void {
  const limit = Math.max(1, Math.floor(keep));
  pruneStmt.run({ keep: limit });
}

export function insertScanRun(input: ScanRunInput): number {
  const result = insertStmt.run(input);
  const id = Number(result.lastInsertRowid);
  pruneScanRuns();
  return id;
}

export function getRecentRuns(limit = 20): ScanRunRow[] {
  return recentStmt.all([Math.max(1, Math.floor(limit))]);
}

export function getLatestRun(): ScanRunRow | undefined {
  return latestStmt.get();
}
