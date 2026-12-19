import { parseContent } from '../scanner/formats.js';
import { extractMcp } from '../scanner/mcpExtractor.js';
import {
  canonicalPiServerName,
  collectionStatus,
  DIALECTS,
  getCollection,
  isValidPiServerName,
  resolveDialect,
  type DialectId,
  type ResolvedDialect,
} from '../scanner/dialects.js';
import type { ConfigFormat } from '../scanner/types.js';

export interface ValidationError {
  field: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
}

type Raw = Record<string, unknown>;

const URL_PATTERN = /^https?:\/\/\S+$/i;

function isRecord(value: unknown): value is Raw {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(obj: Raw, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isPrimitiveRecord(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return Object.values(value).every(
    (entry) => typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean',
  );
}

function validateRawEntryFields(entry: Raw, field: string, errors: ValidationError[]): void {
  if (hasOwn(entry, 'enabled') && typeof entry.enabled !== 'boolean') {
    errors.push({ field, message: 'Server "enabled" must be a boolean' });
  }
  if (hasOwn(entry, 'command') && typeof entry.command !== 'string') {
    errors.push({ field, message: 'Server "command" must be a string' });
  }
  if (
    hasOwn(entry, 'args') &&
    !(Array.isArray(entry.args) && entry.args.every((arg) => typeof arg === 'string'))
  ) {
    errors.push({ field, message: 'Server "args" must be an array of strings' });
  }
  if (hasOwn(entry, 'env') && !isPrimitiveRecord(entry.env)) {
    errors.push({ field, message: 'Server "env" must be an object of values' });
  }
  if (hasOwn(entry, 'url') && typeof entry.url !== 'string') {
    errors.push({ field, message: 'Server "url" must be a string' });
  }
  if (hasOwn(entry, 'headers') && !isPrimitiveRecord(entry.headers)) {
    errors.push({ field, message: 'Server "headers" must be an object of values' });
  }
}

function findMalformedCollections(root: Raw): string[] {
  const fields: string[] = [];
  const seen = new Set<string>();
  for (const dialect of Object.values(DIALECTS)) {
    for (const path of dialect.collections) {
      if (collectionStatus(root, dialect, path) !== 'incompatible') continue;
      const field = path.join('.');
      if (seen.has(field)) continue;
      seen.add(field);
      fields.push(field);
    }
  }
  return fields;
}

function validateEntries(root: Raw, resolved: ResolvedDialect, errors: ValidationError[]): void {
  const { dialect, path } = resolved;
  const collection = getCollection(root, path);
  const collectionPath = path.join('.');

  if (dialect.shape === 'array') {
    if (!Array.isArray(collection)) return;
    const seen = new Set<string>();
    collection.forEach((entry, index) => {
      const field = `${collectionPath}[${index}]`;
      if (!isRecord(entry)) {
        errors.push({ field, message: 'Server entry must be an object' });
        return;
      }
      if (typeof entry.name !== 'string' || !entry.name.trim()) {
        errors.push({ field, message: 'Server entry needs a non-empty "name"' });
        return;
      }
      if (seen.has(entry.name)) {
        errors.push({ field, message: `Duplicate server name "${entry.name}"` });
      }
      seen.add(entry.name);
    });
    return;
  }

  if (!isRecord(collection)) return;
  const piNames = new Map<string, string>();
  for (const [name, entry] of Object.entries(collection)) {
    const field = name.trim() ? `${collectionPath}.${name}` : collectionPath;
    if (!name.trim()) {
      errors.push({ field, message: 'Server name must not be empty' });
      continue;
    }
    if (dialect.id === 'pi') {
      if (!isValidPiServerName(name)) {
        errors.push({
          field,
          message: 'Pi server names may only contain letters, numbers, "_" and "-"',
        });
      }
      const canonical = canonicalPiServerName(name);
      const previous = piNames.get(canonical);
      if (previous !== undefined) {
        errors.push({
          field,
          message: `Server name "${name}" is equivalent to "${previous}" (Pi treats "-" and "_" as equivalent)`,
        });
      } else {
        piNames.set(canonical, name);
      }
    }
    if (!isRecord(entry)) {
      errors.push({ field, message: 'Server entry must be an object' });
      continue;
    }
    if (dialect.id === 'pi' || dialect.id === 'hermes') {
      validateRawEntryFields(entry, field, errors);
    }
  }
}

/**
 * Validates config text before it is written: it must parse in its format, have a
 * well-formed MCP collection, and every editable server must be runnable.
 */
export function validateConfig(
  content: string,
  format: ConfigFormat,
  dialect?: DialectId | null,
): ValidationResult {
  const { parsed, error } = parseContent(content, format);
  if (error || !parsed) {
    return { valid: false, errors: [{ field: 'root', message: error ?? 'Invalid content' }] };
  }

  const errors: ValidationError[] = [];
  const resolved = resolveDialect(parsed, dialect);
  if (resolved) {
    const status = collectionStatus(parsed, resolved.dialect, resolved.path);
    if (status === 'incompatible') {
      errors.push({
        field: resolved.path.join('.'),
        message: 'MCP server collection has an incompatible shape',
      });
    } else {
      validateEntries(parsed, resolved, errors);
    }
  } else {
    for (const field of findMalformedCollections(parsed)) {
      errors.push({
        field,
        message: 'MCP server collection has an incompatible shape',
      });
    }
  }

  if (hasOwn(parsed, 'disabledMcpServers')) {
    const disabled = parsed.disabledMcpServers;
    if (!Array.isArray(disabled)) {
      errors.push({
        field: 'disabledMcpServers',
        message: 'disabledMcpServers must be an array of server names',
      });
    } else if (disabled.some((name) => typeof name !== 'string')) {
      errors.push({
        field: 'disabledMcpServers',
        message: 'disabledMcpServers must contain only server names',
      });
    }
  }

  const { servers, dialect: resolvedDialect } = extractMcp(parsed, dialect);
  const collection = resolvedDialect ?? 'mcpServers';

  for (const server of servers) {
    if (!server.control.canEdit) continue;
    const field = `${server.control.collectionPath || collection}.${server.name}`;
    if ((resolvedDialect === 'pi' || resolvedDialect === 'hermes') && server.transport === 'sse') {
      errors.push({
        field,
        message: `Server "${server.name}" uses legacy SSE, which ${resolvedDialect === 'pi' ? 'Pi' : 'Hermes'} does not support`,
      });
    } else if (server.transport === 'stdio' && !server.command?.trim()) {
      errors.push({ field, message: `Server "${server.name}" needs a command` });
    } else if (server.transport === 'sse' || server.transport === 'http') {
      if (!server.url || !URL_PATTERN.test(server.url.trim())) {
        errors.push({
          field: `${field}.url`,
          message: `Server "${server.name}" needs a URL starting with http:// or https://`,
        });
      }
    } else if (server.transport === 'unknown' && !server.command && !server.url) {
      errors.push({ field, message: `Server "${server.name}" must have a command or a URL` });
    }
  }

  return { valid: errors.length === 0, errors };
}
