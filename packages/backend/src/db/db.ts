import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DATA_DIR } from '../dataDir.js';
import { ensurePrivateDir, setPrivateFileMode } from '../privateFs.js';
import { MIGRATIONS } from './migrations.js';

type Params = object;

export interface Statement<P extends Params, R> {
  run(params?: P): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(params?: P): R | undefined;
  all(params?: P): R[];
}

function secureDatabaseFiles(location: string): void {
  if (location === ':memory:') return;
  setPrivateFileMode(location);
  setPrivateFileMode(`${location}-wal`);
  setPrivateFileMode(`${location}-shm`);
}

function openDatabase(): DatabaseSync {
  const location = process.env.AIDIT_DB_PATH ?? join(DATA_DIR, 'aidit.db');
  ensurePrivateDir(DATA_DIR);
  if (location !== ':memory:') {
    const dbDir = dirname(location);
    if (dbDir !== DATA_DIR && !existsSync(dbDir)) {
      mkdirSync(dbDir, { recursive: true, mode: 0o700 });
    }
    if (!existsSync(location)) {
      try {
        writeFileSync(location, '', { mode: 0o600, flag: 'wx' });
      } catch (err) {
        if (!(err && typeof err === 'object' && 'code' in err && err.code === 'EEXIST')) {
          throw err;
        }
      }
    }
    setPrivateFileMode(location);
  }
  const database = new DatabaseSync(location);
  database.exec('PRAGMA journal_mode = WAL');
  database.exec('PRAGMA foreign_keys = ON');
  // A second aidit on the same data directory should wait for a write, not fail.
  database.exec('PRAGMA busy_timeout = 2000');
  migrate(database);
  secureDatabaseFiles(location);
  return database;
}

function migrate(database: DatabaseSync): void {
  const row = database.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let version = row.user_version; version < MIGRATIONS.length; version++) {
    database.exec('BEGIN');
    try {
      database.exec(MIGRATIONS[version]);
      database.exec(`PRAGMA user_version = ${version + 1}`);
      database.exec('COMMIT');
    } catch (err) {
      database.exec('ROLLBACK');
      throw err;
    }
  }
}

export const db = openDatabase();

/**
 * Typed wrapper around node:sqlite statements. Positional params are passed as
 * an array, named params (`@name`) as an object.
 */
export function prepare<P extends Params = SQLInputValue[], R = unknown>(
  sql: string,
): Statement<P, R> {
  const stmt = db.prepare(sql);
  const spread = (params?: P): SQLInputValue[] => {
    if (params === undefined) return [];
    return Array.isArray(params)
      ? (params as SQLInputValue[])
      : [params as unknown as SQLInputValue];
  };
  return {
    run: (params) => stmt.run(...spread(params)),
    get: (params) => stmt.get(...spread(params)) as R | undefined,
    all: (params) => stmt.all(...spread(params)) as R[],
  };
}

let transactionDepth = 0;

/** Runs `fn` in a transaction. A nested call joins the one already open. */
export function transaction(fn: () => void): void {
  if (transactionDepth > 0) {
    fn();
    return;
  }
  db.exec('BEGIN IMMEDIATE');
  transactionDepth++;
  try {
    fn();
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* SQLite already rolled back, e.g. when the disk is full */
    }
    throw err;
  } finally {
    transactionDepth--;
  }
}
