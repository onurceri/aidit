import { describe, expect, it } from 'vitest';
import type { ConfigResult, McpServer, ScanResult } from '../api/client';
import {
  diskState,
  findConfig,
  rebaseSession,
  savedSession,
  type EditSession,
} from './editSession';

const server = (name: string) => ({ name }) as McpServer;

const config = (lastModified: string, names: string[] = ['a'], raw = '{}') =>
  ({
    pathEntryId: 'p',
    absolutePath: '/cfg',
    lastModified,
    raw,
    mcpServers: names.map(server),
  }) as ConfigResult;

const session = (kind: EditSession['kind'] = 'form'): EditSession => ({
  kind,
  agentId: 'x',
  config: config('t1'),
  server: kind === 'form' ? server('a') : null,
  revision: 0,
});

describe('edit session', () => {
  it('keeps the version it started from until rebased', () => {
    const open = session();
    expect(diskState(open, config('t1'))).toBe('current');
    expect(diskState(open, config('t2'))).toBe('changed');
    expect(diskState(open, null)).toBe('removed');
    expect(open.config.lastModified).toBe('t1');
  });

  it('follows the file, unless the edited server is gone', () => {
    expect(rebaseSession(session(), config('t2'))?.config.lastModified).toBe('t2');
    expect(rebaseSession(session(), config('t2', ['b']))).toBeNull();
    expect(rebaseSession(session('add'), config('t2', []))?.server).toBeNull();
  });

  it('ignores a scan that predates its own save', () => {
    const saved = savedSession(session('json'), config('t2', ['a'], 'new'));
    expect(saved.config).toMatchObject({ lastModified: 't2', raw: 'new' });
    expect(diskState(saved, config('t1'))).toBe('current');
    expect(diskState(saved, config('t2'))).toBe('current');
    expect(diskState(saved, config('t3'))).toBe('changed');
  });

  it('finds the file among agent and project configs', () => {
    const scan = { agents: [], projectConfigs: [config('t1')] } as unknown as ScanResult;
    expect(findConfig(scan, config('t9'))?.lastModified).toBe('t1');
    expect(findConfig(scan, { pathEntryId: 'p', absolutePath: '/other' })).toBeNull();
  });
});
