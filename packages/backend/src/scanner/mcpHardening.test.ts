import { describe, expect, it } from 'vitest';
import { extractMcp } from './mcpExtractor.js';
import { validateConfig } from '../validation/validator.js';

describe('extractMcp hardening', () => {
  it('rejects non-object roots and malformed collections without offering edits', () => {
    expect(extractMcp(null, 'mcp-servers')).toEqual({
      dialect: null,
      canAddServers: false,
      canToggleServers: false,
      capabilities: null,
      servers: [],
    });
    expect(extractMcp({ mcpServers: 'oops' }, 'mcp-servers')).toMatchObject({
      dialect: 'mcp-servers',
      canAddServers: false,
      servers: [],
    });
    expect(extractMcp({ servers: ['x'] }, 'vscode')).toMatchObject({
      dialect: 'vscode',
      canAddServers: false,
      servers: [],
    });
  });

  it('skips malformed and unnamed entries', () => {
    const record = extractMcp(
      {
        mcpServers: {
          good: { command: 'ok' },
          badNull: null,
          badArray: [],
        },
      },
      'mcp-servers',
    );
    expect(record.servers.map((s) => s.name)).toEqual(['good']);

    const list = extractMcp(
      {
        mcpServers: [
          null,
          { command: 'unnamed' },
          { name: '', command: 'empty' },
          { name: 'first', command: 'a' },
          { name: 'first', command: 'duplicate' },
        ],
      },
      'continue',
    );
    expect(list.servers.map((s) => [s.name, s.command])).toEqual([['first', 'a']]);
  });

  it('keeps valid agent special cases working', () => {
    expect(
      extractMcp({ mcpServers: [{ name: 'sqlite', command: 'uvx' }] }, 'mcp-servers'),
    ).toMatchObject({ dialect: 'continue', servers: [{ name: 'sqlite' }] });
    expect(extractMcp({ mcp_servers: [{ name: 'vibe', command: 'x' }] }, 'codex')).toMatchObject({
      dialect: 'vibe',
      servers: [{ name: 'vibe' }],
    });
    expect(
      extractMcp({ mcp: { builtin: { enabled: true } } }, 'opencode').servers[0],
    ).toMatchObject({ name: 'builtin', control: { canEdit: false } });
  });
});

describe('validateConfig hardening', () => {
  it('rejects malformed collections and invalid entries', () => {
    expect(validateConfig('{"mcpServers":"oops"}', 'json').valid).toBe(false);
    expect(validateConfig('{"servers":["x"]}', 'json', 'vscode').valid).toBe(false);
    expect(validateConfig('{"mcpServers":{"good":{"command":"x"},"bad":null}}', 'json').valid).toBe(
      false,
    );
    expect(validateConfig('{"mcpServers":[null]}', 'json').valid).toBe(false);
    expect(validateConfig('{"mcpServers":[{"command":"x"}]}', 'json').valid).toBe(false);
    expect(
      validateConfig(
        '{"mcpServers":[{"name":"a","command":"x"},{"name":"a","command":"y"}]}',
        'json',
      ).valid,
    ).toBe(false);
    expect(
      validateConfig('{"mcpServers":{"x":{"command":"x"}},"disabledMcpServers":"x"}', 'json').valid,
    ).toBe(false);
  });

  it('still accepts valid special agent configs', () => {
    expect(validateConfig('{"mcp":{"builtin":{"enabled":true}}}', 'json', 'opencode').valid).toBe(
      true,
    );
    expect(
      validateConfig(
        '{"context_servers":{"ext":{"settings":{}},"legacy":{"command":{"path":"node"}}}}',
        'jsonc',
        'zed',
      ).valid,
    ).toBe(true);
    expect(
      validateConfig(
        '{"extensions":{"developer":{"type":"builtin","enabled":true}}}',
        'json',
        'goose',
      ).valid,
    ).toBe(true);
  });
});
