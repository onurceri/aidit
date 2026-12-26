import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { canonicalizePath } from '../canonicalPath.js';
import { BACKUP_BASE } from '../dataDir.js';
import { getSetting } from '../db/settings.js';
import { ensurePrivateDir, setPrivateFileMode } from '../privateFs.js';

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

function isMissingPathError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'ENOENT'
  );
}

/** True when any existing component of `path` is a symlink. */
export function hasSymlinkComponent(path: string): boolean {
  let current = path;
  for (;;) {
    try {
      if (lstatSync(current).isSymbolicLink()) return true;
    } catch {
      /* this component does not exist yet */
    }
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

/**
 * Refuses to write when `path` no longer resolves to the `realPath` that was
 * authorised, or when a link has appeared somewhere along the real path.
 */
function assertSamePhysicalTarget(path: string, realPath: string): void {
  if (canonicalizePath(path) !== realPath || hasSymlinkComponent(realPath)) {
    throw Object.assign(new Error('The file now resolves to a different location'), {
      statusCode: 409,
      code: 'path_changed',
    });
  }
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

/**
 * Binary-safe backup and atomic write to the canonical `realPath`, so a symlink
 * at `path` survives. `executable` replaces the execute bits when supplied.
 */
export function writeSkillBytes(
  path: string,
  realPath: string,
  data: Buffer,
  executable?: number,
): string | null {
  assertSamePhysicalTarget(path, realPath);
  const exists = existsSync(realPath);

  let backupPath: string | null = null;
  if (exists) {
    try {
      backupPath = createBackupForFile(realPath, readFileSync(realPath));
    } catch (err) {
      throw Object.assign(
        new Error(`Failed to create backup: ${err instanceof Error ? err.message : String(err)}`),
        { statusCode: 500 },
      );
    }
  }

  const targetDir = dirname(realPath);
  const currentMode = exists ? statSync(realPath).mode & 0o777 : 0o644;
  const mode = executable === undefined ? currentMode : (currentMode & ~0o111) | executable;
  let tempPath: string | null = null;

  try {
    mkdirSync(targetDir, { recursive: true });
    assertSamePhysicalTarget(path, realPath);
    tempPath = join(targetDir, `.${basename(realPath)}.aidit-${randomBytes(6).toString('hex')}`);
    writeFileSync(tempPath, data, { mode, flag: 'wx' });
    if (exists || executable !== undefined) {
      try {
        chmodSync(tempPath, mode);
      } catch {
        /* best effort */
      }
    }
    renameSync(tempPath, realPath);
  } catch (err) {
    if (tempPath) {
      try {
        unlinkSync(tempPath);
      } catch {
        /* ignore */
      }
    }
    if (typeof err === 'object' && err !== null && 'statusCode' in err) throw err;
    if (isMissingPathError(err)) {
      throw Object.assign(new Error('File disappeared while writing'), { statusCode: 409 });
    }
    throw Object.assign(
      new Error(`Failed to write file: ${err instanceof Error ? err.message : String(err)}`),
      { statusCode: 500 },
    );
  }

  try {
    pruneSkillBackups(realPath);
  } catch {
    /* non-fatal */
  }

  return backupPath;
}

/** Checks for conflicts, then backs up and atomically writes a text skill file. */
export function safeWriteSkillFile(
  absolutePath: string,
  content: string,
  options: SafeSkillWriteOptions = {},
): SafeSkillWriteResult {
  const realPath = options.realPath ?? canonicalizePath(absolutePath);
  assertSamePhysicalTarget(absolutePath, realPath);
  assertNoSkillConflict({ ...readSkillSnapshot(realPath), path: absolutePath }, options);

  const backupPath = writeSkillBytes(absolutePath, realPath, Buffer.from(content, 'utf-8'));

  return {
    path: absolutePath,
    realPath,
    content,
    lastModified: statSync(realPath).mtime.toISOString(),
    contentHash: hashContent(content),
    backupPath,
  };
}

/** Deletes a file that is still the version the user saw. Returns the backup kept of it. */
export function deleteTextFile(path: string, realPath: string, expectedHash: string): string {
  assertSamePhysicalTarget(path, realPath);
  assertNoSkillConflict(readSkillSnapshot(realPath), { expectedContentHash: expectedHash });
  const backupPath = createBackupForFile(realPath, readFileSync(realPath));
  unlinkSync(realPath);
  pruneSkillBackups(realPath);
  return backupPath;
}
