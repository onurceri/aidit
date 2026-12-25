import { describe, expect, it } from 'vitest';
import { parseContent, serializeContent, serializeContentDetailed } from './formats.js';
import { applyServerOperation, type ServerOperation } from '../writer/mcpMutations.js';
import { DIALECTS, resolveDialect, type DialectId, type NormalizedServer } from './dialects.js';

type Format = 'yaml' | 'toml';

const parsedOf = (text: string, format: Format): Record<string, unknown> => {
  const { parsed, error } = parseContent(text, format);
  expect(error).toBeNull();
  return parsed!;
};

/** Applies an operation and asserts that it was edited in place and reads back correctly. */
function apply(
  content: string,
  format: Format,
  dialect: DialectId,
  operation: ServerOperation,
): string {
  const output = applyServerOperation(content, format, dialect, {}, operation);
  // Re-running the same intent through the detailed API must not need the fallback.
  const detailed = serializeContentDetailed(content, parsedOf(output, format), format);
  expect(detailed.reemitted).toBe(false);
  return output;
}

const server = (name: string, extra: Partial<NormalizedServer> = {}): NormalizedServer => ({
  name,
  transport: 'stdio',
  command: 'npx',
  args: ['-y', 'pkg'],
  env: { TOKEN: 'x' },
  enabled: true,
  ...extra,
});

/** Edits a value in place and checks the result without going through a dialect. */
function edit(
  content: string,
  format: Format,
  change: (data: any) => void, // eslint-disable-line @typescript-eslint/no-explicit-any
): string {
  const next = structuredClone(parsedOf(content, format));
  change(next);
  const { text, reemitted } = serializeContentDetailed(content, next, format);
  expect(reemitted).toBe(false);
  expect(parsedOf(text, format)).toEqual(next);
  return text;
}

const CODEX = `# Codex config
model = "o3"   # default model
approval_policy = 'never'

# GitHub server
[mcp_servers.github]
command = "npx" # runner
args = [
  "-y", # yes
  "gh-mcp",
]

[profiles.fast]
model = "mini"

# env for github, far away
[mcp_servers.github.env]
TOKEN = "abc"   # secret

[ mcp_servers . "a.b" ]
url = "https://example.com/#frag"

# trailing notes
[history]
persistence = "none"
`;

describe('TOML editing', () => {
  it('adds a server without touching the rest of the file', () => {
    const out = apply(CODEX, 'toml', 'codex', { op: 'upsert', server: server('new') });
    const at = out.indexOf('[mcp_servers.new]');
    expect(at).toBeGreaterThan(0);
    const block = `[mcp_servers.new]
command = "npx"
args = ["-y", "pkg"]

[mcp_servers.new.env]
TOKEN = "x"

`;
    expect(out.replace(block, '')).toBe(CODEX);
  });

  it('changes only the values that differ', () => {
    const out = apply(CODEX, 'toml', 'codex', {
      op: 'upsert',
      server: server('github', {
        command: 'bunx',
        args: ['-y', 'gh-mcp'],
        env: { TOKEN: 'def' },
      }),
    });
    expect(out).toBe(CODEX.replace('"npx" # runner', '"bunx" # runner').replace('"abc"', '"def"'));
  });

  it('toggles by adding and removing one line', () => {
    const off = apply(CODEX, 'toml', 'codex', { op: 'toggle', name: 'github', enabled: false });
    expect(off).toBe(CODEX.replace('  "gh-mcp",\n]\n', '  "gh-mcp",\n]\nenabled = false\n'));
    expect(apply(off, 'toml', 'codex', { op: 'toggle', name: 'github', enabled: true })).toBe(
      CODEX,
    );
  });

  it('deletes a server including non-adjacent subtables, keeping neighbour comments', () => {
    const out = apply(CODEX, 'toml', 'codex', { op: 'delete', name: 'github' });
    expect(out).not.toContain('mcp_servers.github');
    expect(out).not.toContain('secret');
    for (const kept of ['# GitHub server', '# env for github, far away', '# trailing notes']) {
      expect(out).toContain(kept);
    }
    expect(out).toContain('[profiles.fast]\nmodel = "mini"\n');
    expect(out).toContain('[ mcp_servers . "a.b" ]');
  });

  it('renames quoted and spaced headers in place', () => {
    const out = apply(CODEX, 'toml', 'codex', {
      op: 'upsert',
      originalName: 'a.b',
      server: { name: 'c d', transport: 'http', url: 'https://example.com/#frag', enabled: true },
    });
    expect(out).toBe(CODEX.replace('"a.b" ]', '"c d" ]'));
    const renamed = apply(CODEX, 'toml', 'codex', {
      op: 'upsert',
      originalName: 'github',
      server: server('gh', { command: 'npx', args: ['-y', 'gh-mcp'], env: { TOKEN: 'abc' } }),
    });
    expect(renamed).toBe(CODEX.replaceAll('mcp_servers.github', 'mcp_servers.gh'));
  });

  it('keeps emptied collections present', () => {
    const src = '# top\n[mcp_servers.a]\ncommand = "a"\n';
    const out = apply(src, 'toml', 'codex', { op: 'delete', name: 'a' });
    expect(out).toContain('# top');
    expect(parsedOf(out, 'toml')).toEqual({ mcp_servers: {} });
  });

  const vibe = `# vibe
theme = "dark"

# first
[[mcp_servers]]
name = "a"
transport = "stdio"
command = "a" # keep a
[mcp_servers.env]
K = "1"

# second
[[mcp_servers]]
name = "b"
transport = "stdio"
command = "b"

# tail
[other]
x = 1
`;

  it('handles arrays of tables', () => {
    const changed = apply(vibe, 'toml', 'vibe', {
      op: 'upsert',
      server: server('b', { command: 'bb', args: [], env: {} }),
    });
    expect(changed).toBe(vibe.replace('command = "b"\n', 'command = "bb"\n'));

    const added = apply(vibe, 'toml', 'vibe', { op: 'upsert', server: server('c') });
    expect(added).toContain('[[mcp_servers]]\nname = "c"');
    expect(added.indexOf('name = "c"')).toBeLessThan(added.indexOf('# tail'));
    for (const chunk of vibe.split('\n\n')) expect(added).toContain(chunk);

    const removed = apply(vibe, 'toml', 'vibe', { op: 'delete', name: 'a' });
    expect(removed).not.toContain('keep a');
    expect(removed).not.toContain('K = "1"');
    expect(removed).toContain('# second\n[[mcp_servers]]\nname = "b"');

    const none = apply(removed, 'toml', 'vibe', { op: 'delete', name: 'b' });
    expect(parsedOf(none, 'toml').mcp_servers).toEqual([]);
    expect(none.indexOf('mcp_servers = []')).toBeLessThan(none.indexOf('[other]'));

    const again = apply(none, 'toml', 'vibe', { op: 'upsert', server: server('z') });
    expect(again).toContain('[[mcp_servers]]\nname = "z"');
    expect(again).not.toContain('mcp_servers = []');
  });

  it('edits inline tables and dotted keys', () => {
    const src = `# root
mcp_servers.a.command = "a" # dotted
mcp_servers.a.args = []
mcp_servers.b = { command = "b", env = { K = "v" } } # inline
x = 1
`;
    const out = edit(src, 'toml', (d) => {
      d.mcp_servers.a.command = 'aa';
      d.mcp_servers.a.enabled = false;
      d.mcp_servers.b.env.K = 'w';
    });
    expect(out).toBe(
      src
        .replace('"a" # dotted', '"aa" # dotted')
        .replace('args = []\n', 'args = []\nmcp_servers.a.enabled = false\n')
        .replace('K = "v"', 'K = "w"'),
    );
    const removed = apply(src, 'toml', 'codex', { op: 'delete', name: 'a' });
    expect(removed).toBe(
      '# root\nmcp_servers.b = { command = "b", env = { K = "v" } } # inline\nx = 1\n',
    );
    apply(src, 'toml', 'codex', { op: 'upsert', server: server('c') });
  });

  it('keeps new top-level keys out of tables', () => {
    const src = '# header\n\n# about t\n[t]\na = 1\n';
    const out = edit(src, 'toml', (d) => {
      d.disabledMcpServers = ['q'];
    });
    expect(out).toBe('# header\n\ndisabledMcpServers = ["q"]\n# about t\n[t]\na = 1\n');
  });

  it('ignores header-like text and # inside strings and arrays', () => {
    const src = `a = """
[mcp_servers.fake]
# not a comment \\""" still inside
"""
b = '''
[[mcp_servers]]
'''
c = [
  "[x] # y", # real
  [ "]" ],
]
d = "# [mcp_servers.z]"

[mcp_servers.real]
command = 'lit' # c
`;
    const out = edit(src, 'toml', (d) => {
      d.mcp_servers.real.command = 'other';
    });
    expect(out).toBe(src.replace("'lit'", "'other'"));
    apply(src, 'toml', 'codex', { op: 'delete', name: 'real' });
  });

  it('preserves CRLF, BOM and a missing trailing newline', () => {
    const src = '\uFEFF# c\r\n[mcp_servers.a]\r\ncommand = "a"';
    const out = apply(src, 'toml', 'codex', { op: 'upsert', server: server('b') });
    expect(out.startsWith(src)).toBe(true);
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
    const toggled = apply(src, 'toml', 'codex', { op: 'toggle', name: 'a', enabled: false });
    expect(toggled).toBe(`${src}\r\nenabled = false\r\n`);
  });

  it('turns a stdio server into a remote one', () => {
    const out = apply(CODEX, 'toml', 'codex', {
      op: 'upsert',
      server: { name: 'github', transport: 'http', url: 'https://h', env: {}, enabled: true },
    });
    expect(out).toContain('url = "https://h"');
    expect(out).toContain('# GitHub server');
    expect(out).toContain('[profiles.fast]');
  });
});

const GOOSE = `# Goose config
GOOSE_MODEL: gpt   # model


# extensions below
extensions:
  # built in
  developer:
    type: builtin
    enabled: true

  fetch:
    type: stdio
    cmd: uvx # runner
    args: [ mcp-server-fetch ]
    envs: {}
    enabled: true
    timeout:   300
# footer
`;

const HERMES = `model: "x"
mcp_servers:
    a:
        command: 'npx'
        args:
        - "-y"
        - a
    # about b
    b:
        url: https://b.example # remote
other: yes
`;

const CONTINUE = `name: assistant
# servers
mcpServers:
  # first
  - name: one
    command: npx # c1
    args:
      - "-y"
  # second
  - name: two
    command: uvx
rules:
  - be nice
`;

describe('YAML editing', () => {
  it('toggles a single Goose value byte for byte', () => {
    const out = apply(GOOSE, 'yaml', 'goose', { op: 'toggle', name: 'fetch', enabled: false });
    expect(out).toBe(
      GOOSE.replace('enabled: true\n    timeout:   300', 'enabled: false\n    timeout:   300'),
    );
  });

  it('adds, renames and deletes Goose extensions', () => {
    const added = apply(GOOSE, 'yaml', 'goose', { op: 'upsert', server: server('new') });
    const at = added.indexOf('  new:');
    expect(added.slice(0, at) + added.slice(added.indexOf('# footer'))).toBe(GOOSE);

    const renamed = apply(GOOSE, 'yaml', 'goose', {
      op: 'upsert',
      originalName: 'fetch',
      server: server('web', { command: 'uvx', args: ['mcp-server-fetch'], env: {} }),
    });
    expect(renamed).toContain('  web:\n    type: stdio\n    cmd: uvx # runner\n');
    expect(renamed).toContain('    timeout:   300');

    const removed = apply(GOOSE, 'yaml', 'goose', { op: 'delete', name: 'fetch' });
    expect(removed).toBe(GOOSE.slice(0, GOOSE.indexOf('  fetch:')) + '# footer\n');
    const empty = apply(removed, 'yaml', 'goose', { op: 'delete', name: 'developer' });
    expect(empty).toContain('extensions: {}\n  # built in\n');
    const refilled = apply(empty, 'yaml', 'goose', { op: 'upsert', server: server('n') });
    expect(refilled).toContain('# built in');
  });

  it('keeps four-space, non-indented-sequence style for Hermes', () => {
    const out = apply(HERMES, 'yaml', 'hermes', { op: 'upsert', server: server('c') });
    expect(out).toContain(
      '    c:\n        command: npx\n        args:\n        - -y\n        - pkg\n',
    );
    expect(out).toContain('other: yes\n');
    const removed = apply(HERMES, 'yaml', 'hermes', { op: 'delete', name: 'a' });
    expect(removed).toBe(
      'model: "x"\nmcp_servers:\n    # about b\n' + HERMES.slice(HERMES.indexOf('    b:')),
    );
  });

  it('keeps comments on the other Continue list items', () => {
    const changed = apply(CONTINUE, 'yaml', 'continue', {
      op: 'upsert',
      server: server('two', { command: 'bunx', args: undefined, env: undefined }),
    });
    expect(changed).toBe(CONTINUE.replace('uvx', 'bunx'));

    const added = apply(CONTINUE, 'yaml', 'continue', { op: 'upsert', server: server('three') });
    const at = added.indexOf('  - name: three');
    expect(added.slice(0, at) + added.slice(added.indexOf('rules:'))).toBe(CONTINUE);

    const removed = apply(CONTINUE, 'yaml', 'continue', { op: 'delete', name: 'one' });
    expect(removed).toBe(
      'name: assistant\n# servers\nmcpServers:\n  # first\n  # second\n  - name: two\n    command: uvx\nrules:\n  - be nice\n',
    );
    const empty = apply(removed, 'yaml', 'continue', { op: 'delete', name: 'two' });
    expect(empty).toContain('mcpServers: []');
    expect(empty).toContain('# second');
  });

  const anchored = `defaults: &d # shared
  type: stdio
  cmd: npx
  enabled: true
extensions:
  a: &a
    <<: *d
    name: a # own
  b: *a
  c: *d
`;

  it('does not change entries that alias the edited one', () => {
    const before = parsedOf(anchored, 'yaml') as { extensions: Record<string, unknown> };
    for (const name of ['a', 'b', 'c']) {
      for (const operation of [
        { op: 'toggle', name, enabled: false },
        { op: 'delete', name },
      ] as ServerOperation[]) {
        const out = apply(anchored, 'yaml', 'goose', operation);
        const after = parsedOf(out, 'yaml') as { extensions: Record<string, unknown> };
        for (const other of ['a', 'b', 'c'].filter((n) => n !== name)) {
          expect(after.extensions[other]).toEqual(before.extensions[other]);
        }
        expect(out).toContain('# shared');
      }
    }
  });

  it('keeps js-yaml semantics for values it would read differently', () => {
    const src = '# c\nextensions: {}\n';
    const out = apply(src, 'yaml', 'goose', {
      op: 'upsert',
      server: server('d', { args: ['2024-01-01', 'true', 'yes', '1_000'], env: { D: 'null' } }),
    });
    expect(out).toContain('# c\n');
  });

  it('appends to comment-only files and preserves CRLF and BOM', () => {
    const comment = apply('# only\n', 'yaml', 'goose', { op: 'upsert', server: server('a') });
    expect(comment.startsWith('# only\n')).toBe(true);
    const src = `\uFEFF${GOOSE.replace(/\n/g, '\r\n')}`;
    const out = apply(src, 'yaml', 'goose', { op: 'upsert', server: server('n') });
    expect(out.startsWith('\uFEFF# Goose')).toBe(true);
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
  });
});

describe('fallback', () => {
  it('returns unchanged text for a no-op', () => {
    expect(serializeContentDetailed(CODEX, parsedOf(CODEX, 'toml'), 'toml')).toEqual({
      text: CODEX,
      reemitted: false,
    });
  });

  it('re-emits, and says so, when an edit cannot be made in place', () => {
    const next = { mcp_servers: [{ name: 'x' }, { name: 'a' }] };
    const result = serializeContentDetailed('[[mcp_servers]]\nname = "a"\n', next, 'toml');
    expect(result.reemitted).toBe(true);
    expect(parsedOf(result.text, 'toml')).toEqual(next);
    const broken = serializeContentDetailed('a: [', { a: 1 }, 'yaml');
    expect(broken).toEqual({ text: 'a: 1\n', reemitted: true });
    expect(serializeContent('a: [', { a: 1 }, 'yaml')).toBe('a: 1\n');
  });
});

describe('property: any operation reads back as intended and keeps outside comments', () => {
  const fixtures: [string, Format, DialectId][] = [
    [CODEX, 'toml', 'codex'],
    [CODEX.replace(/\n/g, '\r\n'), 'toml', 'codex'],
    [
      '# k\nx = 1\nmcp_servers.a.command = "a"\nmcp_servers.a.env.K = "v"\nmcp_servers.b.url = "u"\n# end',
      'toml',
      'codex',
    ],
    ['# k\nmcp_servers = {}\n# t\n[t]\ny = 2\n', 'toml', 'codex'],
    [
      '[mcp_servers]\n# a\na = { command = "a", args = ["x"] }\n# b\n[mcp_servers.b]\ncommand = "b"\n[mcp_servers.b.env]\nK = "1"\n[mcp_servers.c.env]\nK = "2"\n',
      'toml',
      'codex',
    ],
    ['# v\n[[mcp_servers]]\nname = "a"\ncommand = "a"\nenv = { K = "v" }\n', 'toml', 'vibe'],
    [GOOSE, 'yaml', 'goose'],
    [HERMES, 'yaml', 'hermes'],
    [CONTINUE, 'yaml', 'continue'],
    ['# c\nmcpServers: [] # none\nz: 1\n', 'yaml', 'continue'],
    ['# c\nmcp_servers: {a: {command: a}, b: {command: b}} # flow\n', 'yaml', 'hermes'],
    [
      '- ignored: &x\n    command: x\n'.replace('- ignored', 'base') +
        'mcp_servers:\n  a: *x\n  b:\n    <<: *x\n    args: [q]\n',
      'yaml',
      'hermes',
    ],
    [
      '# c\nmcp_servers:\n  a:\n    command: |\n      run\n\n  b:\n    command: >-\n      x\n      y\n',
      'yaml',
      'hermes',
    ],
  ];

  const commentsOf = (text: string): string[] =>
    text.split(/\r?\n/).filter((line) => line.trim().startsWith('#'));

  it.each(fixtures.map((f, i) => [i, ...f] as const))(
    'fixture %i',
    (_i, content, format, dialectId) => {
      const data = parsedOf(content, format);
      const { dialect, path } = resolveDialect(data, dialectId)!;
      const collection = path.reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], data);
      const names = Array.isArray(collection)
        ? collection.map((entry) => (entry as { name: string }).name)
        : Object.keys((collection ?? {}) as object);
      const operations: ServerOperation[] = [{ op: 'upsert', server: server('added') }];
      for (const name of names) {
        operations.push({ op: 'delete', name });
        operations.push({ op: 'upsert', server: server(name) });
        operations.push({ op: 'upsert', originalName: name, server: server('renamed') });
        if (DIALECTS[dialect.id].setEnabled) {
          operations.push({ op: 'toggle', name, enabled: false });
        }
      }
      // Comments that sit between entries are never part of the edited one.
      const outside = commentsOf(content).filter((line) => !line.includes('not a comment'));
      for (const operation of operations) {
        const out = apply(content, format, dialectId, operation);
        for (const comment of outside) expect(out, JSON.stringify(operation)).toContain(comment);
      }
    },
  );
});
