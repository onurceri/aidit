import { describe, expect, it } from 'vitest';
import type { DialectId, NormalizedServer } from '../scanner/dialects.js';
import { parseContent } from '../scanner/formats.js';
import { extractMcp } from '../scanner/mcpExtractor.js';
import type { ConfigFormat } from '../scanner/types.js';
import { validateConfig } from '../validation/index.js';
import { applyServerOperation, type ServerOperation } from './mcpMutations.js';

const run = (text: string, format: ConfigFormat, dialect: DialectId, operation: ServerOperation) =>
  applyServerOperation(text, format, dialect, {}, operation);
const local = (name: string): NormalizedServer => ({
  name,
  transport: 'stdio',
  command: 'npx',
  args: ['a'],
  enabled: true,
});
const remote = (name: string): NormalizedServer => ({
  name,
  transport: 'http',
  url: 'https://x.dev/mcp',
  enabled: true,
});

describe('TOML transport changes', () => {
  const other = '\n# other server\n[mcp_servers.other]\ncommand = "o" # keep\n';

  it('keeps comments when every key and a subtable are replaced', () => {
    const text = `# top\n[mcp_servers.gh]\n# why\ncommand = "npx"\n\n[mcp_servers.gh.env]\nT = "1"\n${other}`;
    const out = run(text, 'toml', 'codex', {
      op: 'upsert',
      server: { ...remote('gh'), env: {} },
    });
    expect(out).toBe(`# top\n[mcp_servers.gh]\n# why\nurl = "https://x.dev/mcp"\n${other}`);
  });

  it('keeps comments when a remote server with headers becomes local', () => {
    const text = `# top\n[mcp_servers.gh]\n\nurl = "https://x"\n\n[mcp_servers.gh.http_headers]\nX = "1"\n${other}`;
    const out = run(text, 'toml', 'codex', { op: 'upsert', server: local('gh') });
    expect(out).toContain('# top\n[mcp_servers.gh]\n\ncommand = "npx"\nargs = ["a"]\n');
    expect(out).toContain(other);
    expect(out).not.toContain('http_headers');
  });
});

describe('JSON neighbours', () => {
  const one = '    "one": { "command": "a", "args": ["x", "y"] }';
  const two = '    "two": {"url":"https://z"}';
  const wrap = (...entries: string[]) => `{\n  "mcpServers": {\n${entries.join(',\n')}\n  }\n}\n`;
  const added =
    '    "new": {\n      "command": "npx",\n      "args": [\n        "a"\n      ]\n    }';

  it('adds and deletes a server without touching the others', () => {
    const upsert = { op: 'upsert', server: local('new') } as const;
    const out = run(wrap(one, two), 'json', 'mcp-servers', upsert);
    expect(out).toBe(wrap(one, two, added));
    expect(run(out, 'json', 'mcp-servers', { op: 'delete', name: 'new' })).toBe(wrap(one, two));
    expect(run(out, 'json', 'mcp-servers', { op: 'delete', name: 'two' })).toBe(wrap(one, added));
    expect(run(out, 'json', 'mcp-servers', { op: 'delete', name: 'one' })).toBe(wrap(two, added));
  });

  it('leaves a line comment and a trailing comma with the server before', () => {
    const upsert = { op: 'upsert', server: local('new') } as const;
    expect(run(wrap(`${two} // mine`), 'jsonc', 'mcp-servers', upsert)).toBe(
      wrap(`${two}, // mine\n${added}`),
    );
    expect(run(wrap(`${two}, // mine`), 'jsonc', 'mcp-servers', upsert)).toBe(
      wrap(`${two}, // mine\n${added},`),
    );
  });

  it('adds to a one-line object, an empty one and a file without servers', () => {
    const upsert = { op: 'upsert', server: local('new') } as const;
    const line = '{"theme": [1,2], "mcpServers": {"two": {"url":"https://z"}}}';
    expect(run(line, 'json', 'mcp-servers', upsert)).toBe(
      '{"theme": [1,2], "mcpServers": {"two": {"url":"https://z"}, "new": {"command":"npx","args":["a"]}}}',
    );
    const missing = run('{\r\n  "theme": [1,2]\r\n}\r\n', 'json', 'mcp-servers', upsert);
    expect(missing).toMatch(/^\{\r\n {2}"theme": \[1,2\],\r\n {2}"mcpServers": \{\r\n {4}"new"/);
    expect(missing).not.toMatch(/[^\r]\n/);
    const empty = run('{"mcpServers": {}}', 'json', 'mcp-servers', upsert);
    expect(JSON.parse(empty)).toEqual({ mcpServers: { new: { command: 'npx', args: ['a'] } } });
  });

  it('edits lists item by item', () => {
    const items = ['one', 'two', 'three'].map((n) => `    { "name": "${n}", "command": "c" }`);
    const list = (entries: string[]) => `{\n  "mcpServers": [\n${entries.join(',\n')}\n  ]\n}\n`;
    const out = run(list(items), 'json', 'continue', { op: 'delete', name: 'two' });
    expect(out).toBe(list([items[0], items[2]]));
    const more = run(out, 'json', 'continue', { op: 'upsert', server: local('new') });
    expect(more.startsWith(`{\n  "mcpServers": [\n${items[0]},\n${items[2]},\n    {`)).toBe(true);
    expect(JSON.parse(more).mcpServers).toHaveLength(3);
  });
});

describe('transport changes', () => {
  const text = '{"mcpServers":{"gh":{"command":"npx","args":["-y"],"timeout":5}}}';

  it.each(['mcp-servers', 'zed', 'crush', 'vscode'] as const)('drops old args in %s', (dialect) => {
    const collection = { zed: 'context_servers', crush: 'mcp', vscode: 'servers' };
    const key = dialect === 'mcp-servers' ? 'mcpServers' : collection[dialect];
    const out = JSON.parse(
      run(text.replace('mcpServers', key), 'json', dialect, { op: 'upsert', server: remote('gh') }),
    );
    expect(out[key].gh).toMatchObject({ url: 'https://x.dev/mcp', timeout: 5 });
    expect(out[key].gh).not.toHaveProperty('args');
    expect(out[key].gh).not.toHaveProperty('command');
  });
});

describe('an empty list where an object belongs', () => {
  const upsert: ServerOperation = { op: 'upsert', server: local('new') };

  it('counts as no servers', () => {
    const text = '{"mcpServers": []}';
    expect(validateConfig(text, 'json', 'mcp-servers').valid).toBe(true);
    expect(extractMcp(JSON.parse(text), 'mcp-servers')).toMatchObject({
      dialect: 'mcp-servers',
      canAddServers: true,
      servers: [],
    });
  });

  it('becomes an object with the first server and keeps the rest of the file', () => {
    const text =
      '{\n  // mine\n  "theme": [1,2],\n  "mcpServers": [], // none\n  "z": {"a":1}\n}\n';
    const out = run(text, 'jsonc', 'mcp-servers', upsert);
    expect(out.startsWith('{\n  // mine\n  "theme": [1,2],\n  "mcpServers": {\n    "new": {')).toBe(
      true,
    );
    expect(out.endsWith('}, // none\n  "z": {"a":1}\n}\n')).toBe(true);
    expect(validateConfig(out, 'jsonc', 'mcp-servers').valid).toBe(true);
  });

  it('is replaced where it stands', () => {
    const vscode = run('{"mcp": {"servers": []}}', 'json', 'vscode', upsert);
    expect(JSON.parse(vscode)).toMatchObject({ mcp: { servers: { new: { command: 'npx' } } } });
    expect(JSON.parse(vscode)).not.toHaveProperty('servers');

    const toml = run('# top\nmcp_servers = []\n', 'toml', 'codex', upsert);
    expect(toml).toContain('# top\n');
    expect(toml).toContain('[mcp_servers.new]\ncommand = "npx"');

    const yaml = run('# top\nmcp_servers: []\nz: 1 # end\n', 'yaml', 'hermes', upsert);
    expect(yaml).toContain('# top\n');
    expect(yaml).toContain('z: 1 # end');
    expect(extractMcp(parseContent(yaml, 'yaml').parsed, 'hermes').servers).toHaveLength(1);
  });

  it('stays a list for tools that use one, and a filled list is never replaced', () => {
    const list = JSON.parse(run('{"mcpServers": []}', 'json', 'continue', upsert));
    expect(list.mcpServers).toHaveLength(1);
    expect(() => run('{"context_servers": [1]}', 'json', 'zed', upsert)).toThrow(
      /incompatible shape/,
    );
  });
});
