import { readConfigFile } from './configParser.js';
import { extractMcp } from './mcpExtractor.js';
import { dialectForFile, type DialectId, type DialectOptions } from './dialects.js';
import { getAgentInfo } from '../registry/agents.js';
import {
  claudeProjectionFromParsed,
  claudeProjectionRaw,
  projectionFromDisplayPath,
  type ConfigProjection,
} from './virtualConfigs.js';
import type { ConfigResult } from './types.js';

export interface ConfigTarget {
  pathEntryId: string;
  absolutePath: string;
  scope: 'global' | 'project';
  agent: string | null;
  /** Set for virtual subconfigs projected out of a larger physical file. */
  virtual?: ConfigProjection;
}

/** The dialect aidit expects for a file, from its agent or, failing that, its name. */
export function preferredDialect(
  agent: string | null,
  absolutePath: string,
): { dialect: DialectId | null; options: DialectOptions } {
  const info = getAgentInfo(agent);
  return {
    dialect: dialectForFile(absolutePath) ?? info?.dialect ?? null,
    options: info?.dialectOptions ?? {},
  };
}

/** Reads, parses and extracts MCP servers from one config file. */
export function readConfig(target: ConfigTarget): ConfigResult {
  const { pathEntryId, absolutePath, scope, agent } = target;
  const virtual = target.virtual ?? projectionFromDisplayPath(pathEntryId, absolutePath);
  const physicalPath =
    virtual?.kind === 'claude-local-project' ? virtual.physicalPath : absolutePath;
  const { parseResult, meta } = readConfigFile(physicalPath);
  const { dialect, options } = preferredDialect(agent, physicalPath);

  let format = parseResult.format;
  let raw = parseResult.raw;
  let parsed = parseResult.parsed;
  let parseError = parseResult.parseError;

  if (virtual?.kind === 'claude-local-project') {
    format = 'json';
    const projection = claudeProjectionFromParsed(
      parseResult.parseError ? null : parseResult.parsed,
      virtual.workspaceDir,
    );
    if (parseError === null && projection.error) parseError = projection.error;
    if (projection.projection && !projection.error) {
      parsed = projection.projection;
      raw = claudeProjectionRaw(projection.projection);
    } else {
      parsed = null;
      raw = '';
    }
  }

  const mcp = parsed
    ? extractMcp(parsed, dialect, options)
    : { dialect: null, canAddServers: false, canToggleServers: false, servers: [] };

  return {
    pathEntryId,
    absolutePath,
    scope,
    format,
    raw,
    parsed,
    dialect: mcp.dialect,
    canAddServers: mcp.canAddServers,
    canToggleServers: mcp.canToggleServers,
    mcpServers: mcp.servers,
    parseError,
    lastModified: meta.lastModified,
    sizeBytes: meta.sizeBytes,
  };
}
