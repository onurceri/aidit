import { chmodSync, mkdirSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// Override the test setup env before the db module is imported so we exercise a real file
// in a preexisting, user-owned shared directory.
const root = mkdtempSync(join(tmpdir(), 'aidit-shared-data-'));
const dataDir = join(root, 'shared');
const dbPath = join(dataDir, 'aidit.db');
mkdirSync(dataDir, { mode: 0o755 });
chmodSync(dataDir, 0o755);
const previousDataDir = process.env.AIDIT_DATA_DIR;
const previousDbPath = process.env.AIDIT_DB_PATH;
process.env.AIDIT_DATA_DIR = dataDir;
process.env.AIDIT_DB_PATH = dbPath;

await import('./db/db.js');

afterAll(() => {
  if (previousDataDir === undefined) delete process.env.AIDIT_DATA_DIR;
  else process.env.AIDIT_DATA_DIR = previousDataDir;
  if (previousDbPath === undefined) delete process.env.AIDIT_DB_PATH;
  else process.env.AIDIT_DB_PATH = previousDbPath;
});

const modeOf = (p: string): number => statSync(p).mode & 0o777;

describe('preexisting shared data directory permissions', () => {
  it('does not chmod a preexisting AIDIT_DATA_DIR but keeps the db file private', () => {
    expect(modeOf(dataDir)).toBe(0o755);
    expect(modeOf(dbPath)).toBe(0o600);
  });
});
