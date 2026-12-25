import {
  canToggle,
  collectionStatus,
  dialectCapabilities,
  resolveDialect,
  getCollection,
  toMcpServer,
  type DialectId,
  type DialectOptions,
} from './dialects.js';
import type { DialectCapabilities, McpServer } from './types.js';

export interface McpExtraction {
  dialect: DialectId | null;
  canAddServers: boolean;
  canToggleServers: boolean;
  capabilities: DialectCapabilities | null;
  servers: McpServer[];
}

type Raw = Record<string, unknown>;

export function noMcp(): McpExtraction {
  return {
    dialect: null,
    canAddServers: false,
    canToggleServers: false,
    capabilities: null,
    servers: [],
  };
}

/**
 * Extracts MCP servers from a parsed config.
 * @param preferred the dialect the owning agent is known to use, if any
 */
export function extractMcp(
  parsed: unknown,
  preferred?: DialectId | null,
  options: DialectOptions = {},
): McpExtraction {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return noMcp();
  }
  const root = parsed as Raw;
  const resolved = resolveDialect(root, preferred);
  if (!resolved) {
    return noMcp();
  }

  const status = collectionStatus(root, resolved.dialect, resolved.path);
  if (status === 'incompatible') {
    return {
      dialect: resolved.dialect.id,
      canAddServers: false,
      canToggleServers: false,
      capabilities: dialectCapabilities(resolved.dialect, options),
      servers: [],
    };
  }
  const collection = status === 'present' ? getCollection(root, resolved.path) : undefined;
  const servers: McpServer[] = [];

  if (resolved.dialect.shape === 'array' && Array.isArray(collection)) {
    const seen = new Set<string>();
    collection.forEach((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
      const raw = entry as Raw;
      if (typeof raw.name !== 'string' || !raw.name.trim() || seen.has(raw.name)) return;
      seen.add(raw.name);
      servers.push(toMcpServer(raw.name, raw, root, resolved, options));
    });
  } else if (collection && typeof collection === 'object' && !Array.isArray(collection)) {
    for (const [name, entry] of Object.entries(collection as Raw)) {
      if (!name.trim()) continue;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      servers.push(toMcpServer(name, entry as Raw, root, resolved, options));
    }
  }

  return {
    dialect: resolved.dialect.id,
    canAddServers: true,
    canToggleServers: canToggle(resolved.dialect, options),
    capabilities: dialectCapabilities(resolved.dialect, options),
    servers,
  };
}

/** Back-compat helper: servers only, with content-based dialect detection. */
export function extractMcpServers(parsed: unknown): McpServer[] {
  return extractMcp(parsed).servers;
}
