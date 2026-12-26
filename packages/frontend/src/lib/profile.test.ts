import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createProfile,
  deleteStoredProfile,
  loadStoredProfiles,
  parseProfileJson,
  profileFingerprint,
  profileJson,
  profileToServerInput,
  redactProfile,
  saveStoredProfiles,
  uniqueEnvRefsInProfile,
  upsertStoredProfile,
  type McpProfile,
  type ProfileServer,
} from './profile';

// Fake credentials, shaped like real ones so that pattern matching applies.
const GH = 'ghp_abcdefgh12345678';
const SK = 'sk-abcdefghij1234567890';

function stdio(extra: Partial<ProfileServer>): ProfileServer {
  return { name: 's', transport: 'stdio', command: 'npx', enabled: true, ...extra };
}

function remote(extra: Partial<ProfileServer>): ProfileServer {
  return { name: 'r', transport: 'http', enabled: true, ...extra };
}

function redact(server: ProfileServer) {
  const result = createProfile({ name: 'p', servers: [server] });
  return { server: result.profile.servers[0], fields: result.redactedFields };
}

const envOf = (env: Record<string, string>) => redact(stdio({ env })).server.env;
const argsOf = (...args: string[]) => redact(stdio({ args })).server.args;
const urlOf = (url: string) => redact(remote({ url })).server.url;

describe('env and headers', () => {
  it('replaces values of sensitive keys with placeholders', () => {
    const { server, fields } = redact(stdio({ env: { API_KEY: 'abc', 'db-password': 'hunter2' } }));
    expect(server.env).toEqual({ API_KEY: '${API_KEY}', 'db-password': '${DB_PASSWORD}' });
    expect(fields).toEqual(['servers.s.env.API_KEY', 'servers.s.env.db-password']);
  });

  it('redacts provider keys, access tokens by other names and session ids', () => {
    const secrets = ['OPENAI_KEY', 'ANTHROPIC_KEY', 'BEARER', 'GITHUB_PAT', 'PAT', 'SOME_SESSION'];
    const env = Object.fromEntries(secrets.map((name) => [name, 'literal-value-9999']));
    expect(envOf(env)).toEqual(Object.fromEntries(secrets.map((name) => [name, `\${${name}}`])));
    const { server } = redact(remote({ headers: { 'X-Session-Id': 'literal-value-9999' } }));
    expect(server.headers).toEqual({ 'X-Session-Id': '${X_SESSION_ID}' });
  });

  it('keeps names that only look similar', () => {
    const env = { PATH: '/usr/bin', MONKEY: 'see', KEY_PATH: '/tmp/a.pem', PATTERN: 'x' };
    expect(envOf(env)).toEqual(env);
  });

  it('redacts headers', () => {
    const { server } = redact(
      remote({
        url: 'https://h/mcp',
        headers: { Authorization: 'Bearer abcdefgh123', 'X-Trace': GH, Accept: 'text/plain' },
      }),
    );
    expect(server.headers).toEqual({
      Authorization: '${AUTHORIZATION}',
      'X-Trace': '${X_TRACE}',
      Accept: 'text/plain',
    });
  });

  it('keeps environment references', () => {
    const env = {
      API_KEY: '${API_KEY}',
      TOKEN: '$TOKEN',
      SECRET: '${env:SECRET}',
      PASSWORD: '${input:db-password}',
      Authorization: 'Bearer ${MCP_TOKEN}',
      COOKIE: 'session=${SESSION}',
    };
    const { server, fields } = redact(stdio({ env }));
    expect(server.env).toEqual(env);
    expect(fields).toEqual([]);
  });

  it('does not mistake a literal containing a dollar sign or a default for a reference', () => {
    expect(envOf({ PASSWORD: 'pa$WORD123', API_KEY: '${API_KEY:-abc123}' })).toEqual({
      PASSWORD: '${PASSWORD}',
      API_KEY: '${API_KEY}',
    });
    expect(envOf({ API_KEY: `prefix-abc${'${SUFFIX}'}` })).toEqual({ API_KEY: '${API_KEY}' });
  });

  it('finds secrets in the middle of a value', () => {
    expect(
      envOf({ NOTE: `use ${GH} here`, FLAGS: `--key=${SK}`, OPTS: 'run API_KEY=abc now' }),
    ).toEqual({ NOTE: '${NOTE}', FLAGS: '--key=${KEY}', OPTS: 'run API_KEY=${API_KEY} now' });
  });

  it('removes credentials from URL values under ordinary keys', () => {
    expect(envOf({ DATABASE_URL: 'postgres://u:pw@db:5432/app' })).toEqual({
      DATABASE_URL: 'postgres://db:5432/app',
    });
  });

  it('leaves ordinary values alone', () => {
    const env = {
      NODE_ENV: 'production',
      WORKSPACE: '/home/me/task-management-12345',
      MODEL: 'sk-learn-pipeline-model',
      HOME_URL: 'https://example.com/docs?page=2&q=a%20b#install',
      DIR: '${HOME}/projects',
      LOG: 'level=debug,format=json',
    };
    expect(envOf(env)).toEqual(env);
  });
});

describe('args and command', () => {
  it('redacts the value of a sensitive flag in both forms', () => {
    expect(argsOf('--token', 'x', '--api-key=y', '--port', '80')).toEqual([
      '--token',
      '${TOKEN}',
      '--api-key=${API_KEY}',
      '--port',
      '80',
    ]);
  });

  it('keeps references passed to sensitive flags', () => {
    const args = ['--token', '${TOKEN}', '--api-key=${env:API_KEY}', '-e', 'API_KEY=${API_KEY}'];
    expect(argsOf(...args)).toEqual(args);
  });

  it('redacts KEY=secret assignments such as docker -e', () => {
    expect(argsOf('run', '-e', 'API_KEY=abc', '--env=DB_PASSWORD=pw', '-e', 'MODE=fast')).toEqual([
      'run',
      '-e',
      'API_KEY=${API_KEY}',
      '--env=DB_PASSWORD=${DB_PASSWORD}',
      '-e',
      'MODE=fast',
    ]);
  });

  it('redacts secret values of harmless flags', () => {
    expect(argsOf(`--config=${GH}`)).toEqual(['--config=${REDACTED}']);
  });

  it('redacts sensitive header arguments but not referenced ones', () => {
    expect(
      argsOf(
        '--header',
        'X-Api-Key: abc',
        '--header',
        'Authorization: Bearer abcdefgh123',
        '--header',
        'Authorization:${AUTH_HEADER}',
      ),
    ).toEqual([
      '--header',
      'X-Api-Key: ${X_API_KEY}',
      '--header',
      'Authorization: ${AUTHORIZATION}',
      '--header',
      'Authorization:${AUTH_HEADER}',
    ]);
  });

  it('removes URL credentials from connection strings', () => {
    expect(argsOf('postgresql://u:pw@localhost:5432/mydb', '--url=redis://:pw@cache')).toEqual([
      'postgresql://localhost:5432/mydb',
      '--url=redis://cache',
    ]);
  });

  it('redacts secrets inside a shell snippet', () => {
    expect(argsOf('-c', 'API_KEY=abc server --password "hunter2"')).toEqual([
      '-c',
      'API_KEY=${API_KEY} server --password "${PASSWORD}"',
    ]);
    expect(redact(stdio({ command: 'TOKEN=abc npx server' })).server.command).toBe(
      'TOKEN=${TOKEN} npx server',
    );
  });

  it('redacts the whole value of an assignment containing delimiters or spaces', () => {
    expect(argsOf('-e', 'PASSWORD=my pass word', 'API_KEY=a,b;c')).toEqual([
      '-e',
      'PASSWORD=${PASSWORD}',
      'API_KEY=${API_KEY}',
    ]);
    expect(argsOf('-c', 'run --password "my pass" --port 1')).toEqual([
      '-c',
      'run --password "${PASSWORD}" --port 1',
    ]);
  });

  it('leaves ordinary arguments alone', () => {
    const args = [
      '-y',
      '@modelcontextprotocol/server-filesystem',
      '/path/to/workspace',
      'git+ssh://git@github.com/org/repo.git',
      'https://unpkg.com/@scope/pkg',
      '-v',
      '/data:/data',
      '--level=debug',
    ];
    expect(argsOf(...args)).toEqual(args);
  });
});

describe('URLs', () => {
  it('removes userinfo and sensitive query and fragment parameters', () => {
    expect(urlOf('https://user:pw@h/mcp?api_key=abc&page=2#access_token=xyz')).toBe(
      'https://h/mcp?api_key=REDACTED&page=2#access_token=REDACTED',
    );
    expect(urlOf('https://h/mcp?key=abc&sig=def')).toBe('https://h/mcp?key=REDACTED&sig=REDACTED');
  });

  it('still redacts when the URL also contains a reference', () => {
    expect(urlOf('https://u:pw@${HOST}/mcp?token=abc&team=${TEAM}')).toBe(
      'https://${HOST}/mcp?token=REDACTED&team=${TEAM}',
    );
  });

  it('redacts secret-looking values under harmless keys and in the path', () => {
    expect(urlOf(`https://h/mcp?k=${GH}`)).toBe('https://h/mcp?k=REDACTED');
    expect(urlOf(`https://h/s/${SK}/sse`)).toBe('https://h/s/REDACTED/sse');
  });

  it('keeps referenced credentials and ordinary URLs unchanged', () => {
    for (const url of [
      'https://mcp.example.com/mcp',
      'https://${USER}:${PASS}@h/mcp?token=${TOKEN}',
      'http://[::1]:8080/sse?page=1',
      '${MCP_URL}',
      'not a url',
    ]) {
      expect(urlOf(url)).toBe(url);
    }
  });

  it('redacts URLs that start with a reference or have surrounding space', () => {
    expect(urlOf('${BASE_URL}/mcp?token=abc')).toBe('${BASE_URL}/mcp?token=REDACTED');
    expect(urlOf(' https://u:pw@h/x ')).toBe('https://h/x');
  });

  it('removes credentials from malformed URLs', () => {
    expect(urlOf('https://u:p#ss@h/x')).toBe('https://h/x');
    expect(urlOf('https://h/x?token=%E0%A4%A')).toBe('https://h/x?token=REDACTED');
  });
});

describe('import, preview, save and export', () => {
  const profile: McpProfile = {
    format: 'aidit-mcp-profile',
    version: 1,
    name: 'team',
    exportedAt: '2026-01-01T00:00:00.000Z',
    servers: [
      stdio({ args: ['--token', 'abc123secret'], env: { API_KEY: 'abc123secret' } }),
      remote({
        url: 'https://u:abc123secret@h/x?token=abc123secret',
        headers: { Authorization: 'abc123secret' },
      }),
    ],
  };

  const memory = new Map<string, string>();
  const stubStorage = () =>
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => memory.get(key) ?? null,
        setItem: (key: string, value: string) => memory.set(key, value),
      },
    });

  afterEach(() => {
    memory.clear();
    vi.unstubAllGlobals();
  });

  it('redacts on import', () => {
    const result = parseProfileJson(JSON.stringify(profile));
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toContain('abc123secret');
    if (result.ok) expect(result.warnings).toHaveLength(1);
  });

  it('redacts on preview and export, and is idempotent', () => {
    const once = redactProfile(profile);
    expect(JSON.stringify(once)).not.toContain('abc123secret');
    expect(redactProfile(once.profile).redactedFields).toEqual([]);
    expect(profileJson(profile)).not.toContain('abc123secret');
  });

  it('redacts before writing to storage and after reading tampered storage', () => {
    stubStorage();
    const stored = upsertStoredProfile([], profile);
    expect([...memory.values()].join()).not.toContain('abc123secret');
    expect(loadStoredProfiles().map((p) => p.id)).toEqual([stored[0].id]);

    saveStoredProfiles([{ ...stored[0], profile }]);
    expect([...memory.values()].join()).not.toContain('abc123secret');

    memory.set(
      'aidit.mcp-profiles.v1',
      JSON.stringify([{ id: 'x', updatedAt: 'now', profile }, null, { id: 1 }]),
    );
    expect(JSON.stringify(loadStoredProfiles())).not.toContain('abc123secret');
    expect(deleteStoredProfile(stored, stored[0].id)).toEqual([]);
  });

  it('survives unreadable storage', () => {
    stubStorage();
    memory.set('aidit.mcp-profiles.v1', '{');
    expect(loadStoredProfiles()).toEqual([]);
    vi.stubGlobal('window', {});
    expect(loadStoredProfiles()).toEqual([]);
  });

  it.each([
    ['{', 'Invalid JSON'],
    ['[]', 'must be a JSON object'],
    ['{"format":"x"}', 'Unsupported profile format'],
    ['{"format":"aidit-mcp-profile","version":2}', 'Unsupported profile version'],
    ['{"format":"aidit-mcp-profile","version":1,"name":"a","servers":[]}', 'at least one server'],
    [
      '{"format":"aidit-mcp-profile","version":1,"name":"a","servers":[{"name":"s","transport":"stdio","command":"x","env":{"A":1}}]}',
      'env.A must be a string',
    ],
    [
      '{"format":"aidit-mcp-profile","version":1,"name":"a","servers":[{"name":"s","transport":"http"}]}',
      'url is required',
    ],
  ])('rejects malformed input %s', (text, message) => {
    const result = parseProfileJson(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain(message);
  });

  it('drops prototype keys', () => {
    const result = parseProfileJson(
      '{"format":"aidit-mcp-profile","version":1,"name":"a","servers":[{"name":"s","transport":"stdio","command":"x","env":{"__proto__":"y","A":"b"}}]}',
    );
    expect(result.ok && result.profile.servers[0].env).toEqual({ A: 'b' });
  });

  it('validates creation input and deduplicates names', () => {
    expect(() => createProfile({ name: ' ', servers: [stdio({})] })).toThrow('name');
    expect(() => createProfile({ name: 'p', servers: [] })).toThrow('at least one');
    const result = createProfile({ name: 'p', servers: [stdio({}), stdio({ command: 'other' })] });
    expect(result.profile.servers).toHaveLength(1);
  });

  it('fingerprints independently of order and lists env references', () => {
    const a = stdio({ name: 'a', env: { X: '${X}', Y: '$Y' } });
    const b = remote({ name: 'b', url: 'https://${HOST}/x' });
    expect(profileFingerprint([a, b])).toBe(profileFingerprint([b, a]));
    expect(uniqueEnvRefsInProfile({ ...profile, servers: [a, b] })).toEqual(['HOST', 'X', 'Y']);
    expect(profileToServerInput(b)).toMatchObject({ url: 'https://${HOST}/x', headers: {} });
  });
});

describe('secret:// references', () => {
  const server = {
    name: 's',
    transport: 'http' as const,
    enabled: true,
    env: { API_KEY: 'secret://API_KEY', NOTE: 'secret://team/note' },
    headers: { Authorization: 'Bearer secret://team/API_KEY' },
    url: 'https://x.dev/mcp?token=secret://API_KEY&key=secret%3A%2F%2FAPI_KEY',
  };
  const stdio = {
    name: 'c',
    transport: 'stdio' as const,
    enabled: true,
    command: 'npx',
    args: ['--token', 'secret://T', '--api-key=secret://K', '-e', 'API_KEY=secret://K'],
  };

  it('survives create, export and import unchanged', () => {
    const created = createProfile({ name: 'p', servers: [server, stdio] });
    expect(created.redactedFields).toEqual([]);
    const parsed = parseProfileJson(profileJson(created.profile));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.redactedFields).toEqual([]);
    expect(parsed.profile.servers[0]).toMatchObject(server);
    expect(parsed.profile.servers[1]).toMatchObject(stdio);
  });

  it('does not let a key through that only looks like a reference', () => {
    for (const value of [`secret://${SK}`, 'secret://K hunter2', 'secret://', 'mysecret://K']) {
      const { profile } = createProfile({
        name: 'p',
        servers: [{ ...server, env: { API_KEY: value } }],
      });
      expect(profile.servers[0].env).toEqual({ API_KEY: '${API_KEY}' });
    }
  });
});
