import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { canonicalizePath } from '../canonicalPath.js';
import { BACKUP_BASE } from '../dataDir.js';
import type { OperationAction } from '../db/operations.js';
import { getSetting } from '../db/settings.js';
import { ensurePrivateDir, setPrivateFileMode } from '../privateFs.js';
import { runOperation, type OperationMeta, type PlannedTarget } from './operations.js';

export { hasSymlinkComponent } from './fileState.js';

export const SKILLS_BACKUP_BASE = join(BACKUP_BASE, 'skills');

/** Backup filenames are timestamp + random suffix, always ending in `.bak`. */
const BACKUP_FILENAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*\.bak$/;

export interface SkillBackupEntry {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export interface SkillSnapshot {
  path: string;
  exists: boolean;
  content: string;
  lastModified: string | null;
  contentHash: string | null;
}

export interface SkillWriteConflict {
  path: string;
  exists: boolean;
  content: string;
  lastModified: string | null;
  contentHash: string | null;
}

export class SkillWriteConflictError extends Error {
  statusCode = 409;
  conflict = true;
  current: SkillWriteConflict;

  constructor(message: string, current: SkillWriteConflict) {
    super(message);
    this.name = 'SkillWriteConflictError';
    this.current = current;
  }
}

export function hashContent(content: string): string {
  return createHash('sha256').update(content, 'utf-8').digest('hex');
}

/** Each file gets its own backup directory, keyed by a hash of its absolute path. */
function fileBackupDir(absolutePath: string): string {
  const key = createHash('sha256').update(absolutePath, 'utf-8').digest('hex').slice(0, 32);
  return join(SKILLS_BACKUP_BASE, key);
}

export function readSkillSnapshot(absolutePath: string): SkillSnapshot {
  if (!existsSync(absolutePath)) {
    return {
      path: absolutePath,
      exists: false,
      content: '',
      lastModified: null,
      contentHash: null,
    };
  }

  const stat = statSync(absolutePath);
  if (!stat.isFile()) {
    throw Object.assign(new Error('Path is not a regular file'), { statusCode: 400 });
  }

  const content = readFileSync(absolutePath, 'utf-8');
  return {
    path: absolutePath,
    exists: true,
    content,
    lastModified: stat.mtime.toISOString(),
    contentHash: hashContent(content),
  };
}

function pruneBackupsInDir(dir: string, maxCount?: number): void {
  const retentionRaw = maxCount ?? getSetting<number>('backup_retention') ?? 10;
  const retention = Number.isFinite(retentionRaw) ? Math.max(0, Math.floor(retentionRaw)) : 10;
  const backups = listBackupsInDir(dir);
  if (backups.length <= retention) return;

  for (const backup of backups.slice(retention)) {
    try {
      unlinkSync(join(dir, backup.filename));
    } catch {
      /* non-fatal */
    }
  }
}

function listBackupsInDir(dir: string): SkillBackupEntry[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.bak'))
    .map((filename) => {
      const stat = statSync(join(dir, filename));
      return {
        filename,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.filename.localeCompare(a.filename));
}

function createBackupForFile(realPath: string, content: Buffer): string {
  ensurePrivateDir(SKILLS_BACKUP_BASE);
  const dir = fileBackupDir(realPath);
  ensurePrivateDir(dir);

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `${timestamp}-${randomBytes(4).toString('hex')}.bak`;
  const backupPath = join(dir, filename);
  writeFileSync(backupPath, content, { mode: 0o600, flag: 'wx' });
  setPrivateFileMode(backupPath);
  return backupPath;
}

/**
 * Backups are keyed by the canonical file. Older versions keyed them by the path
 * that was requested, so that directory is still consulted for linked files.
 */
function backupDirs(path: string, realPath: string): string[] {
  return [...new Set([fileBackupDir(realPath), fileBackupDir(path)])];
}

export function listSkillBackups(
  path: string,
  realPath: string = canonicalizePath(path),
): SkillBackupEntry[] {
  return backupDirs(path, realPath)
    .flatMap(listBackupsInDir)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.filename.localeCompare(a.filename));
}

export function pruneSkillBackups(realPath: string, maxCount?: number): void {
  pruneBackupsInDir(fileBackupDir(realPath), maxCount);
}

export function readSkillBackupContent(
  path: string,
  filename: string,
  realPath: string = canonicalizePath(path),
): string {
  if (!BACKUP_FILENAME.test(filename) || filename.includes('..')) {
    throw Object.assign(new Error('Invalid backup filename'), { statusCode: 400 });
  }
  const backupPath = backupDirs(path, realPath)
    .map((dir) => join(dir, filename))
    .find((candidate) => existsSync(candidate));
  if (!backupPath) {
    throw Object.assign(new Error(`Backup file not found: ${filename}`), { statusCode: 404 });
  }
  return readFileSync(backupPath, 'utf-8');
}

export interface SafeSkillWriteOptions {
  /** `null` means the file must not exist yet; a string must match the current mtime. */
  expectedLastModified?: string | null;
  /** `null` means the file must not exist yet; a string must match the current content hash. */
  expectedContentHash?: string | null;
  /** Set false when restoring to skip conflict checks (not currently used by routes). */
  checkConflict?: boolean;
  record?: WriteRecord;
  /** Canonical target that was authorised. The write fails if the path resolves elsewhere. */
  realPath?: string;
}

export interface SafeSkillWriteResult {
  path: string;
  realPath: string;
  content: string;
  lastModified: string;
  contentHash: string;
  backupPath: string | null;
  /** Null when the file already held this content, so nothing was written. */
  operationId: string | null;
  created: boolean;
}

export function assertNoSkillConflict(before: SkillSnapshot, options: SafeSkillWriteOptions): void {
  if (options.checkConflict === false) return;

  if (Object.prototype.hasOwnProperty.call(options, 'expectedLastModified')) {
    const expected = options.expectedLastModified;
    if (expected === null) {
      if (before.exists) {
        throw new SkillWriteConflictError('File was created on disk since it was loaded', before);
      }
    } else if (!before.exists || before.lastModified !== expected) {
      throw new SkillWriteConflictError('File changed on disk since it was loaded', before);
    }
  }

  if (Object.prototype.hasOwnProperty.call(options, 'expectedContentHash')) {
    const expected = options.expectedContentHash;
    if (expected === null) {
      if (before.exists) {
        throw new SkillWriteConflictError('File was created on disk since it was loaded', before);
      }
    } else if (!before.exists || before.contentHash !== expected) {
      throw new SkillWriteConflictError('File changed on disk since it was loaded', before);
    }
  }
}

/** Keeps the `.bak` copies that the per-file backup list shows. */
export function skillBackupHooks(realPath: string): Pick<PlannedTarget, 'backup' | 'written'> {
  return {
    backup: (before) => createBackupForFile(realPath, before),
    written: () => pruneSkillBackups(realPath),
  };
}

/** Where a write belongs in History. */
export interface WriteRecord extends OperationMeta {
  logicalId: string;
  scope: 'global' | 'project';
}

const defaultRecord = (path: string, action: OperationAction): WriteRecord => ({
  area: 'skill',
  action,
  item: basename(dirname(path)),
  logicalId: `skill:${path}`,
  scope: 'project',
});

/** Checks for conflicts, then backs up and atomically writes a text file. */
export function safeWriteSkillFile(
  absolutePath: string,
  content: string,
  options: SafeSkillWriteOptions = {},
): SafeSkillWriteResult {
  const realPath = options.realPath ?? canonicalizePath(absolutePath);
  const record = options.record ?? defaultRecord(absolutePath, 'edit');
  const { operationId, targets } = runOperation(record, [
    {
      ...skillBackupHooks(realPath),
      logicalId: record.logicalId,
      path: absolutePath,
      realPath,
      scope: record.scope,
      agent: record.agent,
      after: { content: Buffer.from(content, 'utf-8') },
      check: () =>
        assertNoSkillConflict({ ...readSkillSnapshot(realPath), path: absolutePath }, options),
    },
  ]);

  return {
    path: absolutePath,
    realPath,
    content,
    lastModified: statSync(realPath).mtime.toISOString(),
    contentHash: hashContent(content),
    backupPath: targets[0].backupPath,
    operationId,
    created: targets[0].before.state === 'missing',
  };
}

/** Deletes a file that is still the version the user saw. Returns the backup kept of it. */
export function deleteTextFile(
  path: string,
  realPath: string,
  expectedHash: string,
  record: WriteRecord = defaultRecord(path, 'delete'),
): { backupPath: string; operationId: string } {
  const { operationId, targets } = runOperation(record, [
    {
      ...skillBackupHooks(realPath),
      logicalId: record.logicalId,
      path,
      realPath,
      scope: record.scope,
      agent: record.agent,
      after: null,
      check: () =>
        assertNoSkillConflict(readSkillSnapshot(realPath), { expectedContentHash: expectedHash }),
    },
  ]);
  return { backupPath: targets[0].backupPath as string, operationId: operationId as string };
}
