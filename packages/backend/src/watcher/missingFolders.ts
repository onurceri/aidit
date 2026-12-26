import { existsSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Without macOS's FSEvents, chokidar can miss a file or folder that does not exist yet,
 * always when its parent folder is new too. Watching the nearest folder that exists closes that gap.
 */
export const missesNewParents = process.platform !== 'darwin';

export function nearestExisting(path: string): string {
  let current = path;
  while (!existsSync(current) && dirname(current) !== current) current = dirname(current);
  return current;
}
