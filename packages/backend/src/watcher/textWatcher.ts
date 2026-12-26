import chokidar from 'chokidar';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import {
  MAX_DEPTH,
  instructionsWorkspace,
  isHomeOrAbove,
  isSkippedFolder,
} from '../instructions/discover.js';
import { PROJECT_FILE_NAMES, globalLocations } from '../instructions/locations.js';
import { canonicalizePath } from '../canonicalPath.js';
import { COMMAND_EXTENSIONS, commandRoots } from '../prompts/commands.js';
import { libraryRoots } from '../prompts/library.js';
import { isInside } from '../writer/skillAccess.js';
import { broadcast } from './wsServer.js';

/** Watches text files outside the path registry: instructions, prompts and commands. */
let watcher: chokidar.FSWatcher | null = null;
/** Real files behind links. Their names and folders would otherwise be ignored. */
const linkTargets = new Set<string>();

/** Folders where every file with one extension counts, inside the project or not. */
let textFolders: { path: string; extension: string }[] = [];

function promptFolders(): { path: string; extension: string }[] {
  return [
    ...Object.values(libraryRoots()).map((path) => ({ path, extension: '.md' })),
    ...commandRoots().map(({ tool, realRoot }) => ({
      path: realRoot,
      extension: COMMAND_EXTENSIONS[tool],
    })),
  ];
}

function isIgnored(workspaceDir: string, path: string, isFile: boolean | undefined): boolean {
  if (linkTargets.has(path)) return false;
  const folder = textFolders.find((item) => isInside(path, item.path));
  if (folder) {
    const inner = relative(folder.path, path).split(sep);
    if (inner.some((name) => name.startsWith('.'))) return true;
    return isFile === true && extname(path) !== folder.extension;
  }
  // The way down to a folder that may not exist yet.
  if (!isFile && textFolders.some((item) => isInside(item.path, path))) return false;
  const rel = relative(workspaceDir, path);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`)) return rel !== '';
  const parts = rel.split(sep);
  if (parts[0] === '.claude' && (parts.length === 1 || rel === join('.claude', 'CLAUDE.md'))) {
    return false;
  }
  const folders = isFile ? parts.slice(0, -1) : parts;
  if (folders.some(isSkippedFolder)) return true;
  return isFile === true && !PROJECT_FILE_NAMES.includes(basename(path));
}

/**
 * Without macOS's FSEvents, chokidar misses a folder whose parent is created later too. The
 * nearest folder that exists is watched instead, and `isIgnored` leaves only the way down.
 */
function watchablePath(path: string): string {
  if (process.platform === 'darwin') return path;
  let current = path;
  while (!existsSync(current) && dirname(current) !== current) current = dirname(current);
  return current;
}

export function startTextWatcher(): chokidar.FSWatcher {
  void stopTextWatcher();
  const workspaceDir = instructionsWorkspace();
  const home = canonicalizePath(homedir());
  const globalFiles = globalLocations().map((location) =>
    join(home, relative(homedir(), location.absolutePath)),
  );

  textFolders = promptFolders();

  watcher = chokidar.watch(
    [workspaceDir, ...globalFiles, ...textFolders.map((f) => watchablePath(f.path))],
    {
      persistent: true,
      ignoreInitial: true,
      followSymlinks: false,
      depth: isHomeOrAbove(workspaceDir) ? 0 : MAX_DEPTH,
      ignored: (path: string, stats?: { isFile(): boolean }) =>
        !globalFiles.includes(path) && isIgnored(workspaceDir, path, stats?.isFile()),
      awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
    },
  );

  watcher.on('all', (event, absolutePath) => {
    if (event === 'addDir' || event === 'unlinkDir') return;
    // chokidar does not always pass stats to `ignored`, so other files can get this far.
    if (!globalFiles.includes(absolutePath) && isIgnored(workspaceDir, absolutePath, true)) return;
    broadcast({ event: 'text:changed', absolutePath, timestamp: new Date().toISOString() });
  });
  watcher.on('error', (error: Error) => {
    console.error('[textWatcher] error:', error.message);
  });
  return watcher;
}

/** Adds real files that listed locations link to, so changes to them are noticed too. */
export function watchLinkTargets(realPaths: string[]): void {
  if (!watcher) return;
  for (const path of realPaths) {
    if (linkTargets.has(path)) continue;
    linkTargets.add(path);
    watcher.add(path);
  }
}

export async function stopTextWatcher(): Promise<void> {
  const current = watcher;
  watcher = null;
  linkTargets.clear();
  await current?.close();
}
