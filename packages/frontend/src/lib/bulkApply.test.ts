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
  it('sends pending operations in one request and keeps each result', async () => {
    const results = [{ ok: true }, { ok: false, error: 'boom' }];
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
      json(200, { operationId: 'x', results }),
    );
    vi.stubGlobal('fetch', fetch);
    const plan = planBulkApply(
      [input('one'), input('two')],
      [target('a', [existing('two')]), target('b', [existing('two')])],
      'skip',
    );

    const result = await applyBulkPlan(plan);

    expect(fetch).toHaveBeenCalledTimes(1);
    const { items } = JSON.parse(String(fetch.mock.calls[0][1].body)) as {
      items: { server: { name: string }; expectedLastModified: string }[];
    };
    expect(items.map((item) => item.server.name)).toEqual(['one', 'one']);
    expect(items[0].expectedLastModified).toBe('t0');
    expect(result).toMatchObject({ succeeded: 1, failed: 1 });
    expect(result.results[1].error).toBe('boom');
  });

  it('reports a conflict instead of writing some of the files', async () => {
    const conflict = json(409, { error: 'conflict', message: 'changed on disk' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(conflict));
    const plan = planBulkApply([input('one')], [target('a'), target('b')], 'skip');
    await expect(applyBulkPlan(plan)).rejects.toThrow('changed on disk');
  });
});
