import { accessSync, constants, lstatSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, relative, sep } from 'node:path';
import type {
  InstructionFile,
  InstructionLocation,
  InstructionScanLimit,
  InstructionStatus,
  InstructionsResponse,
} from '../../../shared/instructions.js';
import { canonicalizePath } from '../canonicalPath.js';
import { getWorkspaceDir } from '../workspace.js';
import type { TextTarget } from '../routes/textFiles.js';
import { isInside } from '../writer/skillAccess.js';
import { hasSymlinkComponent } from '../writer/skillsWriter.js';
import {
  PROJECT_FILE_NAMES,
  globalLocations,
  projectLocation,
  type LocationBase,
} from './locations.js';

export const MAX_DEPTH = 8;
const MAX_DIRECTORIES = 5000;
const MAX_FILES = 500;
/** Only text files are ever opened through a link, so a link can't expose e.g. a `.env`. */
const TEXT_EXTENSIONS = new Set(['.md', '.mdc', '.markdown', '.txt']);

const SKIPPED_FOLDERS = new Set([
  'node_modules',
  'bower_components',
  'vendor',
  'dist',
  'build',
  'out',
  'target',
  'coverage',
  'venv',
  '__pycache__',
  'Pods',
  'DerivedData',
]);

/** Dependency, build and hidden folders (which covers `.git`) are never entered. */
export function isSkippedFolder(name: string): boolean {
  return name.startsWith('.') || SKIPPED_FOLDERS.has(name);
}

/** The home folder, or anything above it, is not a project: only its top level is read. */
export function isHomeOrAbove(workspaceDir: string): boolean {
  return isInside(canonicalizePath(homedir()), workspaceDir);
}

export function instructionsWorkspace(): string {
  return canonicalizePath(getWorkspaceDir());
}

function errorCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code: unknown }).code)
    : undefined;
}

interface InspectedLocation {
  location: InstructionLocation;
  status: InstructionStatus;
  realPath: string | null;
  sizeBytes: number;
  lastModified: string | null;
  requiresGlobalConfirm: boolean;
}

interface AuthorizedPath {
  realPath: string;
  throughLink: boolean;
  requiresGlobalConfirm: boolean;
}

/**
 * The real file behind a location, whether or not it exists yet, or null when a link
 * leads outside. Allowed are text files in the workspace and the known global files.
 */
function authorize(base: LocationBase, workspaceDir: string): AuthorizedPath | null {
  const home = canonicalizePath(homedir());
  const inHome = (path: string) => join(home, relative(homedir(), path));
  const realPath = canonicalizePath(base.absolutePath);
  // A leftover link could not be resolved, e.g. because it loops.
  if (hasSymlinkComponent(realPath)) return null;

  const throughLink =
    realPath !== (base.scope === 'project' ? base.absolutePath : inHome(base.absolutePath));
  const isGlobalFile = globalLocations().some((known) => inHome(known.absolutePath) === realPath);
  if (throughLink && !isGlobalFile) {
    if (!isInside(realPath, workspaceDir)) return null;
    const parts = relative(workspaceDir, realPath).split(sep);
    if (parts.includes('.git') || parts.includes('node_modules')) return null;
    if (!TEXT_EXTENSIONS.has(extname(realPath).toLowerCase())) return null;
  }
  return {
    realPath,
    throughLink,
    requiresGlobalConfirm: base.scope === 'global' || isGlobalFile,
  };
}

/** Looks at one location. Null when nothing is there. */
function inspect(base: LocationBase, workspaceDir: string): InspectedLocation | null {
  const unavailable = (status: InstructionStatus, isLink: boolean): InspectedLocation => ({
    location: { ...base, isLink },
    status,
    realPath: null,
    sizeBytes: 0,
    lastModified: null,
    requiresGlobalConfirm: base.scope === 'global',
  });

  let isLink = false;
  try {
    isLink = lstatSync(base.absolutePath).isSymbolicLink();
    if (isLink) statSync(base.absolutePath);
  } catch (err) {
    const code = errorCode(err) ?? '';
    if (isLink && ['ENOENT', 'ENOTDIR', 'ELOOP'].includes(code)) {
      return unavailable('broken_link', true);
    }
    return ['ENOENT', 'ENOTDIR'].includes(code) ? null : unavailable('unreadable', isLink);
  }

  const target = authorize(base, workspaceDir);
  if (!target) return unavailable('outside', true);
  try {
    const stat = statSync(target.realPath);
    if (!stat.isFile()) return isLink ? unavailable('outside', true) : null;
    accessSync(target.realPath, constants.R_OK);
    return {
      location: { ...base, isLink: target.throughLink },
      status: 'ok',
      realPath: target.realPath,
      sizeBytes: stat.size,
      lastModified: stat.mtime.toISOString(),
      requiresGlobalConfirm: target.requiresGlobalConfirm,
    };
  } catch {
    return unavailable('unreadable', target.throughLink);
  }
}

interface ProjectSearch {
  paths: string[];
  limits: Set<InstructionScanLimit>;
  unreadableFolders: string[];
}

/** Breadth first, so that a limit cuts off the deepest folders. Linked folders are not entered. */
function searchProject(workspaceDir: string): ProjectSearch {
  const found: ProjectSearch = { paths: [], limits: new Set(), unreadableFolders: [] };
  const topLevelOnly = isHomeOrAbove(workspaceDir);
  if (topLevelOnly) found.limits.add('home_folder');

  const queue: { folder: string; depth: number }[] = [{ folder: '', depth: 0 }];
  for (let visited = 0; visited < queue.length; visited++) {
    if (visited >= MAX_DIRECTORIES) {
      found.limits.add('directories');
      break;
    }
    const { folder, depth } = queue[visited];
    let entries;
    try {
      entries = readdirSync(join(workspaceDir, folder), { withFileTypes: true });
    } catch {
      found.unreadableFolders.push(folder);
      continue;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (PROJECT_FILE_NAMES.includes(entry.name) && !entry.isDirectory()) {
        found.paths.push(path);
      } else if (entry.isDirectory() && !isSkippedFolder(entry.name) && !topLevelOnly) {
        if (depth < MAX_DEPTH) queue.push({ folder: path, depth: depth + 1 });
        else found.limits.add('depth');
      }
    }
    if (folder === '') found.paths.push('.claude/CLAUDE.md');
    if (found.paths.length > MAX_FILES) {
      found.paths.length = MAX_FILES;
      found.limits.add('files');
      break;
    }
  }
  return found;
}

const FILE_ORDER = new Map(PROJECT_FILE_NAMES.map((name, index) => [name, index]));

function compareLocations(a: InstructionLocation, b: InstructionLocation): number {
  if (a.scope !== b.scope) return a.scope === 'project' ? -1 : 1;
  return (
    (a.folder ?? '').localeCompare(b.folder ?? '') ||
    (FILE_ORDER.get(a.fileName) ?? 0) - (FILE_ORDER.get(b.fileName) ?? 0)
  );
}

/** Lists instruction files without their content. */
export function listInstructions(): InstructionsResponse {
  const workspaceDir = instructionsWorkspace();
  const search = searchProject(workspaceDir);
  const bases = [
    ...search.paths.map((path) => projectLocation(workspaceDir, path)),
    ...globalLocations(),
  ];

  const files = new Map<string, InstructionFile>();
  const present = new Set<string>();
  for (const base of bases) {
    const item = inspect(base, workspaceDir);
    if (!item) continue;
    present.add(base.id);
    const key = item.realPath ?? base.id;
    const known = files.get(key);
    if (known) {
      known.locations.push(item.location);
      known.requiresGlobalConfirm ||= item.requiresGlobalConfirm;
    } else {
      const { location, ...rest } = item;
      files.set(key, { id: base.id, ...rest, locations: [location] });
    }
  }

  // Suggest the two main names next to every file that exists, and at the root.
  const folders = new Set(['']);
  for (const path of search.paths) {
    const location = projectLocation(workspaceDir, path);
    if (present.has(location.id) && location.folder !== '.claude') {
      folders.add(location.folder ?? '');
    }
  }
  const suggested = [
    ...[...folders].flatMap((folder) =>
      ['AGENTS.md', 'CLAUDE.md'].map((name) =>
        projectLocation(workspaceDir, folder ? `${folder}/${name}` : name),
      ),
    ),
    ...globalLocations().filter((location) => location.fileName !== 'AGENTS.override.md'),
  ];

  const list = [...files.values()];
  for (const file of list) {
    // The place that holds the real file comes first and gives the record its id.
    file.locations.sort((a, b) => Number(a.isLink) - Number(b.isLink) || compareLocations(a, b));
    file.id = file.locations[0].id;
  }

  return {
    workspaceDir,
    files: list.sort((a, b) => compareLocations(a.locations[0], b.locations[0])),
    available: suggested
      .filter((base) => !present.has(base.id))
      .map((base) => ({ ...base, isLink: false }))
      .sort(compareLocations),
    limits: [...search.limits],
    unreadableFolders: search.unreadableFolders,
  };
}

/** The location behind an id. Ids are the only way a client can name a file. */
function locationFromId(id: string, workspaceDir: string): LocationBase | null {
  const global = globalLocations().find((location) => location.id === id);
  if (global) return global;
  if (!id.startsWith('project:')) return null;

  const path = id.slice('project:'.length);
  if (path === '.claude/CLAUDE.md') return projectLocation(workspaceDir, path);
  if (/[\\\0]/.test(path)) return null;
  const folders = path.split('/');
  const name = folders.pop() ?? '';
  if (!PROJECT_FILE_NAMES.includes(name) || folders.length > MAX_DEPTH) return null;
  if (folders.length > 0 && isHomeOrAbove(workspaceDir)) return null;
  // Empty and dot segments are refused along with the folders the search skips.
  if (folders.some((folder) => folder === '' || isSkippedFolder(folder))) return null;
  return projectLocation(workspaceDir, path);
}

/** Checks a location again right before it is read or written. */
export function resolveInstruction(id: string): TextTarget | null {
  const workspaceDir = instructionsWorkspace();
  const base = locationFromId(id, workspaceDir);
  if (!base) return null;
  const target = authorize(base, workspaceDir);
  if (!target) return null;
  // A file that is only created where its project folder already exists.
  if (base.scope === 'project' && base.folder && base.folder !== '.claude') {
    try {
      if (!statSync(dirname(base.absolutePath)).isDirectory()) return null;
    } catch {
      return null;
    }
  }
  return {
    path: base.absolutePath,
    realPath: target.realPath,
    requiresGlobalConfirm: target.requiresGlobalConfirm,
  };
}
