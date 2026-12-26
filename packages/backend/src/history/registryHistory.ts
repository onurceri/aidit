import { randomUUID } from 'node:crypto';
import { transaction } from '../db/db.js';
import { insertOperation, setStatus, type OperationAction } from '../db/operations.js';
import { loadRegistry, saveRegistry, type PathEntry } from '../registry/pathRegistry.js';
import { canonicalizePath } from '../canonicalPath.js';
import { stateOf, type FileState } from '../writer/fileState.js';
import { assertFitsHistory, pruneHistory } from '../writer/operations.js';
import { OperationError } from '../writer/errors.js';
import { getWorkspaceDir } from '../workspace.js';

/** The scan paths live in SQLite, so they have a name here instead of a file. */
export const REGISTRY_ID = 'registry';

const REQUIRED_FIELDS = ['id', 'label', 'path', 'type', 'scope', 'source'] as const;

/** Entry ids become backup directory names, so they must be plain path segments. */
const ENTRY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const ENTRY_TYPES = new Set(['mcp-config', 'skills-dir', 'unknown']);
const ENTRY_SCOPES = new Set(['global', 'project']);
const ENTRY_SOURCES = new Set(['builtin', 'user']);

function invalidValue(entry: Record<string, unknown>): string | null {
  const id = entry.id as string;
  if (!ENTRY_ID.test(id) || id.includes('..')) return 'id';
  if (!ENTRY_TYPES.has(entry.type as string)) return 'type';
  if (!ENTRY_SCOPES.has(entry.scope as string)) return 'scope';
  if (!ENTRY_SOURCES.has(entry.source as string)) return 'source';
  if (entry.agent !== undefined && entry.agent !== null && typeof entry.agent !== 'string') {
    return 'agent';
  }
  return null;
}

/** The first entry that must not be stored. */
export function findInvalidEntry(
  entries: unknown[],
): { message: string; index: number; field?: string } | null {
  for (const [index, raw] of entries.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { message: `Entry at index ${index} must be an object`, index };
    }
    const entry = raw as Record<string, unknown>;
    const missing =
      REQUIRED_FIELDS.find((field) => typeof entry[field] !== 'string' || !entry[field]) ??
      (typeof entry.enabled === 'boolean' ? undefined : 'enabled');
    if (missing) {
      return {
        message: `Entry at index ${index} is missing required field "${missing}"`,
        field: missing,
        index,
      };
    }
    const field = invalidValue(entry);
    if (field)
      return { message: `Entry at index ${index} has an invalid "${field}"`, field, index };
  }
  return null;
}

/** Sorted by id: the stored order depends on how an entry got there, not on what it says. */
export function registryState(): FileState {
  const entries = loadRegistry().entries.sort((a, b) => (a.id < b.id ? -1 : 1));
  return stateOf(Buffer.from(JSON.stringify(entries)), null);
}

export function parseRegistry(content: Buffer): PathEntry[] {
  const entries: unknown = JSON.parse(content.toString('utf-8'));
  if (!Array.isArray(entries) || findInvalidEntry(entries)) {
    throw new OperationError(
      'The recorded scan paths are not valid any more',
      409,
      'invalid_version',
    );
  }
  return entries as PathEntry[];
}

/** Changes the scan paths and records it in the same transaction, or does neither. */
export function recordRegistryChange(
  meta: { action: OperationAction; item: string; revertsId?: string; requestId?: string },
  change: () => void,
): string | null {
  const id = randomUUID();
  let recorded = false;
  transaction(() => {
    const before = registryState();
    change();
    const after = registryState();
    if (before.hash === after.hash) return;
    const contents = new Map(
      [before, after].map((state) => [state.hash as string, state.content as Buffer]),
    );
    assertFitsHistory(contents);
    insertOperation(
      {
        id,
        request_id: meta.requestId ?? null,
        created_at: new Date().toISOString(),
        workspace_dir: canonicalizePath(getWorkspaceDir()),
        area: 'paths',
        action: meta.action,
        item: meta.item,
        agent: null,
        source_agent: null,
        has_global: 1,
        has_project: 0,
        status: 'prepared',
        reverts_id: meta.revertsId ?? null,
        details: '{}',
      },
      [
        {
          operation_id: id,
          position: 0,
          logical_id: REGISTRY_ID,
          path: 'Scan paths',
          real_path: REGISTRY_ID,
          projection: null,
          scope: 'global',
          agent: null,
          before_state: before.state,
          before_hash: before.hash,
          before_size: before.size,
          before_mode: null,
          after_state: after.state,
          after_hash: after.hash,
          after_size: after.size,
          after_mode: null,
          result: 'applied',
          error_code: null,
        },
      ],
      [],
      contents,
    );
    setStatus(id, 'completed');
    recorded = true;
  });
  if (recorded) pruneHistory();
  return recorded ? id : null;
}

export const replaceRegistry = (content: Buffer) => saveRegistry(parseRegistry(content));
