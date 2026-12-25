import { describe, expect, it } from 'vitest';
import {
  DIALECTS,
  dialectCapabilities,
  type DialectId,
  type DialectOptions,
  type NormalizedServer,
} from './dialects.js';

const variants: [DialectId, DialectOptions][] = [
  ...(Object.keys(DIALECTS) as DialectId[]).map((id): [DialectId, DialectOptions] => [id, {}]),
  ['mcp-servers', { remoteUrlKey: 'serverUrl' }],
  ['mcp-servers', { remoteUrlKey: 'httpUrl' }],
];

const env = { API_KEY: 'k' };
const headers = { Authorization: 'Bearer t' };

/** Encodes a server into an entry and decodes it again. */
function roundtrip(id: DialectId, options: DialectOptions, server: NormalizedServer) {
  const dialect = DIALECTS[id];
  return dialect.decode(server.name, dialect.encode(server, undefined, options), {});
}

describe.each(variants)('%s %o capabilities', (id, options) => {
  const capabilities = dialectCapabilities(DIALECTS[id], options);
  const base = { name: 'srv', env, headers, enabled: true };

  it('declares what stdio servers keep', () => {
    const out = roundtrip(id, options, { ...base, transport: 'stdio', command: 'npx' });
    expect(out.transport).toBe('stdio');
    expect(out.env).toEqual(capabilities.stdio.env ? env : undefined);
    expect(out.headers).toEqual(capabilities.stdio.headers ? headers : undefined);
  });

  it('declares what remote servers keep', () => {
    const out = roundtrip(id, options, { ...base, transport: 'http', url: 'https://x.test/mcp' });
    expect(out.transport).toBe('http');
    expect(out.env).toEqual(capabilities.remote.env ? env : undefined);
    expect(out.headers).toEqual(capabilities.remote.headers ? headers : undefined);
  });

  it('declares how SSE is written', () => {
    const sse = (url: string) =>
      roundtrip(id, options, { ...base, transport: 'sse', url }).transport;
    const plain = () => sse('https://x.test/events');
    if (capabilities.sse === 'supported') {
      expect(plain()).toBe('sse');
    } else if (capabilities.sse === 'url-inferred') {
      expect(plain()).toBe('http');
      expect(sse('https://x.test/sse')).toBe('sse');
    } else {
      let result: string;
      try {
        result = sse('https://x.test/sse');
      } catch {
        result = 'refused';
      }
      expect(result).not.toBe('sse');
    }
  });
});

describe('fields the agent would reject', () => {
  const existing = { url: 'https://x.test', env, http_headers: headers, environment: env };
  const server: NormalizedServer = {
    name: 'srv',
    transport: 'http',
    url: 'https://x.test',
    enabled: true,
  };

  it('removes env from an existing remote codex or opencode entry', () => {
    expect(DIALECTS.codex.encode(server, existing, {})).not.toHaveProperty('env');
    expect(DIALECTS.opencode.encode(server, existing, {})).not.toHaveProperty('environment');
  });
});
