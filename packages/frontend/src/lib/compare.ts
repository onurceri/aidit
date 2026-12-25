import { toServerInput } from '../api/client';
import type { ConfigResult, McpServer, ScanResult } from '../api/client';
import { displayPath } from './paths';
import { targetConfigKey } from './targetConfigs';

export interface ComparedServer {
  name: string;
  source: McpServer | null;
  target: McpServer | null;
}

export interface FileOption {
  key: string;
  config: ConfigResult;
  label: string;
}

export function buildFileOptions(scanResult: ScanResult): FileOption[] {
  const map = new Map<string, FileOption>();
  const add = (config: ConfigResult, owner: string) => {
    const key = targetConfigKey(config.pathEntryId, config.absolutePath);
    if (map.has(key)) return;
    const scopeLabel = config.scope === 'project' ? 'Project' : 'Global';
    map.set(key, {
      key,
      config,
      label: `${owner} · ${scopeLabel} · ${displayPath(config.absolutePath)}`,
    });
  };

  const agents = [...scanResult.agents].sort((a, b) => a.label.localeCompare(b.label));
  for (const agent of agents) {
    for (const config of agent.configs) add(config, agent.label);
  }
  for (const config of scanResult.projectConfigs) {
    add(config, config.scope === 'project' ? 'Project config' : 'Global config');
  }
  return [...map.values()];
}

export function compareServers(source: McpServer[], target: McpServer[]): ComparedServer[] {
  const sourceMap = new Map(source.map((s) => [s.name, s]));
  const targetMap = new Map(target.map((s) => [s.name, s]));
  return [...new Set([...sourceMap.keys(), ...targetMap.keys()])]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({
      name,
      source: sourceMap.get(name) ?? null,
      target: targetMap.get(name) ?? null,
    }));
}

function sortedEntries(record?: Record<string, string>): [string, string][] {
  return Object.entries(record ?? {}).sort(([a], [b]) => a.localeCompare(b));
}

function comparable(server: McpServer): string {
  return JSON.stringify([
    server.transport,
    server.command ?? null,
    server.args ?? [],
    sortedEntries(server.env),
    server.url ?? null,
    sortedEntries(server.headers),
    server.enabled,
  ]);
}

export function serversEqual(a: McpServer, b: McpServer): boolean {
  return comparable(a) === comparable(b);
}

export function canCopyServerToConfig(
  config: ConfigResult | null,
  server: McpServer | null,
): boolean {
  if (!config?.canAddServers || !server) return false;
  return toServerInput(server) !== null;
}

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
