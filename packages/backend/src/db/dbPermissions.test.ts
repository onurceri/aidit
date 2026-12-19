import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// Override the test setup env before the db module is imported so we exercise a real file.
const root = mkdtempSync(join(tmpdir(), 'aidit-dbperm-'));
const dataDir = join(root, 'data');
const dbPath = join(dataDir, 'aidit.db');
const previousDataDir = process.env.AIDIT_DATA_DIR;
const previousDbPath = process.env.AIDIT_DB_PATH;
process.env.AIDIT_DATA_DIR = dataDir;
process.env.AIDIT_DB_PATH = dbPath;

const { insertWriteLog } = await import('./writeLog.js');

afterAll(() => {
  if (previousDataDir === undefined) delete process.env.AIDIT_DATA_DIR;
  else process.env.AIDIT_DATA_DIR = previousDataDir;
  if (previousDbPath === undefined) delete process.env.AIDIT_DB_PATH;
  else process.env.AIDIT_DB_PATH = previousDbPath;
});

const modeOf = (p: string): number => statSync(p).mode & 0o777;

describe('database file permissions', () => {
  it('keeps the data directory private and the database file owner-only', () => {
    insertWriteLog({
      path_entry_id: 'perm-entry',
      absolute_path: join(root, 'config.json'),
      backup_path: '',
      content_before: '',
      content_after: '{}',
      triggered_by: 'user_json',
    });
    expect(modeOf(dataDir)).toBe(0o700);
    expect(modeOf(dbPath)).toBe(0o600);
  });
});
