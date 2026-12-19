import { chmodSync, existsSync, mkdirSync } from 'node:fs';

/**
 * Creates a directory if needed and tightens it to owner-only (0700).
 * Existing directories are left untouched, since callers may point AIDIT_DATA_DIR
 * at a shared location whose permissions belong to the user.
 */
export function ensurePrivateDir(dir: string): void {
  if (existsSync(dir)) return;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* best effort on filesystems without chmod */
  }
}

/** Tightens an existing file to owner-only (0600), ignoring unsupported filesystems. */
export function setPrivateFileMode(file: string): void {
  try {
    chmodSync(file, 0o600);
  } catch {
    /* best effort */
  }
}
