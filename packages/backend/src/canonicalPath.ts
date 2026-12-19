import { lstatSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

function isMissing(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'ENOENT'
  );
}

/**
 * Resolves a path to a stable absolute identity. Existing paths are resolved through
 * `realpath`, including symlinks; non-existent paths (or dangling symlinks) resolve
 * their longest existing ancestor and keep the remaining suffix. This means a write
 * to a symlinked config and its real target share the same canonical identity.
 */
export function canonicalizePath(input: string): string {
  let current = resolve(input);

  for (let depth = 0; depth < 40; depth++) {
    try {
      return realpathSync.native(current);
    } catch {
      /* path (or symlink target) does not exist yet */
    }

    try {
      const stat = lstatSync(current);
      if (stat.isSymbolicLink()) {
        const link = readlinkSync(current);
        const next = resolve(dirname(current), link);
        if (next === current) return current;
        current = next;
        continue;
      }
    } catch (err) {
      if (!isMissing(err)) {
        /* fall through to ancestor resolution for permission/other errors */
      }
    }

    let ancestor = dirname(current);
    const suffix = [basename(current)];
    while (true) {
      try {
        return join(realpathSync.native(ancestor), ...suffix);
      } catch {
        /* keep walking up */
      }
      const parent = dirname(ancestor);
      if (parent === ancestor) return resolve(current);
      suffix.unshift(basename(ancestor));
      ancestor = parent;
    }
  }

  return resolve(current);
}
