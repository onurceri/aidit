import { describe, expect, it } from 'vitest';
import type { ConfigResult, McpServer } from '../api/client';
import {
  compareServers,
  differingFields,
  getCopyLosses,
  groupCompared,
  serversEqual,
  shortNames,
  type FileOption,
} from './compare';

const server = (over: Partial<McpServer>) =>
  ({ name: 's', transport: 'http', args: [], enabled: true, ...over }) as McpServer;

const target = (over: Partial<ConfigResult>) =>
  ({ canToggleServers: true, capabilities: null, ...over }) as ConfigResult;

const httpOnly = target({
  capabilities: {
    stdio: { env: true, headers: false },
    remote: { env: false, headers: true },
    sse: 'unsupported',
  },
});

const env = { A: '1' };
const headers = { B: '2' };

describe('getCopyLosses', () => {
  it('follows the capabilities of the target', () => {
    expect(getCopyLosses(server({ env, headers }), httpOnly)).toEqual(['environment variables']);
    expect(getCopyLosses(server({ transport: 'stdio', env, headers }), httpOnly)).toEqual([
      'HTTP headers',
    ]);
    expect(getCopyLosses(server({ transport: 'sse' }), httpOnly)).toEqual([
      'SSE transport (destination only supports HTTP)',
    ]);
  });

  it('accepts only /sse URLs when the transport is inferred', () => {
    const inferred = target({
      capabilities: { ...httpOnly.capabilities!, sse: 'url-inferred' },
    });
    expect(getCopyLosses(server({ transport: 'sse', url: 'https://x/sse' }), inferred)).toEqual([]);
    expect(getCopyLosses(server({ transport: 'sse', url: 'https://x/e' }), inferred)).toHaveLength(
      1,
    );
  });

  it('reports a lost disabled state, and nothing else without a dialect', () => {
    expect(
      getCopyLosses(server({ env, headers, enabled: false }), target({ canToggleServers: false })),
    ).toEqual(['disabled state']);
  });
});

describe('compareServers', () => {
  it('pairs servers by name, in order', () => {
    const rows = compareServers(
      [server({ name: 'b' })],
      [server({ name: 'a' }), server({ name: 'b' })],
    );
    expect(rows.map((r) => [r.name, !!r.left, !!r.right])).toEqual([
      ['a', false, true],
      ['b', true, true],
    ]);
  });

  it('ignores the order of env keys', () => {
    expect(
      serversEqual(server({ env: { a: '1', b: '2' } }), server({ env: { b: '2', a: '1' } })),
    ).toBe(true);
    expect(serversEqual(server({ env }), server({}))).toBe(false);
  });
});

describe('groupCompared', () => {
  it('puts every server in exactly one group', () => {
    const groups = groupCompared(
      compareServers(
        [server({ name: 'a' }), server({ name: 'b' }), server({ name: 'c', url: 'x' })],
        [server({ name: 'b' }), server({ name: 'c', url: 'y' }), server({ name: 'd' })],
      ),
    );
    const names = Object.fromEntries(
      Object.entries(groups).map(([key, rows]) => [key, rows.map((row) => row.name)]),
    );
    expect(names).toEqual({ different: ['c'], onlyLeft: ['a'], onlyRight: ['d'], same: ['b'] });
  });
});

describe('differingFields', () => {
  it('names what differs', () => {
    expect(differingFields(server({ url: 'x', enabled: false }), server({ url: 'y' }))).toEqual([
      'URL',
      'enabled state',
    ]);
  });
});

describe('shortNames', () => {
  const file = (owner: string, scopeLabel: string, absolutePath: string) =>
    ({ owner, scopeLabel, config: { absolutePath } }) as FileOption;

  it('adds the scope or path only when needed', () => {
    const user = file('Claude Code', 'Global', '/a.json');
    expect(shortNames(user, file('Cursor', 'Global', '/b.json'))).toEqual([
      'Claude Code',
      'Cursor',
    ]);
    expect(shortNames(user, file('Claude Code', 'Project', '/b.json'))).toEqual([
      'Claude Code (Global)',
      'Claude Code (Project)',
    ]);
    expect(shortNames(user, file('Claude Code', 'Global', '/b.json'))).toEqual([
      '/a.json',
      '/b.json',
    ]);
  });
});
