import type { AgentResult, ConfigResult, ScanResult } from '../api/client';

export type PickerTargetStatus = 'has-servers' | 'empty-config' | 'config-missing';

export interface PickerTarget {
  id: string;
  label: string;
  serverCount: number;
  status: PickerTargetStatus;
  isProject?: boolean;
}

/** Route id of the project-config pseudo agent. */
export const PROJECT_TARGET = 'project';

export function countServers(configs: ConfigResult[]): number {
  return configs.reduce((total, config) => total + config.mcpServers.length, 0);
}

export function getPrimaryConfig(configs: ConfigResult[]): ConfigResult | null {
  return configs.find((c) => c.scope === 'global') ?? configs[0] ?? null;
}

/** Detected agents first, each group by label. */
export function sortAgents(agents: AgentResult[]): AgentResult[] {
  return [...agents].sort(
    (a, b) => Number(b.found) - Number(a.found) || a.label.localeCompare(b.label),
  );
}

function targetStatus(hasConfig: boolean, serverCount: number): PickerTargetStatus {
  if (!hasConfig) return 'config-missing';
  return serverCount > 0 ? 'has-servers' : 'empty-config';
}

export function getPickerTargets(scanResult: ScanResult): PickerTarget[] {
  const targets: PickerTarget[] = sortAgents(scanResult.agents).map((agent) => {
    const serverCount = countServers(agent.configs);
    return {
      id: agent.id,
      label: agent.label,
      serverCount,
      status: targetStatus(agent.found && agent.configs.length > 0, serverCount),
    };
  });
  if (scanResult.projectConfigs.length > 0) {
    const serverCount = countServers(scanResult.projectConfigs);
    targets.push({
      id: PROJECT_TARGET,
      label: 'Project config',
      serverCount,
      status: targetStatus(true, serverCount),
      isProject: true,
    });
  }
  return targets;
}

/** What `/mcp` without an agent shows. */
export function getDefaultTargetId(scanResult: ScanResult): string | undefined {
  const agents = sortAgents(scanResult.agents);
  const project = scanResult.projectConfigs;
  return (
    agents.find((a) => countServers(a.configs) > 0)?.id ??
    (countServers(project) > 0 ? PROJECT_TARGET : undefined) ??
    agents[0]?.id ??
    (project.length > 0 ? PROJECT_TARGET : undefined)
  );
}
