import { describe, expect, it } from 'vitest';
import { applyServerOperation } from './mcpMutations.js';
import { parseContent } from '../scanner/formats.js';
import { extractMcp } from '../scanner/mcpExtractor.js';

const stdio = {
  name: 'fs',
  transport: 'stdio' as const,
  command: 'npx',
  args: ['-y', 'fs-mcp'],
  env: {},
  enabled: true,
};

describe('applyServerOperation hardening', () => {
  it('refuses to overwrite incompatible collection shapes', () => {
    expect(() =>
      applyServerOperation(
        '{"mcpServers":"oops"}',
        'json',
        'mcp-servers',
        {},
        {
          op: 'upsert',
          server: stdio,
        },
      ),
    ).toThrow(/incompatible shape/);

    expect(() =>
      applyServerOperation(
        '{"servers":["x"]}',
        'json',
        'vscode',
        {},
        {
          op: 'upsert',
          server: stdio,
        },
      ),
    ).toThrow(/incompatible shape/);
  });

  it('refuses to overwrite invalid entries', () => {
    expect(() =>
      applyServerOperation(
        '{"mcpServers":{"fs":null}}',
        'json',
        'mcp-servers',
        {},
        {
          op: 'upsert',
          server: stdio,
        },
      ),
    ).toThrow(/incompatible entry/);

    expect(() =>
      applyServerOperation(
        '{"mcpServers":{"fs":null}}',
        'json',
        'mcp-servers',
        {},
        {
          op: 'delete',
          name: 'fs',
        },
      ),
    ).toThrow(/incompatible entry/);
  });

  it('renames and toggles disabled-list entries without losing the disabled state', () => {
    const original = JSON.stringify({
      mcpServers: { old: { command: 'old' } },
      disabledMcpServers: ['old'],
    });
    const renamed = applyServerOperation(
      original,
      'json',
      'mcp-servers',
      {},
      {
        op: 'upsert',
        originalName: 'old',
        server: { ...stdio, name: 'new', command: 'new', args: [] },
      },
    );
    const parsedRename = parseContent(renamed, 'json').parsed;
    expect(parsedRename).toEqual({
      mcpServers: { new: { command: 'new' } },
      disabledMcpServers: ['new'],
    });
    expect(extractMcp(parsedRename, 'mcp-servers').servers[0]).toMatchObject({
      name: 'new',
      enabled: false,
    });

    const toggled = applyServerOperation(
      renamed,
      'json',
      'mcp-servers',
      { toggle: true },
      { op: 'toggle', name: 'new', enabled: true },
    );
    expect(parseContent(toggled, 'json').parsed).toEqual({
      mcpServers: { new: { command: 'new' } },
    });
  });

  it('toggles legacy `enabled: false` fields as well as `disabled`', () => {
    const original = JSON.stringify({
      mcpServers: { a: { command: 'a', enabled: false } },
    });
    const enabled = applyServerOperation(
      original,
      'json',
      'mcp-servers',
      { toggle: true },
      { op: 'toggle', name: 'a', enabled: true },
    );
    expect(
      extractMcp(parseContent(enabled, 'json').parsed, 'mcp-servers').servers[0],
    ).toMatchObject({ enabled: true });

    const disabled = applyServerOperation(
      enabled,
      'json',
      'mcp-servers',
      { toggle: true },
      { op: 'toggle', name: 'a', enabled: false },
    );
    expect(
      extractMcp(parseContent(disabled, 'json').parsed, 'mcp-servers').servers[0],
    ).toMatchObject({ enabled: false });
  });

  it('syncs Continue requestOptions.headers while preserving other fields', () => {
    const original = [
      'mcpServers:',
      '  - name: docs',
      '    type: streamable-http',
      '    url: https://example.com/mcp',
      '    requestOptions:',
      '      useSSE: true',
      '      verifySsl: false',
      '      headers:',
      '        Authorization: old',
      '    customField: keep',
      '',
    ].join('\n');
    const next = applyServerOperation(
      original,
      'yaml',
      'continue',
      {},
      {
        op: 'upsert',
        originalName: 'docs',
        server: {
          name: 'docs',
          transport: 'http',
          url: 'https://example.com/mcp',
          headers: { Authorization: 'new' },
          enabled: true,
        },
      },
    );
    const parsed = parseContent(next, 'yaml').parsed;
    expect(parsed?.mcpServers).toEqual([
      {
        name: 'docs',
        type: 'streamable-http',
        url: 'https://example.com/mcp',
        customField: 'keep',
        requestOptions: {
          useSSE: true,
          verifySsl: false,
          headers: { Authorization: 'new' },
        },
      },
    ]);
    expect(extractMcp(parsed, 'continue').servers[0]).toMatchObject({
      headers: { Authorization: 'new' },
    });

    const cleared = applyServerOperation(
      next,
      'yaml',
      'continue',
      {},
      {
        op: 'upsert',
        originalName: 'docs',
        server: {
          name: 'docs',
          transport: 'http',
          url: 'https://example.com/mcp',
          headers: {},
          enabled: true,
        },
      },
    );
    const parsedCleared = parseContent(cleared, 'yaml').parsed;
    expect(parsedCleared?.mcpServers).toEqual([
      {
        name: 'docs',
        type: 'streamable-http',
        url: 'https://example.com/mcp',
        customField: 'keep',
        requestOptions: { useSSE: true, verifySsl: false },
      },
    ]);
  });

  it('preserves unrelated per-entry fields across dialects', () => {
    const vscode = applyServerOperation(
      JSON.stringify({
        servers: {
          remote: {
            type: 'http',
            url: 'https://old.example/mcp',
            headers: { Authorization: 'old' },
            env: { TOKEN: 'x' },
            custom: true,
          },
        },
      }),
      'json',
      'vscode',
      {},
      {
        op: 'upsert',
        originalName: 'remote',
        server: {
          name: 'remote',
          transport: 'http',
          url: 'https://new.example/mcp',
          enabled: true,
        },
      },
    );
    expect(parseContent(vscode, 'json').parsed?.servers).toEqual({
      remote: {
        type: 'http',
        url: 'https://new.example/mcp',
        headers: { Authorization: 'old' },
        env: { TOKEN: 'x' },
        custom: true,
      },
    });

    const zed = applyServerOperation(
      JSON.stringify({
        context_servers: {
          legacy: {
            command: { path: 'node', args: ['old.js'], env: { A: '1' }, keep: true },
            custom: 1,
          },
        },
      }),
      'json',
      'zed',
      {},
      {
        op: 'upsert',
        originalName: 'legacy',
        server: {
          name: 'legacy',
          transport: 'stdio',
          command: 'node',
          args: ['new.js'],
          env: { A: '2' },
          enabled: true,
        },
      },
    );
    expect(parseContent(zed, 'json').parsed?.context_servers).toEqual({
      legacy: {
        command: { path: 'node', args: ['new.js'], env: { A: '2' }, keep: true },
        custom: 1,
      },
    });
  });
});
