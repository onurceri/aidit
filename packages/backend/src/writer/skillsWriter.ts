import {
  chmodSync,
  existsSync,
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

function createBackupForFile(absolutePath: string, content: string): string {
  ensurePrivateDir(SKILLS_BACKUP_BASE);
  const dir = fileBackupDir(absolutePath);
  ensurePrivateDir(dir);

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `${timestamp}-${randomBytes(4).toString('hex')}.bak`;
  const backupPath = join(dir, filename);
  writeFileSync(backupPath, content, { encoding: 'utf-8', mode: 0o600 });
  setPrivateFileMode(backupPath);
  return backupPath;
}

export function listSkillBackups(absolutePath: string): SkillBackupEntry[] {
  return listBackupsInDir(fileBackupDir(absolutePath));
}

export function pruneSkillBackups(absolutePath: string, maxCount?: number): void {
  pruneBackupsInDir(fileBackupDir(absolutePath), maxCount);
}

export function readSkillBackupContent(absolutePath: string, filename: string): string {
  if (!BACKUP_FILENAME.test(filename) || filename.includes('..')) {
    throw Object.assign(new Error('Invalid backup filename'), { statusCode: 400 });
  }
  const dir = fileBackupDir(absolutePath);
  const backupPath = join(dir, filename);
  if (!existsSync(backupPath)) {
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
}

export interface SafeSkillWriteResult {
  path: string;
  content: string;
  lastModified: string;
  contentHash: string;
  backupPath: string | null;
}

/** Backs up the current file (if any), then writes atomically via a sibling temp file. */
export function safeWriteSkillFile(
  absolutePath: string,
  content: string,
  options: SafeSkillWriteOptions = {},
): SafeSkillWriteResult {
  const before = readSkillSnapshot(absolutePath);
  const checkConflict = options.checkConflict !== false;

  if (checkConflict) {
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

  let backupPath: string | null = null;
  if (before.exists) {
    try {
      backupPath = createBackupForFile(absolutePath, before.content);
    } catch (err) {
      throw Object.assign(
        new Error(`Failed to create backup: ${err instanceof Error ? err.message : String(err)}`),
        { statusCode: 500 },
      );
    }
  }

  const targetDir = dirname(absolutePath);
  mkdirSync(targetDir, { recursive: true });
  const tempPath = join(
    targetDir,
    `.${basename(absolutePath)}.aidit-${randomBytes(6).toString('hex')}`,
  );
  const mode = before.exists ? statSync(absolutePath).mode & 0o777 : 0o644;

  try {
    writeFileSync(tempPath, content, { encoding: 'utf-8', mode });
    if (before.exists) {
      try {
        chmodSync(tempPath, mode);
      } catch {
        /* best effort */
      }
    }
    renameSync(tempPath, absolutePath);
  } catch (err) {
    try {
      unlinkSync(tempPath);
    } catch {
      /* ignore */
    }
    if (isMissingPathError(err)) {
      throw Object.assign(new Error('File disappeared while writing'), { statusCode: 409 });
    }
    throw Object.assign(
      new Error(`Failed to write file: ${err instanceof Error ? err.message : String(err)}`),
      { statusCode: 500 },
    );
  }

  try {
    pruneSkillBackups(absolutePath);
  } catch {
    /* non-fatal */
  }

  const stat = statSync(absolutePath);
  return {
    path: absolutePath,
    content,
    lastModified: stat.mtime.toISOString(),
    contentHash: hashContent(content),
    backupPath,
  };
}
