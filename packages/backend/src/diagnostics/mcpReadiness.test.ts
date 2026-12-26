import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkServerReadiness,
  checkServersReadiness,
  parseReadinessRequest,
  type DiagnosticServerInput,
  type ReadinessOptions,
} from './mcpReadiness.js';

function server(overrides: Partial<DiagnosticServerInput> = {}): DiagnosticServerInput {
  return {
    id: 's1',
    name: 'demo',
    transport: 'stdio',
    command: 'node',
    args: [],
    env: {},
    headers: {},
    enabled: true,
    ...overrides,
  };
}

function binary(): { dir: string; options: ReadinessOptions } {
  const dir = mkdtempSync(join(tmpdir(), 'aidit-diag-'));
  const file = join(dir, 'demo-mcp');
  writeFileSync(file, '#!/bin/sh\nexit 0\n');
  chmodSync(file, 0o755);
  return { dir, options: { env: {}, pathEnv: dir } };
}

const cleanupDirs: string[] = [];
afterEach(() => {
  for (const dir of cleanupDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('checkServerReadiness command checks', () => {
  it('finds an executable on PATH without running it', () => {
    const { dir, options } = binary();
    cleanupDirs.push(dir);
    const result = checkServerReadiness(server({ command: 'demo-mcp' }), options);
    expect(result.status).toBe('ok');
    expect(result.checks.find((c) => c.id === 'command')).toMatchObject({
      status: 'ok',
      details: [join(dir, 'demo-mcp')],
    });
  });

  it('reports a missing command on PATH', () => {
    const { dir, options } = binary();
    cleanupDirs.push(dir);
    const result = checkServerReadiness(server({ command: 'not-installed' }), options);
    expect(result.status).toBe('error');
    expect(result.checks.find((c) => c.id === 'command')?.message).toContain('not found on PATH');
  });

  it('distinguishes a non-executable file from a missing one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aidit-diag-'));
    cleanupDirs.push(dir);
    const file = join(dir, 'noexec-mcp');
    writeFileSync(file, 'not executable');
    chmodSync(file, 0o644);
    const result = checkServerReadiness(server({ command: 'noexec-mcp' }), {
      env: {},
      pathEnv: dir,
    });
    const check = result.checks.find((c) => c.id === 'command');
    expect(check?.status).toBe('error');
    expect(check?.message).toContain('not executable');
  });

  it('reports missing stdio command as an error', () => {
    const result = checkServerReadiness(server({ command: '   ' }), { env: {} });
    expect(result.status).toBe('error');
    expect(result.checks.find((c) => c.id === 'command')?.message).toContain('No command');
  });

  it('warns about relative command paths instead of probing cwd', () => {
    const result = checkServerReadiness(server({ command: './bin/mcp' }), { env: {} });
    expect(result.checks.find((c) => c.id === 'command')?.status).toBe('warn');
  });
});

describe('checkServerReadiness env checks', () => {
  it('treats an empty value as information, and as a warning when the name suggests a key', () => {
    const check = (env: Record<string, string>, args: string[] = []) => {
      const result = checkServerReadiness(server({ command: '/usr/bin/node', args, env }), {
        env: {},
        probeFile: () => 'executable',
      });
      return { status: result.status, env: result.checks.find((c) => c.id === 'env') };
    };

    const plain = check({ USE_CASE_BROWSER: '', KEY_PATH: '  ' });
    expect(plain.status).toBe('ok');
    expect(plain.env?.status).toBe('skipped');
    expect(plain.env?.message).toBe('2 variables left empty');

    const key = check({ API_KEY: '', USE_CASE_BROWSER: '' });
    expect(key.status).toBe('warn');
    expect(key.env?.message).toBe('1 key left empty, possibly forgotten');
    expect(key.env?.details).toEqual([
      'API_KEY: empty, may have been forgotten',
      'USE_CASE_BROWSER: left empty',
    ]);

    const referenced = check({ MODE: '' }, ['$MODE']);
    expect(referenced.status).toBe('error');
    expect(referenced.env?.details).toEqual(['MODE: referenced by args[0]']);
  });

  it('reports empty and placeholder env values without echoing other values', () => {
    const result = checkServerReadiness(
      server({
        command: 'node',
        env: {
          EMPTY_TOKEN: '',
          PLACEHOLDER_TOKEN: 'your-token-here',
          REAL_SECRET: 'super-secret-value',
        },
      }),
      { env: {}, probeFile: () => 'executable' },
    );
    const env = result.checks.find((c) => c.id === 'env');
    expect(env?.status).toBe('error');
    expect(env?.details?.join(' ')).toContain('EMPTY_TOKEN');
    expect(env?.details?.join(' ')).toContain('PLACEHOLDER_TOKEN');
    expect(JSON.stringify(result)).not.toContain('super-secret-value');
  });

  it('resolves references from process env or sibling server env', () => {
    const result = checkServerReadiness(
      server({
        env: { API_KEY: '${API_KEY}', TOKEN: '${SHARED_TOKEN}', SHARED_TOKEN: 'sibling-value' },
        args: ['--token', '${CLI_TOKEN}'],
      }),
      {
        env: { API_KEY: 'abc', CLI_TOKEN: 'def' },
        probeFile: () => 'executable',
      },
    );
    expect(result.checks.find((c) => c.id === 'env')?.status).toBe('ok');

    const unresolved = checkServerReadiness(server({ args: ['--token', '${MISSING_TOKEN}'] }), {
      env: {},
      probeFile: () => 'executable',
    });
    const env = unresolved.checks.find((c) => c.id === 'env');
    expect(env?.status).toBe('error');
    expect(env?.details?.join(' ')).toContain('MISSING_TOKEN');
    expect(env?.details?.join(' ')).toContain('args[1]');
  });

  it('does not treat a self-referencing env key as resolved', () => {
    const result = checkServerReadiness(server({ env: { GITHUB_TOKEN: '${GITHUB_TOKEN}' } }), {
      env: {},
      probeFile: () => 'executable',
    });
    expect(result.checks.find((c) => c.id === 'env')?.status).toBe('error');
  });
});

describe('checkServerReadiness url checks', () => {
  it('accepts a valid https URL offline', () => {
    const result = checkServerReadiness(
      server({ transport: 'http', command: undefined, url: 'https://mcp.example.com/mcp' }),
      { env: {} },
    );
    expect(result.status).toBe('ok');
    expect(result.checks.find((c) => c.id === 'url')?.message).toContain('mcp.example.com');
  });

  it('says that secret:// references were not verified, without repeating them', () => {
    const result = checkServerReadiness(
      server({
        transport: 'http',
        command: undefined,
        url: 'https://mcp.example.com/mcp',
        env: { A_KEY: 'secret://team/NAME' },
        headers: { Authorization: 'Bearer secret://NAME' },
      }),
      { env: {} },
    );
    expect(result.status).toBe('warn');
    expect(result.checks.find((c) => c.id === 'reference')).toMatchObject({
      status: 'warn',
      details: ['env.A_KEY', 'headers.Authorization'],
    });
    expect(JSON.stringify(result)).not.toContain('NAME');
  });

  it('does not warn about a key in the URL when it is a secret:// reference', () => {
    const check = (url: string) =>
      checkServerReadiness(server({ transport: 'http', command: undefined, url }), {
        env: {},
      }).checks.find((c) => c.id === 'url')?.status;
    expect(check('https://x.dev/mcp?api_key=secret://NAME')).toBe('ok');
    expect(check('https://x.dev/mcp?api_key=secret%3A%2F%2FNAME')).toBe('ok');
    expect(check('https://u:secret%3A%2F%2FNAME@x.dev/mcp')).toBe('ok');
    expect(check('https://x.dev/mcp?api_key=secret://NAME&token=plain')).toBe('warn');
    expect(check('https://x.dev/mcp?api_key=secret://NAME%20plain')).toBe('warn');
  });

  it('rejects malformed URLs and unsupported protocols', () => {
    const malformed = checkServerReadiness(
      server({ transport: 'sse', command: undefined, url: 'not a url' }),
      { env: {} },
    );
    expect(malformed.checks.find((c) => c.id === 'url')?.status).toBe('error');

    const fileUrl = checkServerReadiness(
      server({ transport: 'http', command: undefined, url: 'file:///tmp/socket' }),
      { env: {} },
    );
    expect(fileUrl.checks.find((c) => c.id === 'url')?.message).toContain('unsupported protocol');
  });

  it('warns about embedded credentials and secret-looking query params without leaking values', () => {
    const result = checkServerReadiness(
      server({
        transport: 'http',
        command: undefined,
        url: 'https://user:pass@example.com/mcp?token=supersecret&mode=fast',
      }),
      { env: {} },
    );
    const check = result.checks.find((c) => c.id === 'url');
    expect(check?.status).toBe('warn');
    expect(check?.details?.join(' ')).toContain('credentials');
    expect(check?.details?.join(' ')).toContain('token');
    expect(JSON.stringify(result)).not.toContain('supersecret');
    expect(JSON.stringify(result)).not.toContain('pass');
  });

  it('warns about unresolved env references in URLs', () => {
    const result = checkServerReadiness(
      server({ transport: 'http', command: undefined, url: 'https://${MCP_HOST}/mcp' }),
      { env: {} },
    );
    expect(result.checks.find((c) => c.id === 'url')?.status).toBe('warn');
    expect(result.checks.find((c) => c.id === 'env')?.status).toBe('error');
  });

  it('warns for non-local plain http but allows localhost', () => {
    const publicHttp = checkServerReadiness(
      server({ transport: 'http', command: undefined, url: 'http://example.com/mcp' }),
      { env: {} },
    );
    expect(publicHttp.checks.find((c) => c.id === 'url')?.status).toBe('warn');

    const localHttp = checkServerReadiness(
      server({ transport: 'http', command: undefined, url: 'http://localhost:8080/mcp' }),
      { env: {} },
    );
    expect(localHttp.status).toBe('ok');
  });
});

describe('checkServersReadiness and parsing', () => {
  it('skips managed/built-in servers without command or URL', () => {
    const result = checkServerReadiness(
      server({ transport: 'unknown', command: undefined, url: undefined }),
      { env: {} },
    );
    expect(result.status).toBe('ok');
    expect(result.checks.find((c) => c.id === 'transport')?.status).toBe('skipped');
  });

  it('summarizes multiple servers', () => {
    const report = checkServersReadiness(
      [
        server({ id: 'a', command: 'node' }),
        server({ id: 'b', transport: 'http', command: undefined, url: 'https://example.com' }),
      ],
      { env: {}, probeFile: () => 'executable' },
    );
    expect(report.offline).toBe(true);
    expect(report.summary).toEqual({ total: 2, ok: 2, warn: 0, error: 0 });
    expect(report.servers.map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('validates request bodies and sanitizes fields', () => {
    expect(parseReadinessRequest(null).error).toBeTruthy();
    expect(parseReadinessRequest({ servers: 'nope' }).error).toBeTruthy();
    expect(parseReadinessRequest({ servers: [{}] }).error).toBeTruthy();

    const parsed = parseReadinessRequest({
      servers: [
        {
          id: 'x',
          name: 'demo',
          transport: 'stdio',
          command: 42,
          args: ['a', 1],
          env: { TOKEN: '${TOKEN}', BAD: 5 },
          headers: { Authorization: 'Bearer x' },
          enabled: false,
        },
      ],
    });
    expect(parsed.error).toBeUndefined();
    expect(parsed.servers?.[0]).toMatchObject({
      id: 'x',
      name: 'demo',
      command: undefined,
      args: ['a'],
      env: { TOKEN: '${TOKEN}' },
      headers: { Authorization: 'Bearer x' },
      enabled: false,
    });
  });
});
