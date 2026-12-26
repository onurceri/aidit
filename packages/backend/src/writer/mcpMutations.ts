import {
  canToggle,
  canonicalPiServerName,
  getCollection,
  isValidPiServerName,
  resolveDialect,
  type DialectId,
  type DialectOptions,
  type NormalizedServer,
} from '../scanner/dialects.js';
import { parseContent, serializeContent } from '../scanner/formats.js';
import type { ConfigFormat } from '../scanner/types.js';
import { SafeWriteError } from './errors.js';

export type ServerOperation =
  /** `create` refuses a name that is taken; without it, copy and bulk apply replace the entry. */
  | { op: 'upsert'; server: NormalizedServer; originalName?: string; create?: boolean }
  | { op: 'delete'; name: string }
  | { op: 'toggle'; name: string; enabled: boolean };

type Raw = Record<string, unknown>;

function isRecord(value: unknown): value is Raw {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(obj: Raw, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Copies parsed data so YAML aliases stop sharing objects: changing one entry
 * must not silently change the entries that alias it.
 */
function unshare<T>(value: T, seen = new Set<unknown>()): T {
  if (!Array.isArray(value) && !isRecord(value)) return value;
  if (value instanceof Date || seen.has(value)) return value;
  seen.add(value);
  const copy = Array.isArray(value)
    ? value.map((item) => unshare(item, seen))
    : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unshare(v, seen)]));
  seen.delete(value);
  return copy as T;
}

/** Ensures the collection at `path` exists and returns it, refusing shape changes. */
function ensureCollection(root: Raw, path: string[], shape: 'record' | 'array'): Raw | unknown[] {
  let current: Raw = root;
  for (let i = 0; i < path.length; i += 1) {
    const key = path[i];
    const last = i === path.length - 1;
    if (!hasOwn(current, key) || current[key] === undefined) {
      if (last) {
        current[key] = shape === 'array' ? [] : {};
      } else {
        current[key] = {};
        current = current[key] as Raw;
      }
      continue;
    }

    const existing = current[key];
    if (last) {
      if (shape === 'record' && Array.isArray(existing) && existing.length === 0) {
        current[key] = {};
        continue;
      }
      const valid = shape === 'array' ? Array.isArray(existing) : isRecord(existing);
      if (!valid) {
        throw new SafeWriteError(
          `Config field "${path.slice(0, i + 1).join('.')}" has an incompatible shape; refusing to overwrite it`,
          409,
        );
      }
    } else {
      if (!isRecord(existing)) {
        throw new SafeWriteError(
          `Config field "${path.slice(0, i + 1).join('.')}" has an incompatible shape; refusing to overwrite it`,
          409,
        );
      }
      current = existing;
    }
  }
  return current[path[path.length - 1]] as Raw | unknown[];
}

function findIndex(list: unknown[], name: string): number {
  return list.findIndex((e) => isRecord(e) && e.name === name);
}

const CLAUDE_OAUTH_KEYS = ['clientId', 'callbackPort'] as const;
const OPENCODE_OAUTH_KEYS = ['client_id', 'scope'] as const;

function validateOAuth(
  agent: string | null | undefined,
  dialectId: DialectId,
  transport: NormalizedServer['transport'],
  oauth: unknown,
): void {
  if (oauth === undefined) return;

  if (agent === 'claude-code' && dialectId === 'mcp-servers') {
    if (transport !== 'http' && transport !== 'sse') {
      throw new SafeWriteError(
        'Claude Code OAuth config is only supported for HTTP/SSE servers',
        400,
      );
    }
    if (oauth === null) return;
    if (!isRecord(oauth)) {
      throw new SafeWriteError('oauth must be an object with clientId and/or callbackPort', 400);
    }
    for (const key of Object.keys(oauth)) {
      if (!(CLAUDE_OAUTH_KEYS as readonly string[]).includes(key)) {
        throw new SafeWriteError(
          `Unsupported Claude Code OAuth field "oauth.${key}" (only clientId and callbackPort)`,
          400,
        );
      }
    }
    if (
      hasOwn(oauth, 'clientId') &&
      oauth.clientId !== null &&
      typeof oauth.clientId !== 'string'
    ) {
      throw new SafeWriteError('oauth.clientId must be a string', 400);
    }
    if (hasOwn(oauth, 'callbackPort') && oauth.callbackPort !== null) {
      const port = oauth.callbackPort;
      if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new SafeWriteError('oauth.callbackPort must be an integer between 1 and 65535', 400);
      }
    }
    return;
  }

  if (agent === 'opencode' && dialectId === 'opencode') {
    if (transport === 'stdio') {
      throw new SafeWriteError('opencode OAuth config is only supported for remote servers', 400);
    }
    if (oauth === null || oauth === false) return;
    if (!isRecord(oauth)) {
      throw new SafeWriteError('oauth must be false or an object with client_id and/or scope', 400);
    }
    for (const key of Object.keys(oauth)) {
      if (!(OPENCODE_OAUTH_KEYS as readonly string[]).includes(key)) {
        throw new SafeWriteError(
          `Unsupported opencode OAuth field "oauth.${key}" (only client_id and scope)`,
          400,
        );
      }
    }
    for (const key of OPENCODE_OAUTH_KEYS) {
      if (hasOwn(oauth, key) && oauth[key] !== null && typeof oauth[key] !== 'string') {
        throw new SafeWriteError(`oauth.${key} must be a string`, 400);
      }
    }
    return;
  }

  throw new SafeWriteError(
    'OAuth config is only supported for Claude Code (HTTP/SSE) and opencode remote servers',
    400,
  );
}

function applyOAuthToEntry(
  entry: Raw,
  existing: Raw | undefined,
  agent: string | null | undefined,
  dialectId: DialectId,
  oauth: unknown,
): void {
  if (oauth === undefined) return;

  if (agent === 'claude-code' && dialectId === 'mcp-servers') {
    if (oauth === null) {
      delete entry.oauth;
      return;
    }
    const input = oauth as Raw;
    const previous = existing && isRecord(existing.oauth) ? existing.oauth : undefined;
    const next: Raw = previous ? { ...previous } : {};
    if (hasOwn(input, 'clientId')) {
      const value = input.clientId;
      if (typeof value === 'string' && value.trim().length > 0) next.clientId = value.trim();
      else delete next.clientId;
    }
    if (hasOwn(input, 'callbackPort')) {
      const value = input.callbackPort;
      if (typeof value === 'number') next.callbackPort = value;
      else delete next.callbackPort;
    }
    if (Object.keys(next).length > 0) entry.oauth = next;
    else delete entry.oauth;
    return;
  }

  if (agent === 'opencode' && dialectId === 'opencode') {
    if (oauth === null) {
      delete entry.oauth;
      return;
    }
    if (oauth === false) {
      entry.oauth = false;
      return;
    }
    const input = oauth as Raw;
    const previous = existing && isRecord(existing.oauth) ? existing.oauth : undefined;
    const next: Raw = previous ? { ...previous } : {};
    for (const key of OPENCODE_OAUTH_KEYS) {
      if (!hasOwn(input, key)) continue;
      const value = input[key];
      if (typeof value === 'string' && value.trim().length > 0) next[key] = value.trim();
      else delete next[key];
    }
    entry.oauth = next;
  }
}

/**
 * Applies a structured MCP server change to config text and returns the new text.
 * Edits touch only the affected entries, so comments elsewhere survive.
 */
export function applyServerOperation(
  content: string,
  format: ConfigFormat,
  preferred: DialectId | null,
  options: DialectOptions,
  operation: ServerOperation,
  agent?: string | null,
): string {
  const result = parseContent(content, format);
  if (!result.parsed) {
    throw new SafeWriteError(result.error ?? 'Config could not be parsed', 400);
  }
  const parsed = unshare(result.parsed);

  const resolved = resolveDialect(parsed, preferred);
  if (!resolved) {
    throw new SafeWriteError('aidit does not know how this file stores MCP servers', 400);
  }
  const { dialect, path } = resolved;
  const wasList = dialect.shape === 'record' && Array.isArray(getCollection(parsed, path));
  const collection = ensureCollection(parsed, path, dialect.shape);
  const changed: (string | number)[][] = [];
  const toggleable = canToggle(dialect, options);

  if (hasOwn(parsed, 'disabledMcpServers') && !Array.isArray(parsed.disabledMcpServers)) {
    throw new SafeWriteError('Config field "disabledMcpServers" must be an array', 400);
  }
  let disabledTouched = false;

  const disabledSnapshot = (): { present: boolean; values: unknown[] | null } => ({
    present: hasOwn(parsed, 'disabledMcpServers'),
    values: Array.isArray(parsed.disabledMcpServers) ? [...parsed.disabledMcpServers] : null,
  });
  const disabledChangedSince = (before: {
    present: boolean;
    values: unknown[] | null;
  }): boolean => {
    const present = hasOwn(parsed, 'disabledMcpServers');
    if (present !== before.present) return true;
    if (!present) return false;
    const now = parsed.disabledMcpServers;
    if (!Array.isArray(now) || !before.values) return true;
    return (
      now.length !== before.values.length ||
      now.some((value, index) => value !== before.values?.[index])
    );
  };
  const renameDisabledEntry = (from: string, to: string): void => {
    if (from === to || !Array.isArray(parsed.disabledMcpServers)) return;
    const list = parsed.disabledMcpServers;
    if (!list.includes(from)) return;
    parsed.disabledMcpServers = list.map((name) => (name === from ? to : name));
    disabledTouched = true;
  };
  const removeDisabledEntry = (name: string): void => {
    if (!Array.isArray(parsed.disabledMcpServers)) return;
    const list = parsed.disabledMcpServers;
    const next = list.filter((entry) => entry !== name);
    if (next.length === list.length) return;
    parsed.disabledMcpServers = next;
    disabledTouched = true;
  };

  const entryPath = (key: string | number): (string | number)[] => [...path, key];
  const entryExists = (name: string): boolean =>
    Array.isArray(collection)
      ? collection.some((entry) => isRecord(entry) && entry.name === name)
      : hasOwn(collection, name);
  const getEntry = (name: string): { raw: Raw; key: string | number } | null => {
    if (Array.isArray(collection)) {
      const index = findIndex(collection, name);
      if (index < 0) return null;
      const raw = collection[index];
      return isRecord(raw) ? { raw, key: index } : null;
    }
    if (!hasOwn(collection, name)) return null;
    const raw = collection[name];
    if (!isRecord(raw)) {
      throw new SafeWriteError(
        `Server "${name}" has an incompatible entry; refusing to overwrite it`,
        409,
      );
    }
    return { raw, key: name };
  };

  switch (operation.op) {
    case 'upsert': {
      const { server } = operation;
      const name = server.name.trim();
      if (!name) throw new SafeWriteError('Server name is required', 400);
      const originalName = operation.originalName ?? name;
      if (dialect.id === 'pi') {
        if (!isValidPiServerName(name)) {
          throw new SafeWriteError(
            'Pi server names may only contain letters, numbers, "_" and "-"',
            400,
          );
        }
        if (!Array.isArray(collection)) {
          const canonical = canonicalPiServerName(name);
          const conflict = Object.keys(collection).find(
            (key) => key !== originalName && canonicalPiServerName(key) === canonical,
          );
          if (conflict) {
            throw new SafeWriteError(
              `A server named "${conflict}" already exists (Pi treats "-" and "_" as equivalent)`,
              409,
            );
          }
        }
      }
      if ((dialect.id === 'pi' || dialect.id === 'hermes') && server.transport === 'sse') {
        throw new SafeWriteError(
          `${dialect.id === 'pi' ? 'Pi' : 'Hermes'} does not support legacy SSE transport`,
          400,
        );
      }
      const previous = getEntry(originalName);
      if ((operation.create || originalName !== name) && entryExists(name)) {
        throw new SafeWriteError(`A server named "${name}" already exists`, 409);
      }

      validateOAuth(agent, dialect.id, server.transport, server.oauth);
      const encoded = dialect.encode({ ...server, name }, previous?.raw, options);
      if (server.oauth !== undefined) {
        applyOAuthToEntry(encoded, previous?.raw, agent, dialect.id, server.oauth);
      }
      renameDisabledEntry(originalName, name);
      if (dialect.setEnabled && toggleable) {
        const before = disabledSnapshot();
        dialect.setEnabled(encoded, server.enabled, name, parsed);
        if (disabledChangedSince(before)) disabledTouched = true;
      }

      if (Array.isArray(collection)) {
        if (previous) {
          collection[previous.key as number] = encoded;
          changed.push(entryPath(previous.key));
        } else {
          collection.push(encoded);
          // Whole list: jsonc-parser can't insert at the end by index reliably.
          changed.push(path);
        }
      } else {
        if (previous && originalName !== name) {
          delete collection[originalName];
          changed.push(entryPath(originalName));
        }
        collection[name] = encoded;
        // An empty list is replaced as a whole by the object that holds the entry.
        changed.push(wasList ? path : entryPath(name));
      }
      break;
    }
    case 'delete': {
      const entry = getEntry(operation.name);
      if (!entry) throw new SafeWriteError(`Server "${operation.name}" not found`, 404);
      if (Array.isArray(collection)) {
        collection.splice(entry.key as number, 1);
        changed.push(path);
      } else {
        delete collection[operation.name];
        changed.push(entryPath(operation.name));
      }
      removeDisabledEntry(operation.name);
      break;
    }
    case 'toggle': {
      const entry = getEntry(operation.name);
      if (!entry) throw new SafeWriteError(`Server "${operation.name}" not found`, 404);
      if (!dialect.setEnabled || !toggleable) {
        throw new SafeWriteError(`This agent's config has no enable/disable flag`, 400);
      }
      const before = disabledSnapshot();
      dialect.setEnabled(entry.raw, operation.enabled, operation.name, parsed);
      if (disabledChangedSince(before)) disabledTouched = true;
      changed.push(entryPath(entry.key));
      break;
    }
  }

  if (disabledTouched) {
    // Drop an empty disabled list we just emptied out.
    if (Array.isArray(parsed.disabledMcpServers) && parsed.disabledMcpServers.length === 0) {
      delete parsed.disabledMcpServers;
    }
    changed.push(['disabledMcpServers']);
  }

  // Sanity check that the collection still resolves after the change.
  if (getCollection(parsed, path) === undefined) {
    throw new SafeWriteError('Internal error: collection disappeared during edit', 500);
  }

  return serializeContent(content, parsed, format, changed);
}
