import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';
import { getSetting } from './db/settings.js';

export const ACTIVE_PROJECT_DIR_KEY = 'active_project_dir';
export const PROJECT_SCAN_DIRS_KEY = 'project_scan_dirs';

/**
 * Expands `~` / `$HOME` and resolves relative paths without importing the scanner
 * path resolver (which depends on this module). Kept side-effect free.
 */
export function normalizeWorkspacePath(rawPath: string): string {
  const home = homedir();
  let expanded = rawPath.trim();

  if (expanded === '~') {
    expanded = home;
  } else if (expanded.startsWith('~/')) {
    expanded = resolve(home, expanded.slice(2));
  }

  expanded = expanded.replaceAll('$HOME', home);

  if (!isAbsolute(expanded)) {
    expanded = resolve(process.cwd(), expanded);
  }

  return resolve(expanded);
}

export function isExistingDirectory(candidate: string): boolean {
  try {
    return existsSync(candidate) && statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The persisted active workspace, or null when none is selected or the saved
 * path no longer exists. Never writes to the DB.
 */
export function getActiveProjectDir(): string | null {
  try {
    const raw = getSetting<unknown>(ACTIVE_PROJECT_DIR_KEY);
    if (typeof raw !== 'string' || raw.trim() === '') return null;
    const resolved = normalizeWorkspacePath(raw);
    return isExistingDirectory(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

/** Workspace used for relative (project-scoped) paths. Defaults to process.cwd(). */
export function getWorkspaceDir(): string {
  return getActiveProjectDir() ?? process.cwd();
}

export function getProjectScanDirs(): string[] {
  try {
    const raw = getSetting<unknown>(PROJECT_SCAN_DIRS_KEY);
    if (!Array.isArray(raw)) return [];
    const dirs: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string' || item.trim() === '') continue;
      const normalized = normalizeWorkspacePath(item);
      if (!dirs.includes(normalized)) dirs.push(normalized);
    }
    return dirs;
  } catch {
    return [];
  }
}
