import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { canonicalizePath } from '../canonicalPath.js';
import type { FileExistence } from '../db/operations.js';

export interface FileState {
  state: FileExistence;
  content: Buffer | null;
  hash: string | null;
  size: number | null;
  mode: number | null;
}

export const MISSING: FileState = {
  state: 'missing',
  content: null,
  hash: null,
  size: null,
  mode: null,
};

export const hashBytes = (content: Buffer) => createHash('sha256').update(content).digest('hex');

export function errorCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code: unknown }).code)
    : undefined;
}

export function stateOf(content: Buffer, mode: number | null): FileState {
  return {
    state: content.length === 0 ? 'empty' : 'non-empty',
    content,
    hash: hashBytes(content),
    size: content.length,
    mode,
  };
}

/** What is at `realPath` now. A file that cannot be read throws; it is not `missing`. */
export function readFileState(realPath: string): FileState {
  let mode: number;
  try {
    const stat = statSync(realPath);
    if (!stat.isFile()) {
      throw Object.assign(new Error('Path is not a regular file'), { statusCode: 400 });
    }
    mode = stat.mode & 0o777;
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return MISSING;
    throw err;
  }
  return stateOf(readFileSync(realPath), mode);
}

/** Windows has no execute or group bits to compare. */
const sameMode = (a: number | null, b: number | null) =>
  process.platform === 'win32' || a === null || b === null || a === b;

export function sameState(
  a: Pick<FileState, 'state' | 'hash' | 'mode'>,
  b: Pick<FileState, 'state' | 'hash' | 'mode'>,
): boolean {
  return a.state === b.state && a.hash === b.hash && sameMode(a.mode, b.mode);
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

/** Whether `path` still leads to the file that was authorised. */
export function isSamePhysicalTarget(path: string, realPath: string): boolean {
  return canonicalizePath(path) === realPath && !hasSymlinkComponent(realPath);
}

/** The folders a write to `realPaths` will have to create, deepest first. */
export function missingFolders(realPaths: string[]): string[] {
  const missing = new Set<string>();
  for (const path of realPaths) {
    let folder = dirname(path);
    while (!existsSync(folder) && folder !== dirname(folder)) {
      missing.add(folder);
      folder = dirname(folder);
    }
  }
  return [...missing].sort((a, b) => b.length - a.length);
}

/** Replaces `realPath` through a temp file beside it, so readers never see half a file. */
export function replaceFile(realPath: string, content: Buffer, mode: number): void {
  const folder = dirname(realPath);
  mkdirSync(folder, { recursive: true });
  const tempPath = join(folder, `.${basename(realPath)}.aidit-${randomBytes(6).toString('hex')}`);
  try {
    writeFileSync(tempPath, content, { mode, flag: 'wx', flush: true });
    try {
      chmodSync(tempPath, mode);
    } catch {
      /* best effort on filesystems without chmod */
    }
    renameSync(tempPath, realPath);
  } catch (err) {
    try {
      unlinkSync(tempPath);
    } catch {
      /* never created, or already renamed */
    }
    throw err;
  }
}
