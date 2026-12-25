import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpServer, ServerInput } from '../api/client';
import { applyBulkPlan, pendingCount, planBulkApply } from './bulkApply';
import type { TargetConfig } from './targetConfigs';

function input(name: string, command = 'npx'): ServerInput {
  return { name, transport: 'stdio', command, args: [], env: {}, enabled: true };
}

function existing(name: string, command = 'npx'): McpServer {
  return { ...input(name, command), control: { canEdit: true } } as McpServer;
}

function target(key: string, servers: McpServer[] = [], canAddServers = true): TargetConfig {
  return {
    key,
    pathEntryId: key,
    absolutePath: `/cfg/${key}`,
    label: key,
    agentId: null,
    scope: 'global',
    format: 'json',
    lastModified: 't0',
    canAddServers,
    servers,
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('planBulkApply', () => {
  const config = target('a', [existing('same'), existing('differs', 'uvx')]);
  const servers = [input('same'), input('differs'), input('new'), input('  ')];

  it('classifies each server, skipping conflicts by default', () => {
    const plan = planBulkApply(servers, [config, target('ro', [], false)], 'skip');
    expect(plan.operations.map((op) => [op.server.name, op.action])).toEqual([
      ['same', 'skip-unchanged'],
      ['differs', 'skip-conflict'],
      ['new', 'add'],
    ]);
    expect(plan.conflicts).toHaveLength(1);
    expect(pendingCount(plan)).toBe(1);
  });

  it('overwrites conflicts when asked', () => {
    const plan = planBulkApply(servers, [config], 'overwrite');
    expect(plan.overwrite.map((op) => op.server.name)).toEqual(['differs']);
    expect(pendingCount(plan)).toBe(2);
  });
});

describe('applyBulkPlan', () => {
  it('chains lastModified per target and writes only pending operations', async () => {
    let n = 0;
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
      json(200, { lastModified: `t${++n}` }),
    );
    vi.stubGlobal('fetch', fetch);
    const plan = planBulkApply(
      [input('one'), input('two')],
      [target('a', [existing('two')])],
      'skip',
    );
    plan.operations.push({ ...plan.operations[0], server: input('three') });

    const result = await applyBulkPlan(plan);

    expect(result).toMatchObject({ succeeded: 2, failed: 0 });
    const sent = fetch.mock.calls.map(([, init]) => String(init.body));
    expect(sent[0]).toContain('t0');
    expect(sent[1]).toContain('t1');
  });

  it('stops a target after a conflict but keeps going elsewhere', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(409, { error: 'conflict', message: 'changed on disk' }))
      .mockResolvedValueOnce(json(200, { lastModified: 't1' }))
      .mockResolvedValueOnce(json(500, { error: 'x', message: 'boom' }));
    vi.stubGlobal('fetch', fetch);
    const plan = planBulkApply([input('one'), input('two')], [target('a'), target('b')], 'skip');

    const result = await applyBulkPlan(plan);

    expect(fetch).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ succeeded: 1, failed: 3 });
    expect(result.results[1].error).toBe('Skipped after conflict on this target: changed on disk');
    expect(result.results[3].error).toBe('boom');
  });
});
