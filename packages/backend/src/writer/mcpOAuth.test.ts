import { describe, expect, it } from 'vitest';
import { applyServerOperation } from './mcpMutations.js';
import { parseContent } from '../scanner/formats.js';
import type { NormalizedServer } from '../scanner/dialects.js';
import { SafeWriteError } from './errors.js';

const remote = {
  name: 'remote',
  transport: 'http' as const,
  url: 'https://mcp.example.com/mcp',
  enabled: true,
};

function applyClaudeOAuth(oauth: unknown, transport: 'http' | 'sse' | 'stdio' = 'http') {
  return applyServerOperation(
    JSON.stringify({ mcpServers: {} }),
    'json',
    'mcp-servers',
    {},
    {
      op: 'upsert',
      server: {
        ...remote,
        transport,
        oauth: oauth as NormalizedServer['oauth'],
      },
    },
    'claude-code',
  );
}

function applyOpencodeOAuth(
  existing: Record<string, unknown>,
  oauth: unknown,
  agent: string | null = 'opencode',
) {
  return applyServerOperation(
    JSON.stringify({ mcp: { remote: existing } }),
    'json',
    'opencode',
    {},
    {
      op: 'upsert',
      originalName: 'remote',
      server: {
        ...remote,
        oauth: oauth as NormalizedServer['oauth'],
      },
    },
    agent,
  );
}

function parsedEntry(content: string, path: 'mcpServers' | 'mcp'): Record<string, unknown> {
  const parsed = parseContent(content, 'json').parsed as Record<string, Record<string, unknown>>;
  return parsed[path].remote as Record<string, unknown>;
}

function expectBadOAuth(fn: () => string, pattern: RegExp): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(SafeWriteError);
    expect((err as SafeWriteError).statusCode).toBe(400);
    expect((err as Error).message).toMatch(pattern);
    return;
  }
  throw new Error('Expected OAuth validation to fail');
}

describe('structured OAuth config', () => {
  it('writes Claude Code clientId and callbackPort and preserves existing entry fields', () => {
    const original = JSON.stringify({
      mcpServers: {
        remote: {
          type: 'http',
          url: 'https://old.example.com/mcp',
          oauth: { clientId: 'old', callbackPort: 1111, extra: 'keep' },
          customField: 'keep',
        },
      },
    });
    const next = applyServerOperation(
      original,
      'json',
      'mcp-servers',
      {},
      {
        op: 'upsert',
        originalName: 'remote',
        server: {
          ...remote,
          oauth: { clientId: 'new-client', callbackPort: 4321 },
        },
      },
      'claude-code',
    );
    expect(parsedEntry(next, 'mcpServers')).toMatchObject({
      type: 'http',
      url: remote.url,
      customField: 'keep',
      oauth: { clientId: 'new-client', callbackPort: 4321, extra: 'keep' },
    });

    const cleared = applyServerOperation(
      next,
      'json',
      'mcp-servers',
      {},
      {
        op: 'upsert',
        originalName: 'remote',
        server: {
          ...remote,
          oauth: { clientId: null, callbackPort: null },
        },
      },
      'claude-code',
    );
    expect(parsedEntry(cleared, 'mcpServers').oauth).toEqual({ extra: 'keep' });

    const removed = applyServerOperation(
      cleared,
      'json',
      'mcp-servers',
      {},
      {
        op: 'upsert',
        originalName: 'remote',
        server: { ...remote, oauth: null },
      },
      'claude-code',
    );
    expect(parsedEntry(removed, 'mcpServers')).not.toHaveProperty('oauth');
  });

  it('supports Claude Code SSE and rejects invalid or unsupported OAuth edits', () => {
    expect(parsedEntry(applyClaudeOAuth({ callbackPort: 1 }, 'sse'), 'mcpServers').oauth).toEqual({
      callbackPort: 1,
    });
    expect(parsedEntry(applyClaudeOAuth({ callbackPort: 65535 }), 'mcpServers').oauth).toEqual({
      callbackPort: 65535,
    });

    for (const port of [0, 65536, 1.5, -1, '4321', true]) {
      expectBadOAuth(() => applyClaudeOAuth({ callbackPort: port }), /callbackPort/);
    }
    expectBadOAuth(
      () => applyClaudeOAuth({ clientId: 'x', clientSecret: 'secret' }),
      /Unsupported Claude Code OAuth field/,
    );
    expectBadOAuth(() => applyClaudeOAuth({ clientId: 123 }), /clientId/);
    expectBadOAuth(() => applyClaudeOAuth(false), /oauth/);
    expectBadOAuth(() => applyClaudeOAuth({ clientId: 'x' }, 'stdio'), /HTTP\/SSE/);

    const unsupportedAgent = () =>
      applyServerOperation(
        JSON.stringify({ mcpServers: {} }),
        'json',
        'mcp-servers',
        {},
        {
          op: 'upsert',
          server: { ...remote, oauth: { clientId: 'x' } },
        },
        'cursor',
      );
    expectBadOAuth(unsupportedAgent, /only supported for Claude Code/);
  });

  it('writes opencode oauth false or object fields and preserves unknown OAuth fields', () => {
    const existing = {
      type: 'remote',
      url: 'https://old.example.com/mcp',
      oauth: { client_id: 'old', scope: 'old-scope', extra: 'keep' },
      customField: 'keep',
    };
    const updated = applyOpencodeOAuth(existing, {
      client_id: 'new-client',
      scope: 'openid profile',
    });
    expect(parsedEntry(updated, 'mcp')).toMatchObject({
      type: 'remote',
      url: remote.url,
      customField: 'keep',
      oauth: {
        client_id: 'new-client',
        scope: 'openid profile',
        extra: 'keep',
      },
    });

    const disabled = applyOpencodeOAuth(existing, false);
    expect(parsedEntry(disabled, 'mcp').oauth).toBe(false);

    const reenabled = applyOpencodeOAuth(
      { ...existing, oauth: false },
      { client_id: 'client', scope: null },
    );
    expect(parsedEntry(reenabled, 'mcp').oauth).toEqual({ client_id: 'client' });

    const removed = applyOpencodeOAuth(existing, null);
    expect(parsedEntry(removed, 'mcp')).not.toHaveProperty('oauth');

    // Omitting the oauth field never copies over or removes existing OAuth config.
    const untouched = applyServerOperation(
      JSON.stringify({ mcp: { remote: existing } }),
      'json',
      'opencode',
      {},
      {
        op: 'upsert',
        originalName: 'remote',
        server: { ...remote, url: 'https://new.example.com/mcp' },
      },
      'opencode',
    );
    expect(parsedEntry(untouched, 'mcp')).toMatchObject({
      url: 'https://new.example.com/mcp',
      oauth: existing.oauth,
      customField: 'keep',
    });
  });

  it('rejects malformed or unsupported opencode OAuth edits', () => {
    expectBadOAuth(
      () => applyOpencodeOAuth({ type: 'remote' }, { clientSecret: 'secret' }),
      /Unsupported opencode OAuth field/,
    );
    expectBadOAuth(
      () => applyOpencodeOAuth({ type: 'remote' }, { scope: 42 }),
      /scope must be a string/,
    );
    expectBadOAuth(() => applyOpencodeOAuth({ type: 'remote' }, 'false'), /oauth/);

    const local = () =>
      applyServerOperation(
        JSON.stringify({ mcp: { remote: { type: 'local', command: ['node', 'x'] } } }),
        'json',
        'opencode',
        {},
        {
          op: 'upsert',
          originalName: 'remote',
          server: {
            name: 'remote',
            transport: 'stdio',
            command: 'node',
            args: ['x'],
            enabled: true,
            oauth: false,
          },
        },
        'opencode',
      );
    expectBadOAuth(local, /remote servers/);

    expectBadOAuth(
      () =>
        applyServerOperation(
          JSON.stringify({ mcp: {} }),
          'json',
          'opencode',
          {},
          {
            op: 'upsert',
            server: { ...remote, oauth: false },
          },
          'kilo-code',
        ),
      /only supported for Claude Code/,
    );
  });
});
