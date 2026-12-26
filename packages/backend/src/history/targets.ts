import { canonicalizePath } from '../canonicalPath.js';
import type { TargetRow } from '../db/operations.js';
import { getEntryById } from '../db/pathRegistry.js';
import { resolveInstruction } from '../instructions/discover.js';
import { resolveCommand } from '../prompts/commands.js';
import { resolveLibraryPrompt } from '../prompts/library.js';
import { getEnabledPaths } from '../registry/pathRegistry.js';
import { resolveConfigLocation } from '../scanner/virtualConfigs.js';
import type { PlannedTarget } from '../writer/operations.js';
import { configHooks } from '../writer/safeWriter.js';
import { createSkillAccess } from '../writer/skillAccess.js';
import { skillBackupHooks } from '../writer/skillsWriter.js';

export interface AuthorizedTarget {
  path: string;
  realPath: string;
  requiresGlobalConfirm: boolean;
  hooks: (content: string) => Pick<PlannedTarget, 'backup' | 'written'>;
}

function resolveText(id: string) {
  if (id.startsWith('library:')) return resolveLibraryPrompt(id);
  return /^(?:project|global):/.test(id) ? resolveInstruction(id) : resolveCommand(id);
}

/**
 * Where a recorded target may be written today. The path in the history row is never
 * used for this: the registry, workspace and links are looked up again each time.
 */
export function authorizeTarget(row: TargetRow): AuthorizedTarget | null {
  const colon = row.logical_id.indexOf(':');
  const id = row.logical_id.slice(colon + 1);

  switch (row.logical_id.slice(0, colon)) {
    case 'config': {
      const entry = getEntryById(id);
      const resolved = resolveConfigLocation(id);
      if (!resolved.ok || (entry && !entry.enabled)) return null;
      const { location } = resolved;
      const projection =
        location.virtual?.kind === 'claude-local-project' ? location.virtual.workspaceDir : null;
      if (projection !== row.projection) return null;
      const realPath = canonicalizePath(location.physicalPath);
      return {
        path: location.physicalPath,
        realPath,
        requiresGlobalConfirm: location.scope === 'global',
        hooks: (content) => configHooks(id, realPath, 'restore', content),
      };
    }
    case 'skill': {
      const target = createSkillAccess(getEnabledPaths()).resolve(id);
      return target ? { ...target, hooks: () => skillBackupHooks(target.realPath) } : null;
    }
    case 'text': {
      const target = resolveText(id);
      return target && { ...target, hooks: () => skillBackupHooks(target.realPath) };
    }
    default:
      return null;
  }
}
