import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { getSetting } from '../db/settings.js';
import { getEntryById } from '../db/pathRegistry.js';
import { canonicalizePath } from '../canonicalPath.js';
import { ensurePrivateDir, setPrivateFileMode } from '../privateFs.js';
import { SafeWriteError } from './errors.js';

import { BACKUP_BASE } from '../dataDir.js';

export { BACKUP_BASE };

const ENTRY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const BACKUP_FILENAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.bak$/;

export interface BackupEntry {
  filename: string;
  absolutePath: string;
  sizeBytes: number;
  createdAt: string;
}

function entryBackupDir(pathEntryId: string): string {
  if (!ENTRY_ID.test(pathEntryId) || pathEntryId.includes('..')) {
    throw new SafeWriteError('Invalid path entry id for backups', 400);
  }
  return join(BACKUP_BASE, pathEntryId);
}

function targetBackupDir(pathEntryId: string, absolutePath: string): string {
  const canonical = canonicalizePath(absolutePath);
  const key = createHash('sha256').update(canonical).digest('hex');
  return join(entryBackupDir(pathEntryId), key);
}

function isValidBackupFilename(filename: string): boolean {
  return BACKUP_FILENAME.test(filename) && !filename.includes('..');
}

function hasStableEntryPath(rawPath: string): boolean {
  return (
    rawPath.startsWith('/') ||
    rawPath.startsWith('~') ||
    rawPath.startsWith('$') ||
    rawPath.startsWith('{WIN_HOME}') ||
    /^[A-Za-z]:[\\/]/.test(rawPath) ||
    rawPath.startsWith('\\\\')
  );
}

/**
 * Legacy backups live directly under `backups/<entryId>/` and predate target
 * scoping. They can only safely be attributed to entries whose path does not
 * depend on the working directory; relative project entries are ambiguous.
 */
function legacyAllowed(pathEntryId: string): boolean {
  const row = getEntryById(pathEntryId);
  if (!row) return true;
  if (row.scope !== 'project') return true;
  return hasStableEntryPath(row.path);
}

function listBackupDir(dir: string): BackupEntry[] {
  if (!existsSync(dir)) return [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const entries: BackupEntry[] = [];
  for (const filename of names) {
    if (!isValidBackupFilename(filename)) continue;
    const absolutePath = join(dir, filename);
    try {
      const stat = lstatSync(absolutePath);
      if (!stat.isFile()) continue;
      entries.push({
        filename,
        absolutePath,
        sizeBytes: stat.size,
        createdAt: stat.birthtime.toISOString(),
      });
    } catch {
      /* skip files removed while listing */
    }
  }
  return entries;
}

function listScopedTargetDirs(pathEntryId: string): string[] {
  const root = entryBackupDir(pathEntryId);
  if (!existsSync(root)) return [];
  try {
    return readdirSync(root)
      .filter((name) => /^[0-9a-f]{64}$/.test(name))
      .map((name) => join(root, name));
  } catch {
    return [];
  }
}

function mergeBackups(groups: BackupEntry[][]): BackupEntry[] {
  const byFilename = new Map<string, BackupEntry>();
  for (const group of groups) {
    for (const entry of group) {
      if (!byFilename.has(entry.filename)) byFilename.set(entry.filename, entry);
    }
  }
  return [...byFilename.values()].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.filename.localeCompare(a.filename),
  );
}

export function ensureBackupBaseDir(): void {
  ensurePrivateDir(BACKUP_BASE);
}

function nextBackupPath(dir: string): string {
  const start = Date.now();
  for (let offset = 0; offset < 1000; offset++) {
    const timestamp = new Date(start + offset).toISOString().replace(/[:.]/g, '-');
    const candidate = join(dir, `${timestamp}.bak`);
    if (!existsSync(candidate)) return candidate;
  }
  throw new Error('Failed to create unique backup filename');
}

/**
 * Creates a backup. When `absolutePath` is supplied the backup is scoped to the
 * canonical target file so project-relative entries never mix projects. Omitting it
 * keeps the legacy flat layout for backwards compatibility.
 */
export function createBackup(pathEntryId: string, content: string, absolutePath?: string): string {
  ensureBackupBaseDir();
  const dir = absolutePath
    ? targetBackupDir(pathEntryId, absolutePath)
    : entryBackupDir(pathEntryId);
  ensurePrivateDir(entryBackupDir(pathEntryId));
  ensurePrivateDir(dir);

  let filePath = nextBackupPath(dir);
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      writeFileSync(filePath, content, { encoding: 'utf-8', mode: 0o600, flag: 'wx' });
      setPrivateFileMode(filePath);
      return filePath;
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? (err as { code?: string }).code
          : undefined;
      if (code !== 'EEXIST') throw err;
      filePath = nextBackupPath(dir);
    }
  }
  throw new Error('Failed to create unique backup file');
}

export function listBackups(pathEntryId: string, absolutePath?: string): BackupEntry[] {
  if (absolutePath) {
    const groups = [listBackupDir(targetBackupDir(pathEntryId, absolutePath))];
    if (legacyAllowed(pathEntryId)) groups.push(listBackupDir(entryBackupDir(pathEntryId)));
    return mergeBackups(groups);
  }

  const groups = [listBackupDir(entryBackupDir(pathEntryId))];
  for (const dir of listScopedTargetDirs(pathEntryId)) {
    groups.push(listBackupDir(dir));
  }
  return mergeBackups(groups);
}

export function normalizeRetention(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
  }
  return 10;
}

function pruneList(backups: BackupEntry[], retention: number): void {
  if (backups.length <= retention) return;
  for (const backup of backups.slice(retention)) {
    try {
      unlinkSync(backup.absolutePath);
    } catch {
      /* ignore files already removed */
    }
  }
}

export function pruneBackups(
  pathEntryId: string,
  maxCount?: number | string,
  absolutePath?: string,
): void {
  let limit = maxCount;
  let target = absolutePath;
  if (typeof limit === 'string') {
    target = limit;
    limit = undefined;
  }

  const retention = normalizeRetention(limit ?? getSetting<number>('backup_retention') ?? 10);
  if (target) {
    pruneList(listBackups(pathEntryId, target), retention);
    return;
  }

  // No target supplied: prune legacy root and each scoped target independently.
  pruneList(listBackupDir(entryBackupDir(pathEntryId)), retention);
  for (const dir of listScopedTargetDirs(pathEntryId)) {
    pruneList(listBackupDir(dir), retention);
  }
}

function findBackupInScopedDirs(pathEntryId: string, filename: string): string | undefined {
  for (const dir of listScopedTargetDirs(pathEntryId)) {
    const candidate = join(dir, filename);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

export function readBackupContent(
  pathEntryId: string,
  filename: string,
  absolutePath?: string,
): string {
  if (!isValidBackupFilename(filename)) {
    throw new SafeWriteError('Invalid backup filename', 400);
  }

  if (absolutePath) {
    const scoped = join(targetBackupDir(pathEntryId, absolutePath), filename);
    if (existsSync(scoped)) return readFileSync(scoped, 'utf-8');
    if (legacyAllowed(pathEntryId)) {
      const legacy = join(entryBackupDir(pathEntryId), filename);
      if (existsSync(legacy)) return readFileSync(legacy, 'utf-8');
    }
    throw new SafeWriteError(`Backup file not found for this target: ${filename}`, 404);
  }

  const legacy = join(entryBackupDir(pathEntryId), filename);
  if (existsSync(legacy)) return readFileSync(legacy, 'utf-8');

  const scoped = findBackupInScopedDirs(pathEntryId, filename);
  if (scoped) return readFileSync(scoped, 'utf-8');

  throw new SafeWriteError(`Backup file not found: ${filename}`, 404);
}
