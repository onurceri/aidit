import { describe, expect, it } from 'vitest';
import type { AgentResult, ScanResult } from '../api/client';
import { getDefaultTargetId, getPickerTargets } from './mcpTargets';

const agent = (id: string, found: boolean, servers: number) =>
  ({
    id,
    label: id,
    found,
    configs: found ? [{ mcpServers: Array(servers).fill({}) }] : [],
  }) as unknown as AgentResult;

const scan = {
  agents: [agent('z-missing', false, 0), agent('b', true, 1), agent('a', true, 0)],
  projectConfigs: [],
} as unknown as ScanResult;

describe('MCP targets', () => {
  it('lists detected agents first', () => {
    expect(getPickerTargets(scan).map((t) => [t.id, t.status])).toEqual([
      ['a', 'empty-config'],
      ['b', 'has-servers'],
      ['z-missing', 'config-missing'],
    ]);
  });

  it('opens the first agent that has servers', () => {
    expect(getDefaultTargetId(scan)).toBe('b');
  });
});
