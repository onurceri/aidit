import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { InstructionsResponse } from '../../../shared/instructions.js';

const { createServer } = await import('../server.js');
const { setSetting } = await import('../db/settings.js');
const { scan } = await import('../scanner/index.js');

let server: http.Server;
let home: string;
let project: string;
let outside: string;

type Body = Record<string, unknown>;

async function api(method: string, path: string, body?: Body) {
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as Body };
}

const list = async () =>
  (await api('GET', '/instructions')).body as unknown as InstructionsResponse;
const open = (id: string) => api('GET', `/instructions/file?id=${encodeURIComponent(id)}`);
const save = (id: string, content: string, expectedContentHash: unknown, extra: Body = {}) =>
  api('POST', '/instructions/file', { id, content, expectedContentHash, ...extra });

function put(path: string, content = `# ${path}\n`): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

const tempDir = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `aidit-${name}-`)));

beforeAll(async () => {
  ({ httpServer: server } = createServer());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(() => {
  server.close();
});
beforeEach(() => {
  // A fresh home for each test, so nothing ever has to be deleted from one.
  home = tempDir('home');
  process.env.HOME = home;
  project = tempDir('project');
  outside = tempDir('outside');
  setSetting('active_project_dir', project);
});

describe('listing instruction files', () => {
  it('returns nothing for an empty project and says what could be created', async () => {
    const result = await list();
    expect(result.files).toEqual([]);
    expect(result.limits).toEqual([]);
    expect(result.available.map((location) => location.id)).toEqual([
      'project:AGENTS.md',
      'project:CLAUDE.md',
      'global:codex',
      'global:claude',
    ]);
  });

  it('keeps files with the same name apart and leaves content out', async () => {
    put(join(project, 'AGENTS.md'), 'ROOT-CONTENT');
    put(join(project, 'packages/api/AGENTS.md'));
    const result = await list();
    expect(result.files.map((file) => file.id)).toEqual([
      'project:AGENTS.md',
      'project:packages/api/AGENTS.md',
    ]);
    expect(JSON.stringify(result)).not.toContain('ROOT-CONTENT');
  });

  it('skips dependency, build, hidden and linked folders', async () => {
    for (const folder of ['.git', 'node_modules/x', 'dist', '.cache']) {
      put(join(project, folder, 'AGENTS.md'));
    }
    put(join(outside, 'AGENTS.md'));
    symlinkSync(outside, join(project, 'linked'));
    expect((await list()).files).toEqual([]);
  });

  it('says when the search stopped at the depth limit', async () => {
    put(join(project, 'a/b/c/d/e/f/g/h/i/AGENTS.md'));
    const result = await list();
    expect(result.files).toEqual([]);
    expect(result.limits).toEqual(['depth']);
  });

  it('reads only the top level when the workspace is the home folder', async () => {
    setSetting('active_project_dir', home);
    put(join(home, 'some-project', 'AGENTS.md'));
    const result = await list();
    expect(result.limits).toEqual(['home_folder']);
    expect(result.files).toEqual([]);
    expect((await open('project:some-project/AGENTS.md')).status).toBe(403);
  });

  it('shows two names of one real file as one record', async () => {
    put(join(project, 'AGENTS.md'));
    symlinkSync('AGENTS.md', join(project, 'CLAUDE.md'));
    const { files } = await list();
    expect(files).toHaveLength(1);
    expect(files[0].id).toBe('project:AGENTS.md');
    expect(files[0].locations.map((l) => [l.fileName, l.isLink])).toEqual([
      ['AGENTS.md', false],
      ['CLAUDE.md', true],
    ]);
  });

  it('tells broken, outside and unreadable files apart', async () => {
    symlinkSync('missing.md', join(project, 'AGENTS.md'));
    symlinkSync(put(join(outside, 'secret.md'), 'OUTSIDE'), join(project, 'CLAUDE.md'));
    put(join(project, '.env'), 'TOKEN=1');
    mkdirSync(join(project, 'a'));
    symlinkSync('../.env', join(project, 'a', 'AGENTS.md'));
    chmodSync(put(join(project, 'b', 'AGENTS.md')), 0o000);
    const { files } = await list();
    expect(Object.fromEntries(files.map((file) => [file.id, file.status]))).toEqual({
      'project:AGENTS.md': 'broken_link',
      'project:CLAUDE.md': 'outside',
      'project:a/AGENTS.md': 'outside',
      'project:b/AGENTS.md': 'unreadable',
    });
    expect((await open('project:CLAUDE.md')).status).toBe(403);
    expect((await open('project:a/AGENTS.md')).status).toBe(403);
  });

  it('does not change the MCP and skill scan', () => {
    const before = scan();
    put(join(project, 'AGENTS.md'));
    const after = scan();
    expect(after.agents).toEqual(before.agents);
    expect(after.projectConfigs).toEqual(before.projectConfigs);
  });
});

describe('opening and writing', () => {
  it.each([
    'project:../AGENTS.md',
    'project:a/../../AGENTS.md',
    'project:/etc/AGENTS.md',
    'project:README.md',
    'project:node_modules/AGENTS.md',
    'project:.git/AGENTS.md',
    'project:a//AGENTS.md',
    'global:other',
    '/etc/passwd',
  ])('refuses the id %s', async (id) => {
    expect((await open(id)).status).toBe(403);
    expect((await save(id, 'x', null)).status).toBe(403);
  });

  it.each([
    ['AGENTS.md', 'CLAUDE.md'],
    ['CLAUDE.md', 'AGENTS.md'],
  ])('copies %s over %s, keeps the source, and restores the old text', async (from, to) => {
    const a = put(join(project, from), 'A\n');
    const b = put(join(project, to), 'B\n');
    const target = (await open(`project:${to}`)).body;
    const saved = await save(`project:${to}`, 'A\n', target.contentHash, {
      sourceId: `project:${from}`,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.undoId).toBeNull();
    expect(readFileSync(b, 'utf-8')).toBe('A\n');
    expect(readFileSync(a, 'utf-8')).toBe('A\n');

    const { backups } = (await api('GET', `/instructions/backups?id=project:${to}`)).body as {
      backups: { filename: string }[];
    };
    const restored = await api('POST', '/instructions/restore', {
      id: `project:${to}`,
      filename: backups[0].filename,
      expectedContentHash: saved.body.contentHash,
    });
    expect(restored.status).toBe(200);
    expect(readFileSync(b, 'utf-8')).toBe('B\n');
  });

  it('keeps an external change and returns it with the conflict', async () => {
    const file = put(join(project, 'AGENTS.md'), 'one\n');
    const { contentHash } = (await open('project:AGENTS.md')).body;
    writeFileSync(file, 'external\n');
    const result = await save('project:AGENTS.md', 'mine\n', contentHash);
    expect(result.status).toBe(409);
    expect(result.body.current).toMatchObject({ content: 'external\n' });
    expect(readFileSync(file, 'utf-8')).toBe('external\n');
  });

  it('refuses a write that does not name the version it replaces', async () => {
    put(join(project, 'AGENTS.md'), 'one\n');
    expect((await save('project:AGENTS.md', 'x', undefined)).status).toBe(400);
    expect((await save('project:AGENTS.md', 'x', null)).status).toBe(409);
  });

  it('refuses to copy a file onto itself through a link', async () => {
    put(join(project, 'AGENTS.md'));
    symlinkSync('AGENTS.md', join(project, 'CLAUDE.md'));
    const { contentHash } = (await open('project:CLAUDE.md')).body;
    const result = await save('project:CLAUDE.md', 'x', contentHash, {
      sourceId: 'project:AGENTS.md',
    });
    expect(result.body.error).toBe('same_path');
  });

  it('writes nothing when a link was redirected outside after opening', async () => {
    const shared = put(join(project, 'docs/shared.md'), 'same\n');
    const elsewhere = put(join(outside, 'other.md'), 'same\n');
    const link = join(project, 'AGENTS.md');
    symlinkSync(shared, link);
    const { contentHash } = (await open('project:AGENTS.md')).body;
    unlinkSync(link);
    symlinkSync(elsewhere, link);
    expect((await save('project:AGENTS.md', 'mine\n', contentHash)).status).toBe(403);
    expect(readFileSync(elsewhere, 'utf-8')).toBe('same\n');
    expect(readFileSync(shared, 'utf-8')).toBe('same\n');
  });

  it('reports a redirect inside the workspace instead of writing the other file', async () => {
    const first = put(join(project, 'docs/first.md'), 'same\n');
    const second = put(join(project, 'docs/second.md'), 'same\n');
    const link = join(project, 'AGENTS.md');
    symlinkSync(first, link);
    const { contentHash, realPath } = (await open('project:AGENTS.md')).body;
    unlinkSync(link);
    symlinkSync(second, link);
    const result = await save('project:AGENTS.md', 'mine\n', contentHash, {
      expectedRealPath: realPath,
    });
    expect(result.status).toBe(409);
    expect(result.body.error).toBe('path_changed');
    expect(readFileSync(second, 'utf-8')).toBe('same\n');
  });

  it('asks before writing a global file', async () => {
    const file = put(join(home, '.claude', 'CLAUDE.md'), 'g\n');
    const { contentHash, requiresGlobalConfirm } = (await open('global:claude')).body;
    expect(requiresGlobalConfirm).toBe(true);
    expect((await save('global:claude', 'x\n', contentHash)).status).toBe(403);
    expect(readFileSync(file, 'utf-8')).toBe('g\n');
    const confirmed = await save('global:claude', 'x\n', contentHash, { confirmGlobal: true });
    expect(confirmed.status).toBe(200);
  });

  it('undoes a new file, but not once it was edited', async () => {
    const path = join(home, '.codex', 'AGENTS.md');
    const created = await save('global:codex', 'new\n', null, { confirmGlobal: true });
    expect(existsSync(path)).toBe(true);
    expect((await api('POST', '/undo', { undoId: created.body.undoId })).status).toBe(200);
    expect(existsSync(dirname(path))).toBe(false);

    const again = await save('project:AGENTS.md', 'new\n', null);
    writeFileSync(join(project, 'AGENTS.md'), 'edited\n');
    expect((await api('POST', '/undo', { undoId: again.body.undoId })).status).toBe(409);
    expect(existsSync(join(project, 'AGENTS.md'))).toBe(true);
  });

  it('only creates files in folders that exist', async () => {
    expect((await save('project:missing/AGENTS.md', 'x', null)).status).toBe(403);
    expect(existsSync(join(project, 'missing'))).toBe(false);
  });

  it('shows but does not write text that is not UTF-8', async () => {
    const file = join(project, 'AGENTS.md');
    writeFileSync(file, Buffer.from([0x61, 0xff, 0x0a]));
    const opened = (await open('project:AGENTS.md')).body;
    expect(opened.readOnlyReason).toMatch(/UTF-8/);
    expect((await save('project:AGENTS.md', 'x', opened.contentHash)).status).toBe(403);
  });
});
