import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db.js';
import {
  getLatestRun,
  getRecentRuns,
  insertScanRun,
  MAX_SCAN_RUNS,
  pruneScanRuns,
} from './scanRuns.js';

function runAt(index: number) {
  const iso = new Date(1_700_000_000_000 + index * 1000).toISOString();
  return {
    started_at: iso,
    finished_at: iso,
    duration_ms: 1,
    agents_found: 1,
    mcp_total: 1,
    skills_total: 0,
    triggered_by: 'manual' as const,
  };
}

beforeEach(() => {
  db.exec('DELETE FROM scan_runs');
});

describe('scan run history', () => {
  it('caps retained rows while keeping the newest runs', () => {
    const total = MAX_SCAN_RUNS + 25;
    for (let i = 0; i < total; i++) {
      insertScanRun(runAt(i));
    }

    const all = getRecentRuns(MAX_SCAN_RUNS + 100);
    expect(all).toHaveLength(MAX_SCAN_RUNS);
    expect(all[0].started_at).toBe(runAt(total - 1).started_at);
    expect(all[all.length - 1].started_at).toBe(runAt(total - MAX_SCAN_RUNS).started_at);
    expect(getLatestRun()?.started_at).toBe(runAt(total - 1).started_at);
  });

  it('returns at most the requested recent limit', () => {
    for (let i = 0; i < 5; i++) {
      insertScanRun(runAt(i));
    }
    expect(getRecentRuns(3).map((row) => row.started_at)).toEqual([
      runAt(4).started_at,
      runAt(3).started_at,
      runAt(2).started_at,
    ]);
  });

  it('prunes to a caller-provided bound', () => {
    for (let i = 0; i < 10; i++) {
      insertScanRun(runAt(i));
    }
    pruneScanRuns(4);
    expect(getRecentRuns(20)).toHaveLength(4);
    expect(getLatestRun()?.started_at).toBe(runAt(9).started_at);
  });
});
