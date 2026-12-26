import { toServerInput } from '../api/client';
import type { ConfigResult, McpServer, ScanResult, ServerInput } from '../api/client';

export interface TargetConfig {
  key: string;
  pathEntryId: string;
  absolutePath: string;
  label: string;
  agentId: string | null;
  scope: 'global' | 'project';
  format: ConfigResult['format'];
  lastModified: string;
  canAddServers: boolean;
  servers: McpServer[];
}

export interface PortableSourceServer {
  key: string;
  server: McpServer;
  input: ServerInput;
  config: TargetConfig;
}

export function targetConfigKey(pathEntryId: string, absolutePath: string): string {
  return `${pathEntryId}::${absolutePath}`;
}

/** Version of a config as scanned; undefined when it was not part of the scan. */
export function findLastModified(scanResult: ScanResult, pathEntryId: string): string | undefined {
  return [
    ...scanResult.agents.flatMap((agent) => agent.configs),
    ...scanResult.projectConfigs,
  ].find((config) => config.pathEntryId === pathEntryId)?.lastModified;
}

export function getTargetConfigs(scanResult: ScanResult | null): TargetConfig[] {
  if (!scanResult) return [];
  const out: TargetConfig[] = [];
  const seen = new Set<string>();

  const push = (config: ConfigResult, label: string, agentId: string | null) => {
    const key = targetConfigKey(config.pathEntryId, config.absolutePath);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      key,
      pathEntryId: config.pathEntryId,
      absolutePath: config.absolutePath,
      label,
      agentId,
      scope: config.scope,
      format: config.format,
      lastModified: config.lastModified,
      canAddServers: config.canAddServers,
      servers: config.mcpServers,
    });
  };

  const agents = [...scanResult.agents]
    .filter((agent) => agent.found || agent.configs.length > 0)
    .sort((a, b) => a.label.localeCompare(b.label));
  for (const agent of agents) {
    for (const config of agent.configs) push(config, agent.label, agent.id);
  }
  for (const config of scanResult.projectConfigs) push(config, 'Project config', null);

  return out.sort((a, b) => {
    if (a.label !== b.label) return a.label.localeCompare(b.label);
    return a.absolutePath.localeCompare(b.absolutePath);
  });
}

export function getPortableServers(configs: TargetConfig[]): PortableSourceServer[] {
  const out: PortableSourceServer[] = [];
  for (const config of configs) {
    for (const server of config.servers) {
      const input = toServerInput(server);
      if (!input) continue;
      out.push({
        key: `${config.key}::${server.name}`,
        server,
        input,
        config,
      });
    }
  }
  return out.sort((a, b) => {
    if (a.config.label !== b.config.label) return a.config.label.localeCompare(b.config.label);
    return a.server.name.localeCompare(b.server.name);
  });
}

export function diagnosticId(config: TargetConfig, serverName: string): string {
  return `${config.key}::${serverName}`;
}
