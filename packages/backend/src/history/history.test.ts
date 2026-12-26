import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs, {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  HistoryApplyResult,
  HistoryDetail,
  HistoryDiff,
  HistoryEntry,
  HistoryPreview,
} from '../../../shared/history.js';
import { createRestartableApp, type Body } from '../test/restartable.js';

type App = Awaited<ReturnType<typeof createRestartableApp>>;
let app: App;
let requests = 0;

const skill = (...parts: string[]) => join(app.workspace, 'skills', ...parts);
const mode = (path: string) => statSync(path).mode & 0o777;

function put(path: string, content: string | Buffer, bits = 0o644): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  chmodSync(path, bits);
}

/** Every file below a folder with its bytes and permissions. */
function tree(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        files[`${relative(root, path)}/`] = '';
        walk(path);
      } else {
        files[relative(root, path)] =
          `${mode(path).toString(8)} ${readFileSync(path).toString('hex')}`;
      }
    }
  };
  if (existsSync(root)) walk(root);
  return files;
}

async function selectWorkspace(dir: string): Promise<void> {
  const { setSetting } = await import('../db/settings.js');
  setSetting('active_project_dir', dir);
}

async function list(query = ''): Promise<HistoryEntry[]> {
  return (await app.api(`/history${query}`)).body.entries as HistoryEntry[];
}
const detail = async (id: string) =>
  (await app.api(`/history/${id}`)).body as unknown as HistoryDetail;
const preview = async (id: string, body: Body = { action: 'revert' }) =>
  (await app.api(`/history/${id}/preview`, body)).body as unknown as HistoryPreview;
const nextRequest = () => `request-${String(++requests).padStart(6, '0')}`;

async function apply(id: string, body: Body = { action: 'revert' }, extra: Body = {}) {
  const { token } = await preview(id, body);
  return app.api(`/history/${id}/apply`, { ...body, token, requestId: nextRequest(), ...extra });
}

async function revertLatest(): Promise<HistoryEntry> {
  const [latest] = await list();
  const res = await apply(latest.id, { action: 'revert' }, { confirmGlobal: true });
  expect(res.body).toMatchObject({ operationId: expect.any(String) });
  return latest;
}

/** Replaces one fs function until the end of the test. */
function patchFs<K extends 'renameSync' | 'unlinkSync'>(name: K, replacement: (typeof fs)[K]) {
  const original = fs[name];
  fs[name] = replacement;
  syncBuiltinESMExports();
  restores.push(() => {
    fs[name] = original;
    syncBuiltinESMExports();
  });
}
const restores: (() => void)[] = [];

async function registerPaths(): Promise<void> {
  const { upsertEntry } = await import('../db/pathRegistry.js');
  const base = { agent: null, source: 'user', enabled: true } as const;
  upsertEntry({
    ...base,
    id: 't-skills',
    label: 'Skills',
    path: 'skills',
    type: 'skills-dir',
    scope: 'project',
  });
  upsertEntry({
    ...base,
    id: 't-mcp',
    label: 'MCP',
    path: 'mcp.json',
    type: 'mcp-config',
    scope: 'project',
  });
  upsertEntry({
    ...base,
    id: 't-global',
    label: 'Global MCP',
    path: '~/global.json',
    type: 'mcp-config',
    scope: 'global',
  });
}

beforeEach(async () => {
  app = await createRestartableApp();
  await app.start();
  await selectWorkspace(app.workspace);
  await registerPaths();
});
afterEach(async () => {
  restores.splice(0).forEach((restore) => restore());
  await app.stop();
  vi.unstubAllEnvs();
  rmSync(app.root, { recursive: true, force: true });
});

const BINARY = Buffer.from([0, 255, 254, 10, 13, 0, 128]);

/** Copying `source` over `target` changes two files and creates three. */
function seedCopy(): void {
  put(skill('source', 'SKILL.md'), '---\nname: source\n---\nnew\n');
  put(skill('source', 'scripts', 'run.sh'), 'echo new\n', 0o755);
  put(skill('source', 'assets', 'logo.bin'), BINARY);
  put(skill('source', 'docs', 'a.md'), 'a');
  put(skill('source', 'docs', 'deep', 'b.md'), '');
  put(skill('target', 'SKILL.md'), 'old\n', 0o600);
  put(skill('target', 'scripts', 'run.sh'), Buffer.concat([BINARY, Buffer.from('old')]), 0o640);
  put(skill('target', 'own.txt'), 'mine');
}
const copySkill = (extra: Body = {}) =>
  app.api('/skills/copy', {
    sourcePath: skill('source', 'SKILL.md'),
    destinationDir: skill(),
    name: 'target',
    includeAssets: true,
    overwrite: true,
    ...extra,
  });

describe('copying a skill folder', () => {
  it('is one entry that comes back exactly after a restart', async () => {
    seedCopy();
    const before = tree(skill('target'));
    const source = tree(skill('source'));
    expect((await copySkill()).status).toBe(200);
    const after = tree(skill('target'));

    await app.start();
    const entries = await list();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ action: 'copy', created: 3, modified: 2, removed: 0 });

    const plan = await preview(entries[0].id);
    expect(plan.files.map((file) => file.effect).sort()).toEqual([
      'remove',
      'remove',
      'remove',
      'replace',
      'replace',
    ]);
    expect((await apply(entries[0].id)).status).toBe(200);
    expect(tree(skill('target'))).toEqual(before);
    expect(tree(skill('source'))).toEqual(source);

    await app.start();
    await revertLatest();
    expect(tree(skill('target'))).toEqual(after);
    expect(await list()).toHaveLength(3);
  });

  it('touches nothing when one file changed outside aidit, and says which', async () => {
    seedCopy();
    await copySkill();
    put(skill('target', 'docs', 'a.md'), 'edited elsewhere');
    const before = tree(skill('target'));
    const [{ id }] = await list();
    const res = await apply(id);
    expect(res.status).toBe(409);
    expect(res.body.blockers).toEqual([
      expect.objectContaining({ code: 'changed', path: skill('target', 'docs', 'a.md') }),
    ]);
    expect(tree(skill('target'))).toEqual(before);
    expect(await list()).toHaveLength(1);
  });

  it('keeps folders that gained a file, and removes only its own', async () => {
    seedCopy();
    await copySkill();
    put(skill('target', 'docs', 'mine.md'), 'x');
    await revertLatest();
    expect(readdirSync(skill('target', 'docs'))).toEqual(['mine.md']);
    expect(existsSync(skill('target', 'assets'))).toBe(false);
  });

  it('records a write error as partial and recovers the finished part', async () => {
    seedCopy();
    const before = tree(skill('target'));
    let writes = 0;
    const rename = fs.renameSync;
    patchFs('renameSync', (from, to) => {
      if (++writes === 3) throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
      rename(from, to);
    });
    const res = await copySkill();
    restores.splice(0).forEach((restore) => restore());
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('operation_incomplete');

    await app.start();
    const waiting = (await app.api('/history/recovery')).body.entries as HistoryEntry[];
    expect(waiting).toMatchObject([{ status: 'partial', errorCode: 'ENOSPC' }]);
    const { targets } = await detail(waiting[0].id);
    expect(targets.map((target) => target.result)).toEqual([
      'applied',
      'applied',
      'not_applied',
      'not_attempted',
      'not_attempted',
    ]);
    expect((await preview(waiting[0].id)).leftOut).toHaveLength(3);

    expect((await apply(waiting[0].id)).status).toBe(200);
    expect(tree(skill('target'))).toEqual(before);
    expect((await app.api('/history/recovery')).body.entries).toEqual([]);
    expect((await detail(waiting[0].id)).status).toBe('partial');
  });

  it('works out what a killed process had written', async () => {
    seedCopy();
    const before = tree(skill('target'));
    await app.stop();
    const child = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        fileURLToPath(new URL('../test/crashDuringCopy.ts', import.meta.url)),
        skill('source', 'SKILL.md'),
        skill(),
        'target',
        '3',
      ],
      { env: process.env, encoding: 'utf-8' },
    );
    expect(child.signal, child.stderr).toBe('SIGKILL');

    await app.start();
    const { reconcileOperations } = await import('../writer/operations.js');
    const atCrash = tree(skill('target'));
    expect(reconcileOperations()).toBe(1);
    expect(reconcileOperations()).toBe(0);
    expect(tree(skill('target'))).toEqual(atCrash);

    const [entry] = await list('?limit=10');
    expect(await list()).toHaveLength(1);
    expect(entry).toMatchObject({ status: 'partial', errorCode: 'interrupted' });
    const results = (await detail(entry.id)).targets.map((target) => target.result);
    expect(results.filter((result) => result === 'applied')).toHaveLength(3);

    expect((await apply(entry.id)).status).toBe(200);
    expect(tree(skill('target'))).toEqual(before);
  });

  it('asks for a review when an interrupted file is neither version', async () => {
    seedCopy();
    await copySkill();
    const { db } = await import('../db/db.js');
    db.exec(`UPDATE operations SET status = 'applying'`);
    db.exec(`UPDATE operation_targets SET result = 'pending'`);
    put(skill('target', 'SKILL.md'), 'someone else');
    const { reconcileOperations } = await import('../writer/operations.js');
    reconcileOperations();
    const [entry] = await list();
    expect(entry.status).toBe('needs_review');
    expect(readFileSync(skill('target', 'SKILL.md'), 'utf-8')).toBe('someone else');

    const { deleteOperations } = await import('../db/operations.js');
    deleteOperations([entry.id]);
    expect(await list()).toHaveLength(1);
    expect((await app.api(`/history/${entry.id}/review`, {})).status).toBe(200);
    expect((await app.api('/history/recovery')).body.entries).toEqual([]);
  });

  it('stops before the first write when a file changes after the plan', async () => {
    seedCopy();
    const { planFolderCopy, executeFolderCopy } = await import('../writer/skillFolderCopy.js');
    const { createSkillAccess } = await import('../writer/skillAccess.js');
    const { getEnabledPaths } = await import('../registry/pathRegistry.js');
    const plan = planFolderCopy({
      sourcePath: skill('source', 'SKILL.md'),
      destinationPath: skill('target', 'SKILL.md'),
      content: 'x',
      access: createSkillAccess(getEnabledPaths()),
      confirmGlobal: false,
    });
    put(skill('target', 'docs', 'a.md'), 'appeared');
    const before = tree(skill('target'));
    expect(() =>
      executeFolderCopy(
        plan,
        {},
        { area: 'skill', action: 'copy', item: 't', logicalId: 'skill:t', scope: 'project' },
      ),
    ).toThrow('created on disk');
    expect(tree(skill('target'))).toEqual(before);
    expect(await list()).toEqual([]);
  });
});

describe('single files', () => {
  it('tells a missing, an empty and a normal file apart', async () => {
    const save = (name: string, content: string) =>
      app.api('/skills/file', { path: skill(name, 'SKILL.md'), content });
    put(skill('empty', 'SKILL.md'), '');
    put(skill('normal', 'SKILL.md'), 'original', 0o600);
    for (const name of ['missing', 'empty', 'normal']) {
      expect((await save(name, 'changed')).status).toBe(200);
      await app.start();
      await revertLatest();
    }
    expect(existsSync(skill('missing'))).toBe(false);
    expect(readFileSync(skill('empty', 'SKILL.md'))).toHaveLength(0);
    expect(readFileSync(skill('normal', 'SKILL.md'), 'utf-8')).toBe('original');
    expect(mode(skill('normal', 'SKILL.md'))).toBe(0o600);
  });

  it('records nothing when nothing changes', async () => {
    put(skill('same', 'SKILL.md'), 'same');
    const { mtimeMs } = statSync(skill('same', 'SKILL.md'));
    await app.api('/skills/file', { path: skill('same', 'SKILL.md'), content: 'same' });
    expect(await list()).toEqual([]);
    expect(statSync(skill('same', 'SKILL.md')).mtimeMs).toBe(mtimeMs);
  });

  it('finds a deleted prompt after a restart and never replaces a new one', async () => {
    const id = 'library:project:note.md';
    const file = join(app.workspace, '.aidit', 'prompts', 'note.md');
    const created = await app.api('/prompts/file', {
      id,
      content: 'first',
      expectedContentHash: null,
    });
    await app.api('/prompts/delete', { id, expectedContentHash: created.body.contentHash });
    await app.start();

    const [deleted] = await list('?deleted=true');
    expect(deleted).toMatchObject({ action: 'delete', item: 'note.md', removed: 1 });
    put(file, 'someone wrote this');
    expect((await detail(deleted.id)).revert.blockers[0].code).toBe('exists');
    expect((await apply(deleted.id)).status).toBe(409);
    expect(readFileSync(file, 'utf-8')).toBe('someone wrote this');

    rmSync(file);
    expect((await apply(deleted.id)).status).toBe(200);
    expect(readFileSync(file, 'utf-8')).toBe('first');
  });

  it('undoes a creation through its notification after a restart', async () => {
    const path = skill('fresh', 'SKILL.md');
    const { undoId } = (await app.api('/skills/file', { path, content: 'x' })).body;
    await app.start();
    expect((await app.api('/undo', { undoId })).body).toEqual({ deleted: [path] });
    expect(existsSync(skill('fresh'))).toBe(false);
    expect((await app.api('/undo', { undoId })).status).toBe(404);
    expect(await list()).toHaveLength(2);
  });

  it('restores one version over newer work and keeps that work', async () => {
    const path = skill('v', 'SKILL.md');
    for (const content of ['one', 'two', 'three']) {
      await app.api('/skills/file', { path, content });
    }
    const [, , first] = await list();
    const action = { action: 'restore', position: 0, side: 'after' };
    expect((await apply(first.id)).status).toBe(409);
    const plan = await preview(first.id, action);
    expect(plan.laterChanges).toHaveLength(2);
    expect(plan.files[0]).toMatchObject({
      effect: 'replace',
      current: { text: 'three' },
      next: { text: 'one' },
    });
    expect((await apply(first.id, action)).status).toBe(200);
    expect(readFileSync(path, 'utf-8')).toBe('one');
    expect((await list())[0]).toMatchObject({ action: 'restore', revertsId: first.id });
    await revertLatest();
    expect(readFileSync(path, 'utf-8')).toBe('three');
  });

  it('brings only permissions back when only they changed', async () => {
    const path = skill('mode', 'SKILL.md');
    put(path, 'x', 0o600);
    const { runOperation } = await import('../writer/operations.js');
    runOperation({ area: 'skill', action: 'edit', item: 'mode' }, [
      {
        logicalId: `skill:${path}`,
        path,
        realPath: path,
        scope: 'project',
        after: { content: Buffer.from('x'), mode: 0o755 },
      },
    ]);
    expect(mode(path)).toBe(0o755);
    const [{ id }] = await list();
    expect((await preview(id)).files[0].effect).toBe('permissions');
    chmodSync(path, 0o700);
    expect((await detail(id)).revert.blockers[0].code).toBe('mode_changed');
    chmodSync(path, 0o755);
    await revertLatest();
    expect(mode(path)).toBe(0o600);
  });
});

describe('conflicts and access', () => {
  async function edited(): Promise<{ id: string; path: string }> {
    const path = skill('c', 'SKILL.md');
    put(path, 'old');
    await app.api('/skills/file', { path, content: 'new' });
    return { id: (await list())[0].id, path };
  }

  it('refuses a stale preview, and a repeated request runs once', async () => {
    const { id, path } = await edited();
    const { token } = await preview(id);
    const body = { action: 'revert', token, requestId: nextRequest() };
    put(path, 'changed in another editor');
    expect((await app.api(`/history/${id}/apply`, body)).status).toBe(409);
    expect(readFileSync(path, 'utf-8')).toBe('changed in another editor');
    put(path, 'new');

    const first = await app.api(`/history/${id}/apply`, body);
    const second = await app.api(`/history/${id}/apply`, body);
    expect(first.status).toBe(200);
    expect((second.body as unknown as HistoryApplyResult).operationId).toBe(first.body.operationId);
    expect(await list()).toHaveLength(2);
    const again = { ...body, requestId: nextRequest() };
    expect((await app.api(`/history/${id}/apply`, again)).status).toBe(409);
  });

  it('needs the preview token and changes nothing on preview alone', async () => {
    const { id, path } = await edited();
    await preview(id);
    const res = await app.api(`/history/${id}/apply`, {
      action: 'revert',
      requestId: nextRequest(),
    });
    expect(res.status).toBe(400);
    expect(readFileSync(path, 'utf-8')).toBe('new');
    expect(await list()).toHaveLength(1);
  });

  it('does not follow a link that was pointed elsewhere', async () => {
    const { id, path } = await edited();
    const outside = skill('other', 'SKILL.md');
    put(outside, 'new');
    const { token } = await preview(id);
    rmSync(path);
    symlinkSync(outside, path);
    const res = await app.api(`/history/${id}/apply`, {
      action: 'revert',
      token,
      requestId: nextRequest(),
    });
    expect(res.status).toBe(409);
    expect((await detail(id)).revert.blockers[0].code).toBe('path_changed');
    expect(readFileSync(outside, 'utf-8')).toBe('new');
  });

  it('writes through a link that still leads to the same file', async () => {
    put(skill('real', 'SKILL.md'), 'old');
    mkdirSync(skill('link'), { recursive: true });
    symlinkSync(skill('real', 'SKILL.md'), skill('link', 'SKILL.md'));
    await app.api('/skills/file', { path: skill('link', 'SKILL.md'), content: 'new' });
    await revertLatest();
    expect(readFileSync(skill('real', 'SKILL.md'), 'utf-8')).toBe('old');
    expect(fs.lstatSync(skill('link', 'SKILL.md')).isSymbolicLink()).toBe(true);
  });

  it('stops when the scan path is gone or another workspace is selected', async () => {
    const { id, path } = await edited();
    put(join(app.otherWorkspace, 'skills', 'c', 'SKILL.md'), 'new');
    await selectWorkspace(app.otherWorkspace);
    expect((await detail(id)).revert.blockers[0].code).toBe('other_workspace');
    expect((await apply(id)).status).toBe(409);
    expect(await list()).toEqual([]);
    expect(await list('?view=all')).toHaveLength(1);
    expect(readFileSync(join(app.otherWorkspace, 'skills', 'c', 'SKILL.md'), 'utf-8')).toBe('new');

    await selectWorkspace(app.workspace);
    const { deleteEntry } = await import('../db/pathRegistry.js');
    deleteEntry('t-skills');
    expect((await detail(id)).revert.blockers[0].code).toBe('no_access');
    expect((await apply(id)).status).toBe(409);
    expect(readFileSync(path, 'utf-8')).toBe('new');
  });

  it('does not use a damaged or missing snapshot', async () => {
    const { id, path } = await edited();
    const { db } = await import('../db/db.js');
    db.exec(`UPDATE snapshots SET content = x'00' WHERE size = 3`);
    expect((await detail(id)).revert.blockers[0].code).toBe('snapshot_missing');
    db.exec(`DELETE FROM snapshots`);
    expect((await apply(id)).status).toBe(409);
    const diff = (await app.api(`/history/${id}/files/0`)).body as unknown as HistoryDiff;
    expect(diff.before).toMatchObject({ kind: 'hidden', reason: 'unavailable', size: 3 });
    expect(readFileSync(path, 'utf-8')).toBe('new');
  });
});

describe('preparing a change', () => {
  it('changes nothing when History cannot store the previous version', async () => {
    const path = skill('p', 'SKILL.md');
    put(path, 'old');
    const { db } = await import('../db/db.js');
    db.exec(
      `CREATE TRIGGER full BEFORE INSERT ON snapshots BEGIN SELECT RAISE(ABORT, 'full'); END`,
    );
    const res = await app.api('/skills/file', { path, content: 'new' });
    expect(res.body.error).toBe('history_unavailable');
    const created = await app.api('/skills/file', { path: skill('q', 'SKILL.md'), content: 'x' });
    expect(created.status).toBe(500);
    expect(readFileSync(path, 'utf-8')).toBe('old');
    expect(existsSync(skill('q'))).toBe(false);
    expect(await list()).toEqual([]);
  });

  it('changes nothing when the backup folder cannot be written', async () => {
    const path = skill('p', 'SKILL.md');
    put(path, 'old');
    rmSync(join(app.root, 'data', 'backups'), { recursive: true, force: true });
    writeFileSync(join(app.root, 'data', 'backups'), 'not a folder');
    expect((await app.api('/skills/file', { path, content: 'new' })).status).toBe(500);
    expect(readFileSync(path, 'utf-8')).toBe('old');
    expect(await list()).toEqual([]);
  });

  it('says how much room a change needs when it does not fit', async () => {
    const { setSetting } = await import('../db/settings.js');
    setSetting('history_max_megabytes', 16);
    put(skill('source', 'SKILL.md'), 'x');
    put(skill('source', 'big.bin'), Buffer.alloc(17 * 1024 * 1024, 1));
    const res = await copySkill();
    expect(res.status).toBe(507);
    expect(res.body.message).toContain('17.0 MB');
    expect(existsSync(skill('target'))).toBe(false);
  });

  it('keeps the result when only the journal update fails after the write', async () => {
    const path = skill('j', 'SKILL.md');
    put(path, 'old');
    const { db } = await import('../db/db.js');
    db.exec(
      `CREATE TRIGGER t BEFORE UPDATE ON operation_targets BEGIN SELECT RAISE(ABORT, 'x'); END`,
    );
    const res = await app.api('/skills/file', { path, content: 'new' });
    expect(res.status).toBe(500);
    expect(readFileSync(path, 'utf-8')).toBe('new');
    db.exec(`DROP TRIGGER t`);
    await app.start();
    await app.api('/history/recovery');
    expect(await list()).toMatchObject([{ status: 'completed', modified: 1 }]);
    await revertLatest();
    expect(readFileSync(path, 'utf-8')).toBe('old');
  });
});

describe('MCP configs', () => {
  const file = () => join(app.workspace, 'mcp.json');
  const SECRET = 'abcd1234-very-secret-value';
  const server = (name: string, extra: Body = {}) => ({
    name,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', name],
    enabled: true,
    ...extra,
  });
  const change = (body: Body) => app.api('/config/t-mcp/servers', body);

  it('makes one entry for each kind of edit', async () => {
    put(file(), '{\n  "mcpServers": {}\n}\n');
    await change({ op: 'upsert', server: server('a'), create: true });
    await change({ op: 'upsert', server: server('a', { command: 'node' }), originalName: 'a' });
    await change({ op: 'upsert', server: server('b'), originalName: 'a' });
    await change({ op: 'delete', name: 'b' });
    await app.api('/config/t-mcp', { content: '{"mcpServers":{}}' }, 'PATCH');
    const backups = (await app.api('/backups/t-mcp')).body.backups as { filename: string }[];
    await app.api('/backups/t-mcp/restore', { filename: backups[backups.length - 1].filename });
    expect((await list()).map((entry) => entry.action)).toEqual([
      'restore',
      'edit',
      'delete',
      'rename',
      'edit',
      'create',
    ]);
    const { entries } = (await app.api('/config/t-mcp/history')).body as { entries: Body[] };
    expect(entries.every((entry) => typeof entry.operationId === 'string')).toBe(true);
  });

  it('writes several servers to one file as one version, or none on a conflict', async () => {
    put(file(), '{"mcpServers":{"x":{"command":"x"}}}\n');
    put(join(app.home, 'global.json'), '{"mcpServers":{"taken":{"command":"t"}}}\n');
    const before = readFileSync(file(), 'utf-8');
    const item = (pathEntryId: string, name: string, create = true) => ({
      pathEntryId,
      server: server(name),
      create,
    });
    const refused = await app.api('/config/batch', {
      items: [item('t-mcp', 'a'), item('t-global', 'taken')],
    });
    expect(refused.status).toBe(409);
    expect(readFileSync(file(), 'utf-8')).toBe(before);
    expect(await list()).toEqual([]);

    const body = {
      requestId: nextRequest(),
      items: [item('t-mcp', 'a'), item('t-mcp', 'b'), item('t-mcp', 'x', false), item('gone', 'z')],
    };
    const res = await app.api('/config/batch', body);
    expect((res.body.results as { ok: boolean }[]).map((r) => r.ok)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    const repeated = await app.api('/config/batch', body);
    expect(repeated.body.operationId).toBe(res.body.operationId);
    const [entry] = await list();
    expect(entry).toMatchObject({ action: 'sync', fileCount: 1, modified: 1 });
    expect((await detail(entry.id)).servers).toHaveLength(4);
    const written = readdirSync(join(app.root, 'data', 'backups', 't-mcp'), { recursive: true });
    expect(written.filter((name) => String(name).endsWith('.bak'))).toHaveLength(1);
    await revertLatest();
    expect(readFileSync(file(), 'utf-8')).toBe(before);
  });

  it('needs a confirmation for a global file', async () => {
    const path = join(app.home, 'global.json');
    put(path, '{"mcpServers":{}}');
    await app.api('/config/t-global/servers', { op: 'upsert', server: server('g') });
    await selectWorkspace(app.otherWorkspace);
    const [entry] = await list();
    expect(entry.scope).toBe('global');
    expect((await apply(entry.id)).status).toBe(403);
    expect((await apply(entry.id, undefined, { confirmGlobal: true })).status).toBe(200);
    expect(readFileSync(path, 'utf-8')).toBe('{"mcpServers":{}}');
  });

  it('restores real values without ever sending them', async () => {
    put(file(), '{"mcpServers":{}}');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const secret = (value: string) =>
      server('s', {
        env: { SOME_SETTING: value, REF: '${TOKEN}' },
        args: ['--token', value, `--url=https://user:${value}@h.test/x?plain=${value}`],
      });
    await change({ op: 'upsert', server: secret(SECRET) });
    const original = readFileSync(file(), 'utf-8');
    await change({ op: 'upsert', server: secret(`${SECRET}2`) });
    await app.start();

    const [{ id }] = await list();
    const responses = [
      await app.api('/history'),
      await app.api(`/history/${id}`),
      await app.api(`/history/${id}/files/0`),
      await app.api(`/history/${id}/preview`, { action: 'revert' }),
    ];
    for (const { text } of responses) expect(text).not.toContain(SECRET);
    const diff = responses[2].body as unknown as HistoryDiff;
    const text = (side: 'before' | 'after') => (diff[side] as { text: string }).text;
    expect(text('before')).toContain('${TOKEN}');
    expect(text('before')).not.toBe(text('after'));

    await revertLatest();
    expect(readFileSync(file(), 'utf-8')).toBe(original);
    expect(JSON.stringify(errors.mock.calls)).not.toContain(SECRET);
    errors.mockRestore();
  });
});

describe('Claude Code project servers', () => {
  it('puts back only this project and shows only its servers', async () => {
    const { initializeRegistry } = await import('../registry/pathRegistry.js');
    initializeRegistry();
    const path = join(app.home, '.claude.json');
    const doc = (extra: object) => ({
      oauthAccount: { email: 'someone@example.test' },
      projects: {
        [app.workspace]: { history: ['private'], mcpServers: { a: { command: 'a' } } },
        [app.otherWorkspace]: { mcpServers: { other: { command: 'other' } } },
      },
      ...extra,
    });
    put(path, JSON.stringify(doc({}), null, 2), 0o600);
    const { claudeLocalVirtualId, CLAUDE_LOCAL_PROJECT_ENTRY_ID } =
      await import('../scanner/virtualConfigs.js');
    const id = claudeLocalVirtualId(CLAUDE_LOCAL_PROJECT_ENTRY_ID, app.workspace);
    const saved = await app.api(`/config/${id}/servers`, { op: 'delete', name: 'a' });
    expect(saved.status).toBe(200);

    // Claude Code rewrites its own file all the time.
    const now = JSON.parse(readFileSync(path, 'utf-8'));
    now.numStartups = 7;
    now.projects[app.otherWorkspace].mcpServers.added = { command: 'later' };
    put(path, JSON.stringify(now, null, 2), 0o600);

    const [entry] = await list();
    const diff = await app.api(`/history/${entry.id}/files/0`);
    expect(diff.text).not.toMatch(/someone@example|private|other/);
    await revertLatest();
    const restored = JSON.parse(readFileSync(path, 'utf-8'));
    expect(restored.numStartups).toBe(7);
    expect(restored.projects[app.workspace]).toEqual(doc({}).projects[app.workspace]);
    expect(restored.projects[app.otherWorkspace].mcpServers).toHaveProperty('added');
    expect(mode(path)).toBe(0o600);
  });
});

describe('scan paths', () => {
  it('records save, import and both resets, and reverts them without touching files', async () => {
    const { initializeRegistry } = await import('../registry/pathRegistry.js');
    initializeRegistry();
    put(skill('keep', 'SKILL.md'), 'x');
    const read = async () => {
      const { entries } = (await app.api('/paths')).body as { entries: Body[] };
      return { entries: entries.sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1)) };
    };
    const start = await read();
    const entry = {
      id: 'extra',
      label: 'Extra',
      path: '~/extra',
      type: 'skills-dir',
      agent: null,
      scope: 'global',
      source: 'user',
      enabled: true,
    };
    await app.api('/paths', { entries: [...start.entries, entry] }, 'PUT');
    await app.api('/paths/import', { entries: [{ ...entry, id: 'imported' }] });
    const disabled = (await read()).entries.map((e): Body => ({
      ...e,
      enabled: e.source === 'builtin' ? false : e.enabled,
    }));
    await app.api('/paths', { entries: disabled }, 'PUT');
    const builtin = disabled.find((e) => e.source === 'builtin') as Body;
    await app.api('/paths/reset-entry', { id: builtin.id });
    await app.api('/paths/reset-builtins', {});

    const entries = await list('?area=paths');
    expect(entries.map((e) => e.action)).toEqual(['reset', 'reset', 'edit', 'import', 'edit']);
    const plan = await preview(entries[4].id);
    expect(plan.blockers[0].code).toBe('changed');
    expect((await apply(entries[0].id)).status).toBe(403);
    for (const { id } of entries) {
      expect((await apply(id, undefined, { confirmGlobal: true })).body).toHaveProperty('changed');
    }
    expect(await read()).toEqual(start);
    expect(existsSync(skill('keep', 'SKILL.md'))).toBe(true);
  });
});

describe('listing', () => {
  it('pages in a stable order while new entries arrive, and filters', async () => {
    for (const name of ['1', '2', '3', '4', '5']) {
      await app.api('/skills/file', { path: skill(name, 'SKILL.md'), content: `body ${name}` });
    }
    const first = await app.api('/history?limit=2');
    await app.api('/skills/file', { path: skill('6', 'SKILL.md'), content: 'x' });
    const second = await app.api(`/history?limit=2&cursor=${first.body.nextCursor}`);
    const names = (body: Body) => (body.entries as HistoryEntry[]).map((entry) => entry.item);
    expect([names(first.body), names(second.body)]).toEqual([
      ['5', '4'],
      ['3', '2'],
    ]);
    expect(first.text).not.toContain('body');
    expect(await list('?area=mcp')).toEqual([]);
    expect(await list('?status=completed&action=create')).toHaveLength(6);
    expect(await list(`?path=${encodeURIComponent(skill('3', 'SKILL.md'))}`)).toHaveLength(1);
    expect(await list('?from=2999-01-01')).toEqual([]);
    expect((await app.api('/history?cursor=x')).status).toBe(400);
  });
});

describe('retention', () => {
  const save = (name: string, content: string) =>
    app.api('/skills/file', { path: skill(name, 'SKILL.md'), content });

  it('keeps the newest whole operations and what they share', async () => {
    const { setSetting } = await import('../db/settings.js');
    setSetting('history_max_operations', 3);
    await save('a', 'shared');
    await save('b', 'shared');
    for (const content of ['1', '2']) await save('c', content);
    expect((await list()).map((entry) => entry.item)).toEqual(['c', 'c', 'b']);
    const b = (await list())[2];
    expect((await apply(b.id)).status).toBe(200);
    expect(existsSync(skill('b'))).toBe(false);
  });

  it('never cleans up an operation that waits for the user', async () => {
    await save('a', 'one');
    const { db } = await import('../db/db.js');
    db.exec(`UPDATE operations SET status = 'partial'`);
    const { setSetting } = await import('../db/settings.js');
    setSetting('history_max_operations', 1);
    await save('b', '1');
    await save('b', '2');
    const all = (await app.api('/history/cleanup/preview', { all: true })).body;
    expect(all).toMatchObject({ deletes: 1, keeps: 1, awaitingReview: 1 });
    await app.api('/history/cleanup', { all: true, token: all.token });
    const [left] = await list();
    expect(left.item).toBe('a');
    expect((await apply(left.id)).status).toBe(200);
  });

  it('deletes only what was agreed to and leaves files, backups and the write log', async () => {
    put(join(app.workspace, 'mcp.json'), '{"mcpServers":{}}');
    await app.api('/config/t-mcp', { content: '{"mcpServers":{"z":{"command":"z"}}}' }, 'PATCH');
    for (const content of ['1', '2', '3']) await save('c', content);
    const limits = { maxOperations: 2, maxMegabytes: 256 };
    const plan = (await app.api('/history/cleanup/preview', limits)).body;
    expect(plan).toMatchObject({ deletes: 2, keeps: 2 });
    expect(await list()).toHaveLength(4);
    expect((await app.api('/history/usage')).body.maxOperations).toBe(100);
    const wrong = await app.api('/history/cleanup', {
      ...limits,
      maxOperations: 1,
      token: plan.token,
    });
    expect(wrong.status).toBe(409);
    expect((await app.api('/history/cleanup', limits)).status).toBe(400);
    expect(await list()).toHaveLength(4);
    expect((await app.api('/history/usage')).body.maxOperations).toBe(100);
    expect((await app.api('/history/cleanup', { ...limits, token: plan.token })).status).toBe(200);

    await app.start();
    expect(await list()).toHaveLength(2);
    expect((await app.api('/history/usage')).body.maxOperations).toBe(2);
    expect(readFileSync(skill('c', 'SKILL.md'), 'utf-8')).toBe('3');
    expect((await app.api('/backups/t-mcp')).body.backups).toHaveLength(1);
    expect((await app.api('/config/t-mcp/history')).body.entries).toHaveLength(1);
  });

  it('deletes nothing when other changes than the agreed ones would go', async () => {
    const { setSetting } = await import('../db/settings.js');
    setSetting('history_max_operations', 2);
    for (const name of ['a', 'b']) await save(name, name);
    const plan = (await app.api('/history/cleanup/preview', { all: true })).body;
    await save('c', 'c');
    const items = async () => (await list()).map((entry) => entry.item);
    expect(await items()).toEqual(['c', 'b']);

    const stale = await app.api('/history/cleanup', { all: true, token: plan.token });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe('stale_preview');
    expect(await items()).toEqual(['c', 'b']);
    await app.start();
    expect(await items()).toEqual(['c', 'b']);
    expect((await apply((await list())[0].id)).status).toBe(200);
  });

  it('keeps the link of a revert whose source was cleaned up', async () => {
    await save('a', 'x');
    await revertLatest();
    const [revert, source] = await list();
    const { deleteOperations } = await import('../db/operations.js');
    deleteOperations([source.id]);
    expect(await detail(revert.id)).toMatchObject({
      revertsId: source.id,
      revertsAvailable: false,
      revert: { possible: true },
    });
  });
});
