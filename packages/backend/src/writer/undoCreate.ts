import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { canonicalizePath } from '../canonicalPath.js';
import { hasSymlinkComponent } from './skillsWriter.js';

/**
 * Undo for files aidit created. A replaced file has a backup, a new one has nothing to
 * go back to, so its undo is to delete it. Kept in memory until aidit stops.
 */
interface CreatedFile {
  realPath: string;
  hash: string;
}

interface Creation {
  files: CreatedFile[];
  /** Folders that did not exist before, deepest first. */
  folders: string[];
}

const MAX_CREATIONS = 100;
const creations = new Map<string, Creation>();

export class UndoError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'UndoError';
  }
}

const hashFile = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Call before writing: the folders a write to `realPaths` will have to create. */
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

/** Call after writing. Returns the id that undoes it. */
export function recordCreation(realPaths: string[], folders: string[]): string {
  const id = randomUUID();
  creations.set(id, {
    files: realPaths.map((realPath) => ({ realPath, hash: hashFile(realPath) })),
    folders,
  });
  const oldest = creations.keys().next().value;
  if (creations.size > MAX_CREATIONS && oldest !== undefined) creations.delete(oldest);
  return id;
}

/** Deletes what was created, but only if every file is still exactly as it was written. */
export function undoCreation(id: string): string[] {
  const creation = creations.get(id);
  if (!creation) {
    throw new UndoError(404, 'This can no longer be undone. Undo is available until aidit stops.');
  }
  for (const { realPath, hash } of creation.files) {
    const moved = canonicalizePath(realPath) !== realPath || hasSymlinkComponent(realPath);
    if (moved || !existsSync(realPath) || hashFile(realPath) !== hash) {
      throw new UndoError(
        409,
        `${realPath} changed since it was created, so nothing was deleted. Delete it yourself if you no longer need it.`,
      );
    }
  }
  for (const { realPath } of creation.files) unlinkSync(realPath);
  for (const folder of creation.folders) {
    try {
      if (readdirSync(folder).length === 0) rmdirSync(folder);
    } catch {
      /* someone else uses or removed it */
    }
  }
  creations.delete(id);
  return creation.files.map((file) => file.realPath);
}
