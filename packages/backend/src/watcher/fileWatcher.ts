import chokidar from 'chokidar';
import { statSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { getEnabledPaths, type ResolvedPathEntry } from '../registry/pathRegistry.js';
import { broadcast } from './wsServer.js';
import { scan } from '../scanner/index.js';
import { isGlobPattern } from '../scanner/pathResolver.js';
import {
  CLAUDE_LOCAL_PROJECT_ENTRY_ID,
  CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID,
  claudeLocalVirtualId,
  continueFileVirtualId,
} from '../scanner/virtualConfigs.js';
import { startTextWatcher, stopTextWatcher } from './textWatcher.js';
import { getWorkspaceDir } from '../workspace.js';

type DirEntry = { prefix: string; pathEntryId: string };
type GlobEntry = { regex: RegExp; pathEntryId: string; virtual: boolean };
type ConfigEventName = 'config:changed' | 'config:added' | 'config:removed';

const READY_TIMEOUT_MS = 3000;

let watcher: chokidar.FSWatcher | null = null;
let watcherInitialized = false;
let reinitChain: Promise<void> = Promise.resolve();
const pathLookup = new Map<string, string[]>();
let dirLookup: DirEntry[] = [];
let globLookup: GlobEntry[] = [];

function normalizePathKey(p: string): string {
  return p.replace(/\\/g, '/');
}

function addPathLookup(path: string, pathEntryId: string): void {
  const key = normalizePathKey(path);
  const ids = pathLookup.get(key);
  if (!ids) {
    pathLookup.set(key, [pathEntryId]);
  } else if (!ids.includes(pathEntryId)) {
    ids.push(pathEntryId);
  }
}

function escapeRegExpChar(ch: string): string {
  return /[\\^$.*+?()[\]{}|]/.test(ch) ? `\\${ch}` : ch;
}

function globToRegExp(pattern: string): RegExp {
  const normalized = normalizePathKey(pattern);
  let source = '^';
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        while (normalized[i + 1] === '*') i++;
        if (normalized[i + 1] === '/') {
          i++;
          source += '(?:.*/)?';
        } else {
          source += '.*';
        }
      } else {
        source += '[^/]*';
      }
    } else if (ch === '?') {
      source += '[^/]';
    } else if (ch === '{') {
      const end = normalized.indexOf('}', i + 1);
      if (end === -1) {
        source += '\\{';
      } else {
        const options = normalized
          .slice(i + 1, end)
          .split(',')
          .map((part) => part.split('').map(escapeRegExpChar).join(''));
        source += `(?:${options.join('|')})`;
        i = end;
      }
    } else if (ch === '[') {
      const end = normalized.indexOf(']', i + 1);
      if (end === -1) {
        source += '\\[';
      } else {
        source += '[' + normalized.slice(i + 1, end).replace(/\\/g, '\\\\') + ']';
        i = end;
      }
    } else {
      source += escapeRegExpChar(ch);
    }
  }
  source += '$';
  return new RegExp(source);
}

function compileGlob(pattern: string): RegExp | null {
  try {
    return globToRegExp(pattern);
  } catch {
    return null;
  }
}

function buildLookups(entries: ResolvedPathEntry[]): void {
  pathLookup.clear();
  dirLookup = [];
  globLookup = [];
  const workspaceDir = resolve(getWorkspaceDir());

  for (const entry of entries) {
    const { id, resolvedPath, type } = entry;

    if (type === 'skills-dir') {
      const normalizedPrefix = normalizePathKey(resolvedPath);
      dirLookup.push({ prefix: normalizedPrefix, pathEntryId: id });
      addPathLookup(normalizedPrefix, id);
    } else if (isGlobPattern(entry.path)) {
      const regex = compileGlob(resolvedPath);
      if (!regex) continue;
      globLookup.push({
        regex,
        pathEntryId: id,
        virtual: id === CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID,
      });
    } else {
      addPathLookup(resolvedPath, id);
      if (id === CLAUDE_LOCAL_PROJECT_ENTRY_ID) {
        addPathLookup(resolvedPath, claudeLocalVirtualId(id, workspaceDir));
      }
    }
  }
}

function findPathEntryIds(eventPath: string): string[] {
  const normalizedEventPath = normalizePathKey(eventPath);
  const ids = new Set<string>();

  for (const id of pathLookup.get(normalizedEventPath) ?? []) {
    ids.add(id);
  }

  for (const dir of dirLookup) {
    if (normalizedEventPath.startsWith(dir.prefix + '/')) {
      ids.add(dir.pathEntryId);
    }
  }

  for (const glob of globLookup) {
    if (!glob.regex.test(normalizedEventPath)) continue;
    if (glob.virtual && glob.pathEntryId === CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID) {
      ids.add(continueFileVirtualId(glob.pathEntryId, eventPath));
    } else {
      ids.add(glob.pathEntryId);
    }
  }

  return Array.from(ids);
}

function resolveWatchPaths(entries: ResolvedPathEntry[]): string[] {
  const paths = new Set<string>();

  for (const entry of entries) {
    const { resolvedPath, type } = entry;

    if (isGlobPattern(entry.path)) {
      if (compileGlob(resolvedPath)) paths.add(resolvedPath);
    } else if (type === 'skills-dir') {
      if (existsSync(resolvedPath)) {
        try {
          const s = statSync(resolvedPath);
          if (s.isDirectory()) {
            paths.add(resolvedPath);
          }
        } catch {
          paths.add(resolvedPath);
        }
      } else {
        paths.add(resolvedPath);
      }
    } else {
      paths.add(resolvedPath);
    }
  }

  return Array.from(paths);
}

function broadcastConfigEvent(event: ConfigEventName, absolutePath: string): void {
  for (const pathEntryId of findPathEntryIds(absolutePath)) {
    broadcast({
      event,
      pathEntryId,
      absolutePath,
      timestamp: new Date().toISOString(),
    });
  }
}

function createWatcher(watchPaths: string[]): chokidar.FSWatcher {
  const w = chokidar.watch(watchPaths, {
    persistent: true,
    ignoreInitial: true,
    awaitWriteFinish: {
      stabilityThreshold: 300,
      pollInterval: 100,
    },
  });

  w.on('change', (absolutePath: string) => {
    broadcastConfigEvent('config:changed', absolutePath);
  });

  w.on('add', (absolutePath: string) => {
    broadcastConfigEvent('config:added', absolutePath);
  });

  w.on('unlink', (absolutePath: string) => {
    broadcastConfigEvent('config:removed', absolutePath);
  });

  w.on('error', (error: Error) => {
    console.error('[fileWatcher] error:', error.message);
  });

  return w;
}

export function initializeWatcher(): void {
  watcherInitialized = true;
  const entries = getEnabledPaths();
  buildLookups(entries);

  const watchPaths = resolveWatchPaths(entries);

  if (watcher) {
    watcher.close();
  }

  watcher = createWatcher(watchPaths);
  startTextWatcher();
}

async function performReinitialize(): Promise<void> {
  if (watcher) {
    await watcher.close();
    watcher = null;
  }
  await stopTextWatcher();

  const entries = getEnabledPaths();
  buildLookups(entries);

  // Watch again before telling clients to rescan, so no change falls in between.
  if (watcherInitialized) {
    const watchPaths = resolveWatchPaths(entries);
    watcher = createWatcher(watchPaths);
    const textWatcher = startTextWatcher();
    await Promise.all([
      watchPaths.length > 0 ? whenReady(watcher) : undefined,
      whenReady(textWatcher),
    ]);
  }

  broadcast({
    event: 'registry:updated',
    timestamp: new Date().toISOString(),
  });

  broadcast({
    event: 'scan:full',
    data: scan({ triggeredBy: 'file_change' }),
  });
}

/** Resolves on chokidar's `ready`, or after a timeout so a reinit can never hang. */
function whenReady(w: chokidar.FSWatcher): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, READY_TIMEOUT_MS);
    w.once('ready', () => {
      clearTimeout(timer);
      done();
    });
  });
}

export function reinitializeWatcher(): Promise<void> {
  reinitChain = reinitChain.catch(() => {}).then(performReinitialize);
  return reinitChain;
}

export async function closeWatcher(): Promise<void> {
  watcherInitialized = false;
  await reinitChain.catch(() => {});
  await stopTextWatcher();
  if (watcher) {
    await watcher.close();
    watcher = null;
  }
}
