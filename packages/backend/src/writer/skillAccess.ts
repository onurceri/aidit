import { isAbsolute, relative } from 'node:path';
import { canonicalizePath } from '../canonicalPath.js';
import type { ResolvedPathEntry } from '../registry/pathRegistry.js';
import { hasSymlinkComponent } from './skillsWriter.js';

export interface SkillAccess {
  /** The enabled skills-dir entry that lexically contains the path. */
  entry: ResolvedPathEntry;
  path: string;
  /** Canonical target that was authorised. Read and write this, not `path`. */
  realPath: string;
  requiresGlobalConfirm: boolean;
}

export function isInside(child: string, parent: string): boolean {
  if (child === parent) return true;
  const rel = relative(parent, child);
  return rel !== '' && rel !== '..' && !/^\.\.[\\/]/.test(rel) && !isAbsolute(rel);
}

export function entryBase(entry: ResolvedPathEntry): string {
  return entry.resolvedPath.replace(/\/\*{2,}$/, '');
}

/**
 * Authorisation over the enabled skills directories. A path is allowed when it is
 * lexically inside one of them and its symlink-resolved target is inside any of
 * them, so links between skills directories work and links out of them do not.
 */
export function createSkillAccess(entries: ResolvedPathEntry[]) {
  const dirs = entries
    .filter((entry) => entry.type === 'skills-dir')
    .map((entry) => ({
      entry,
      base: entryBase(entry),
      realBase: canonicalizePath(entryBase(entry)),
    }));

  /** Global if either the path's own entry or the place it really lives is global. */
  function requiresGlobalConfirm(entry: ResolvedPathEntry, path: string): boolean {
    if (entry.scope !== 'project') return true;
    const realPath = canonicalizePath(path);
    return dirs.some((dir) => dir.entry.scope !== 'project' && isInside(realPath, dir.realBase));
  }

  return {
    requiresGlobalConfirm,

    /** True when `path` is a registered skills directory or contains one. */
    containsSkillsDir(path: string): boolean {
      return dirs.some((dir) => isInside(dir.realBase, path));
    },

    resolve(path: string): SkillAccess | undefined {
      // When entries overlap, the most specific (longest) directory wins.
      const match = dirs
        .filter((dir) => isInside(path, dir.base))
        .sort((a, b) => b.base.length - a.base.length)[0];
      if (!match) return undefined;

      const realPath = canonicalizePath(path);
      // A leftover link means it could not be resolved (dangling parent or loop).
      if (hasSymlinkComponent(realPath)) return undefined;
      if (!dirs.some((dir) => isInside(realPath, dir.realBase))) return undefined;

      return {
        entry: match.entry,
        path,
        realPath,
        requiresGlobalConfirm: requiresGlobalConfirm(match.entry, realPath),
      };
    },
  };
}

export type SkillAccessChecker = ReturnType<typeof createSkillAccess>;
