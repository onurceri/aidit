import { toServerInput } from '../api/client';
import type { ConfigResult, McpServer, ScanResult } from '../api/client';
import { displayPath } from './paths';
import { targetConfigKey } from './targetConfigs';

export interface ComparedServer {
  name: string;
  left: McpServer | null;
  right: McpServer | null;
}

export interface FileOption {
  key: string;
  config: ConfigResult;
  /** Null for project files that belong to no single agent. */
  agentId: string | null;
  owner: string;
  scopeLabel: string;
  label: string;
}

export function buildFileOptions(scanResult: ScanResult): FileOption[] {
  const map = new Map<string, FileOption>();
  const add = (config: ConfigResult, owner: string, agentId: string | null) => {
    const key = targetConfigKey(config.pathEntryId, config.absolutePath);
    if (map.has(key)) return;
    const scopeLabel = config.scope === 'project' ? 'Project' : 'Global';
    map.set(key, {
      key,
      config,
      agentId,
      owner,
      scopeLabel,
      label: `${owner} · ${scopeLabel} · ${displayPath(config.absolutePath)}`,
    });
  };

  const agents = [...scanResult.agents].sort((a, b) => a.label.localeCompare(b.label));
  for (const agent of agents) {
    for (const config of agent.configs) add(config, agent.label, agent.id);
  }
  for (const config of scanResult.projectConfigs) {
    add(config, config.scope === 'project' ? 'Project config' : 'Global config', null);
  }
  return [...map.values()];
}

/** The shortest names that still tell the two files apart. */
export function shortNames(a: FileOption, b: FileOption): [string, string] {
  if (a.owner !== b.owner) return [a.owner, b.owner];
  if (a.scopeLabel !== b.scopeLabel) {
    return [`${a.owner} (${a.scopeLabel})`, `${b.owner} (${b.scopeLabel})`];
  }
  return [displayPath(a.config.absolutePath), displayPath(b.config.absolutePath)];
}

export function compareServers(left: McpServer[], right: McpServer[]): ComparedServer[] {
  const leftMap = new Map(left.map((s) => [s.name, s]));
  const rightMap = new Map(right.map((s) => [s.name, s]));
  return [...new Set([...leftMap.keys(), ...rightMap.keys()])]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({
      name,
      left: leftMap.get(name) ?? null,
      right: rightMap.get(name) ?? null,
    }));
}

export function groupCompared(rows: ComparedServer[]) {
  const groups = {
    different: [] as ComparedServer[],
    onlyLeft: [] as ComparedServer[],
    onlyRight: [] as ComparedServer[],
    same: [] as ComparedServer[],
  };
  for (const row of rows) {
    if (!row.right) groups.onlyLeft.push(row);
    else if (!row.left) groups.onlyRight.push(row);
    else if (serversEqual(row.left, row.right)) groups.same.push(row);
    else groups.different.push(row);
  }
  return groups;
}

function sortedEntries(record?: Record<string, string>): [string, string][] {
  return Object.entries(record ?? {}).sort(([a], [b]) => a.localeCompare(b));
}

function comparable(server: McpServer): Record<string, unknown> {
  return {
    transport: server.transport,
    command: server.command ?? null,
    arguments: server.args ?? [],
    'environment variables': sortedEntries(server.env),
    URL: server.url ?? null,
    headers: sortedEntries(server.headers),
    'enabled state': server.enabled,
  };
}

/** What differs between two servers, in words. Empty when they are equal. */
export function differingFields(a: McpServer, b: McpServer): string[] {
  const left = comparable(a);
  const right = comparable(b);
  return Object.keys(left).filter(
    (field) => JSON.stringify(left[field]) !== JSON.stringify(right[field]),
  );
}

export function serversEqual(a: McpServer, b: McpServer): boolean {
  return differingFields(a, b).length === 0;
}

/** Agents that can't take part in a copy, with the reason. */
export function unavailableAgents(scanResult: ScanResult): { label: string; reason: string }[] {
  return scanResult.agents
    .filter((agent) => agent.configs.length === 0)
    .map((agent) => ({ label: agent.label, reason: 'no config file found' }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Why `server` can't be written into `config`, or null when it can. */
export function copyBlockReason(config: ConfigResult, server: McpServer): string | null {
  if (config.parseError) return "the destination file doesn't parse";
  if (!config.canAddServers) return 'aidit does not know how the destination stores MCP servers';
  if (!toServerInput(server)) return 'aidit can only show this kind of entry';
  return null;
}

/** Whether the entry is written as it is or in the other file's own layout. */
export function copyKind(from: ConfigResult, to: ConfigResult): string {
  const layout = (config: ConfigResult) =>
    `${config.format.toUpperCase()}${config.dialect ? ` (${config.dialect})` : ''}`;
  return layout(from) === layout(to)
    ? `Direct copy, both files use ${layout(to)}`
    : `Converted from ${layout(from)} to ${layout(to)}`;
}

/** Two entries in one common form, so a diff shows changes in meaning and not in layout. */
export function comparableEntry(server: McpServer): Record<string, unknown> {
  const { name: _name, ...input } = toServerInput(server) ?? { name: '', ...server.raw };
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
}

export function canCopyServerToConfig(
  config: ConfigResult | null,
  server: McpServer | null,
): boolean {
  if (!config?.canAddServers || !server) return false;
  return toServerInput(server) !== null;
}

/** Entry fields that some dialect reads into the common form. The rest stay behind in a copy. */
const COPIED_FIELDS = new Set(
  'name type transport command cmd args env envs environment url serverUrl httpUrl uri headers http_headers requestOptions enabled disabled'.split(
    ' ',
  ),
);

/** What writing `server` into `target` would drop, per the target's dialect capabilities. */
export function getCopyLosses(server: McpServer, target: ConfigResult): string[] {
  const losses: string[] = [];
  const { capabilities } = target;
  const kept =
    server.transport === 'stdio'
      ? capabilities?.stdio
      : server.transport === 'unknown'
        ? { env: false, headers: false }
        : capabilities?.remote;
  if (Object.keys(server.env ?? {}).length > 0 && kept?.env === false) {
    losses.push('environment variables');
  }
  if (Object.keys(server.headers ?? {}).length > 0 && kept?.headers === false) {
    losses.push('HTTP headers');
  }
  const extra = Object.keys(server.raw ?? {}).filter((key) => !COPIED_FIELDS.has(key));
  if (extra.length > 0) losses.push(`other settings (${extra.sort().join(', ')})`);
  if (!server.enabled && !target.canToggleServers) {
    losses.push('disabled state');
  }
  if (server.transport === 'sse') {
    if (capabilities?.sse === 'unsupported') {
      losses.push('SSE transport (destination only supports HTTP)');
    } else if (capabilities?.sse === 'url-inferred' && !/\/sse\/?(\?.*)?$/.test(server.url ?? '')) {
      losses.push('SSE transport (destination infers transport from URL)');
    }
  }
  return losses;
}
