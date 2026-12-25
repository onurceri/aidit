import { describe, expect, it } from 'vitest';
import type { ConfigResult, McpServer, ScanResult } from '../api/client';
import { diagnosticId, getPortableServers, getTargetConfigs } from './targetConfigs';

function server(name: string, canEdit = true): McpServer {
  return {
    name,
    transport: 'stdio',
    command: 'npx',
    enabled: true,
    control: { canEdit },
  } as McpServer;
}

function config(path: string, servers: McpServer[] = []): ConfigResult {
  return {
    pathEntryId: 'e',
    absolutePath: path,
    scope: 'global',
    format: 'json',
    lastModified: 't',
    canAddServers: true,
    mcpServers: servers,
  } as ConfigResult;
}

function scan(partial: {
  agents?: { id: string; label: string; found: boolean; configs: ConfigResult[] }[];
  projectConfigs?: ConfigResult[];
}): ScanResult {
  return { agents: [], projectConfigs: [], ...partial } as unknown as ScanResult;
}

describe('getTargetConfigs', () => {
  it('returns nothing without a scan', () => {
    expect(getTargetConfigs(null)).toEqual([]);
  });

  it('sorts by label and path, deduplicates and includes project configs', () => {
    const shared = config('/b');
    const targets = getTargetConfigs(
      scan({
        agents: [
          { id: 'z', label: 'Zed', found: true, configs: [shared] },
          { id: 'c', label: 'Claude', found: true, configs: [config('/c2'), config('/c1')] },
          { id: 'n', label: 'None', found: false, configs: [] },
        ],
        projectConfigs: [shared, config('/p')],
      }),
    );
    expect(targets.map((t) => [t.label, t.absolutePath])).toEqual([
      ['Claude', '/c1'],
      ['Claude', '/c2'],
      ['Project config', '/p'],
      ['Zed', '/b'],
    ]);
    expect(targets[3].agentId).toBe('z');
    expect(diagnosticId(targets[0], 'srv')).toBe('e::/c1::srv');
  });
});

describe('getPortableServers', () => {
  it('omits servers that cannot be edited and sorts by name', () => {
    const targets = getTargetConfigs(
      scan({ projectConfigs: [config('/p', [server('b'), server('locked', false), server('a')])] }),
    );
    expect(getPortableServers(targets).map((s) => s.key)).toEqual(['e::/p::a', 'e::/p::b']);
  });
});
