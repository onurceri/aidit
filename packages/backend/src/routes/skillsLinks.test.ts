import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';

const { createServer } = await import('../server.js');
const { upsertEntry } = await import('../db/pathRegistry.js');
const { DATA_DIR } = await import('../dataDir.js');
const { safeWriteSkillFile } = await import('../writer/skillsWriter.js');
const { executeFolderCopy, planFolderCopy } = await import('../writer/skillFolderCopy.js');
const { createSkillAccess } = await import('../writer/skillAccess.js');
const { setSetting } = await import('../db/settings.js');
const { getEnabledPaths } = await import('../registry/pathRegistry.js');

let server: http.Server;
let port: number;
let globalDir: string;
let sharedDir: string;
let projectDir: string;
let outsideDir: string;

type Body = Record<string, unknown>;

async function api(method: string, path: string, body?: Body) {
  const res = await fetch(`http://127.0.0.1:${port}/api/skills${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as Body };
}

const q = (path: string) => `?path=${encodeURIComponent(path)}`;

function put(file: string, content: string | Buffer, mode?: number): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  if (mode !== undefined) chmodSync(file, mode);
  return file;
}

/** A real skill in `home` plus a folder symlink to it in `from`. */
function linkedSkill(from: string, home: string, slug: string, content = 'v1\n') {
  const real = put(join(home, slug, 'SKILL.md'), content);
  symlinkSync(join(home, slug), join(from, slug));
  return { real, link: join(from, slug, 'SKILL.md') };
}

beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), 'aidit-links-'));
  globalDir = join(root, 'global');
  sharedDir = join(root, 'shared');
  projectDir = join(root, 'project');
  outsideDir = join(root, 'outside');
  for (const dir of [globalDir, sharedDir, projectDir, outsideDir]) mkdirSync(dir);

  for (const [id, path, scope] of [
    ['links-global', globalDir, 'global'],
    ['links-shared', sharedDir, 'global'],
    ['links-project', projectDir, 'project'],
  ] as const) {
    upsertEntry({
      id,
      label: id,
      path,
      type: 'skills-dir',
      agent: 'test',
      scope,
      source: 'user',
      enabled: true,
    });
  }

  setSetting('active_project_dir', root);

  ({ httpServer: server } = createServer());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe('links between registered skills directories', () => {
  it('reads and writes through a folder link, keeping the link', async () => {
    const { real, link } = linkedSkill(globalDir, sharedDir, 'between');

    const read = await api('GET', `/file${q(link)}`);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({
      content: 'v1\n',
      isSymlink: true,
      writable: false,
      requiresGlobalConfirm: true,
    });

    const saved = await api('POST', '/file', { path: link, content: 'v2\n', confirmGlobal: true });
    expect(saved.status).toBe(200);
    expect(saved.body.path).toBe(link);
    expect(readFileSync(real, 'utf-8')).toBe('v2\n');
    expect(lstatSync(join(globalDir, 'between')).isSymbolicLink()).toBe(true);

    // Backups belong to the physical file, whichever path is used.
    for (const path of [link, real]) {
      const backups = await api('GET', `/backups${q(path)}`);
      expect(backups.body.backups).toHaveLength(1);
    }
  });

  it('keeps a symlinked SKILL.md as a link', async () => {
    const real = put(join(projectDir, 'file-target', 'SKILL.md'), 'v1\n');
    const link = join(projectDir, 'file-link', 'SKILL.md');
    mkdirSync(dirname(link));
    symlinkSync(real, link);

    expect((await api('POST', '/file', { path: link, content: 'v2\n' })).status).toBe(200);
    expect(readlinkSync(link)).toBe(real);
    expect(readFileSync(real, 'utf-8')).toBe('v2\n');
  });

  it('lists and restores backups keyed by the lexical path', async () => {
    const { real, link } = linkedSkill(projectDir, projectDir + '/.store', 'legacy');
    const key = createHash('sha256').update(link).digest('hex').slice(0, 32);
    const name = '2020-01-01T00-00-00-000Z-abcd.bak';
    put(join(DATA_DIR, 'backups', 'skills', key, name), 'ancient\n');

    const listed = await api('GET', `/backups${q(link)}`);
    expect((listed.body.backups as Body[]).map((b) => b.filename)).toContain(name);
    expect((await api('POST', '/restore', { path: link, filename: name })).status).toBe(200);
    expect(readFileSync(real, 'utf-8')).toBe('ancient\n');
  });

  it('refuses to write when the path no longer resolves to the authorised file', () => {
    const file = put(join(projectDir, 'toctou', 'SKILL.md'), 'safe\n');
    const elsewhere = put(join(outsideDir, 'toctou.md'), 'outside\n');
    expect(() => safeWriteSkillFile(file, 'x', { realPath: elsewhere })).toThrow(
      /different location/,
    );
    expect(readFileSync(elsewhere, 'utf-8')).toBe('outside\n');
  });

  it('rejects links that leave every registered directory', async () => {
    const secret = put(join(outsideDir, 'secret', 'SKILL.md'), 'secret\n');
    symlinkSync(dirname(secret), join(projectDir, 'escape'));
    symlinkSync(join(outsideDir, 'not-yet'), join(projectDir, 'dangling-dir'));
    mkdirSync(join(projectDir, 'dangling-file'));
    symlinkSync(join(outsideDir, 'new.md'), join(projectDir, 'dangling-file', 'SKILL.md'));

    for (const slug of ['escape', 'dangling-dir', 'dangling-file']) {
      const path = join(projectDir, slug, 'SKILL.md');
      expect((await api('GET', `/file${q(path)}`)).status).toBe(403);
      const write = await api('POST', '/file', { path, content: 'x', confirmGlobal: true });
      expect(write.body.error).toBe('path_not_allowed');
    }
    expect((await api('GET', `/file?path=${projectDir}/../outside/secret/SKILL.md`)).status).toBe(
      403,
    );
    expect(readFileSync(secret, 'utf-8')).toBe('secret\n');
    expect(existsSync(join(outsideDir, 'new.md'))).toBe(false);
  });

  it('does not let a text link overwrite a non-text file', async () => {
    const script = put(join(projectDir, 'ext', 'run.sh'), 'echo\n');
    symlinkSync(script, join(projectDir, 'ext', 'note.md'));
    const res = await api('POST', '/file', {
      path: join(projectDir, 'ext', 'note.md'),
      content: 'x',
    });
    expect(res.body.error).toBe('invalid_extension');
    expect(readFileSync(script, 'utf-8')).toBe('echo\n');
  });

  it('exposes the canonical path of each listed skill', async () => {
    const { real } = linkedSkill(globalDir, sharedDir, 'listed', '---\nname: listed\n---\n');
    const res = await api('GET', '');
    const all = (res.body.global as { skills: Body[] }[]).flatMap((d) => d.skills);
    const copies = all.filter((s) => s.name === 'listed');
    expect(copies).toHaveLength(2);
    expect(new Set(copies.map((s) => s.realPath)).size).toBe(1);
    expect(String(copies[0].realPath).endsWith(real.slice(sharedDir.length))).toBe(true);
    expect(copies.map((s) => s.isSymlink).sort()).toEqual([false, true]);
  });
});

describe('global confirmation', () => {
  it('requires a strict boolean for edit, restore and copy', async () => {
    const file = put(join(globalDir, 'confirm', 'SKILL.md'), 'v1\n');
    for (const confirmGlobal of [undefined, 'true', 1]) {
      const res = await api('POST', '/file', { path: file, content: 'no', confirmGlobal });
      expect(res.body.error).toBe('readonly');
    }
    expect(
      (await api('POST', '/file', { path: file, content: 'v2\n', confirmGlobal: true })).status,
    ).toBe(200);

    const backups = await api('GET', `/backups${q(file)}`);
    expect(backups.body).toMatchObject({ writable: false, requiresGlobalConfirm: true });
    const filename = (backups.body.backups as Body[])[0].filename;
    expect((await api('POST', '/restore', { path: file, filename })).body.error).toBe('readonly');
    const restored = await api('POST', '/restore', { path: file, filename, confirmGlobal: true });
    expect(restored.status).toBe(200);
    expect(readFileSync(file, 'utf-8')).toBe('v1\n');

    const source = put(join(projectDir, 'to-global', 'SKILL.md'), 'p\n');
    const body = { sourcePath: source, destinationDir: globalDir };
    expect((await api('POST', '/copy', body)).body.error).toBe('readonly');
    const preview = await api('POST', '/copy/preview', { ...body, confirmGlobal: true });
    expect(preview.body.destination).toMatchObject({
      writable: false,
      requiresGlobalConfirm: true,
    });
    expect((await api('POST', '/copy', { ...body, confirmGlobal: true })).status).toBe(200);
    expect(readFileSync(join(globalDir, 'to-global', 'SKILL.md'), 'utf-8')).toBe('p\n');
  });

  it('requires confirmation when a project link resolves into a global directory', async () => {
    const { real, link } = linkedSkill(projectDir, globalDir, 'into-global');

    const read = await api('GET', `/file${q(link)}`);
    expect(read.body).toMatchObject({
      scope: 'project',
      writable: false,
      requiresGlobalConfirm: true,
    });
    expect((await api('POST', '/file', { path: link, content: 'x' })).body.error).toBe('readonly');
    const source = put(join(projectDir, 'src-for-link', 'SKILL.md'), 'p\n');
    const copy = await api('POST', '/copy', {
      sourcePath: source,
      destinationPath: link,
      overwrite: true,
    });
    expect(copy.body.error).toBe('readonly');
    expect(readFileSync(real, 'utf-8')).toBe('v1\n');
  });
});

describe('folder copy', () => {
  const binary = Buffer.from([0, 255, 254, 1, 128, 0]);

  function makeSource(slug: string): string {
    const root = join(sharedDir, slug);
    const skill = put(join(root, 'SKILL.md'), '# s\n');
    put(join(root, 'assets', 'logo.bin'), binary);
    put(join(root, 'scripts', 'run.sh'), '#!/bin/sh\n', 0o755);
    put(join(root, '.git', 'config'), 'git');
    put(join(root, 'node_modules', 'x', 'i.js'), 'js');
    return skill;
  }

  it('previews and copies assets, skipping escaping links', async () => {
    const skill = makeSource('bundle');
    put(join(outsideDir, 'private.txt'), 'private');
    symlinkSync(join(outsideDir, 'private.txt'), join(sharedDir, 'bundle', 'leak.txt'));
    symlinkSync(join(sharedDir, 'bundle'), join(sharedDir, 'bundle', 'assets', 'loop'));
    const body = { sourcePath: skill, destinationDir: projectDir, includeAssets: true };
    const out = join(projectDir, 'bundle');

    const preview = await api('POST', '/copy/preview', body);
    expect(preview.status).toBe(200);
    expect((preview.body.files as Body[]).map((f) => f.path).sort()).toEqual([
      'SKILL.md',
      'assets/logo.bin',
      'scripts/run.sh',
    ]);
    expect(preview.body.skipped).toEqual(
      expect.arrayContaining([
        { path: 'leak.txt', reason: 'outside_source' },
        { path: 'assets/loop', reason: 'link_cycle' },
      ]),
    );
    expect(existsSync(out)).toBe(false);

    expect((await api('POST', '/copy', body)).status).toBe(200);
    expect(readFileSync(join(out, 'assets', 'logo.bin')).equals(binary)).toBe(true);
    expect(statSync(join(out, 'scripts', 'run.sh')).mode & 0o111).not.toBe(0);
    for (const name of ['leak.txt', '.git', 'node_modules']) {
      expect(existsSync(join(out, name))).toBe(false);
    }

    const oldBinary = Buffer.from([9, 0, 200]);
    put(join(out, 'assets', 'logo.bin'), oldBinary);
    put(join(out, 'extra.txt'), 'keep');
    expect((await api('POST', '/copy', body)).status).toBe(409);
    const again = await api('POST', '/copy', { ...body, overwrite: true });
    expect(again.status).toBe(200);
    const logo = (again.body.files as Body[]).find((f) => f.path === 'assets/logo.bin');
    expect(logo?.status).toBe('overwritten');
    expect(readFileSync(String(logo?.backupPath)).equals(oldBinary)).toBe(true);
    expect(readFileSync(join(out, 'extra.txt'), 'utf-8')).toBe('keep');
  });

  it('needs overwrite when only an asset exists', async () => {
    const skill = makeSource('partial');
    put(join(projectDir, 'partial', 'assets', 'logo.bin'), 'old');
    const res = await api('POST', '/copy', {
      sourcePath: skill,
      destinationDir: projectDir,
      includeAssets: true,
    });
    expect(res.status).toBe(409);
    expect(existsSync(join(projectDir, 'partial', 'SKILL.md'))).toBe(false);
  });

  it('copies only SKILL.md without includeAssets', async () => {
    const skill = makeSource('single');
    await api('POST', '/copy', { sourcePath: skill, destinationDir: projectDir });
    expect(existsSync(join(projectDir, 'single', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(projectDir, 'single', 'scripts'))).toBe(false);
  });

  it('rejects copying a folder into itself', async () => {
    const skill = makeSource('self');
    const res = await api('POST', '/copy', {
      sourcePath: skill,
      destinationPath: join(sharedDir, 'self', 'nested', 'SKILL.md'),
      includeAssets: true,
      confirmGlobal: true,
    });
    expect(res.body.error).toBe('same_path');
    expect(existsSync(join(sharedDir, 'self', 'nested'))).toBe(false);
  });

  it('rejects destination links that leave the destination folder', async () => {
    const skill = makeSource('destlink');
    const victim = put(join(projectDir, 'victim', 'keep.sh'), 'keep');
    mkdirSync(join(projectDir, 'destlink', 'scripts'), { recursive: true });
    symlinkSync(victim, join(projectDir, 'destlink', 'scripts', 'run.sh'));
    const res = await api('POST', '/copy', {
      sourcePath: skill,
      destinationDir: projectDir,
      includeAssets: true,
      overwrite: true,
    });
    expect(res.body.error).toBe('unsafe_destination');
    expect(readFileSync(victim, 'utf-8')).toBe('keep');
    expect(existsSync(join(projectDir, 'destlink', 'SKILL.md'))).toBe(false);
  });

  it('enforces the file count and size limits before writing', async () => {
    const many = put(join(sharedDir, 'many', 'SKILL.md'), 'm');
    for (let i = 0; i < 500; i++) put(join(sharedDir, 'many', `f${i}`), 'x');
    const big = put(join(sharedDir, 'big', 'SKILL.md'), 'b');
    truncateSync(put(join(sharedDir, 'big', 'blob'), ''), 50 * 1024 * 1024);

    for (const [source, slug] of [
      [many, 'many'],
      [big, 'big'],
    ]) {
      const res = await api('POST', '/copy', {
        sourcePath: source,
        destinationDir: projectDir,
        includeAssets: true,
      });
      expect(res.status).toBe(413);
      expect(res.body.error).toBe('too_large');
      expect(existsSync(join(projectDir, slug))).toBe(false);
    }
  });

  it('writes nothing when a destination is blocked after the checks', () => {
    const skill = makeSource('midway');
    const destinationPath = join(projectDir, 'midway', 'SKILL.md');
    const plan = planFolderCopy({
      sourcePath: skill,
      destinationPath,
      content: '# s\n',
      access: createSkillAccess(getEnabledPaths()),
      confirmGlobal: false,
    });
    // Block the last asset after the checks have passed.
    const assets = plan.files.filter((f) => f.path !== 'SKILL.md');
    mkdirSync(assets[1].realPath, { recursive: true });

    expect(() =>
      executeFolderCopy(
        plan,
        {},
        { area: 'skill', action: 'copy', item: 'midway', logicalId: 'skill:x', scope: 'project' },
      ),
    ).toThrow('not a regular file');
    expect(existsSync(assets[0].realPath)).toBe(false);
    expect(existsSync(destinationPath)).toBe(false);
  });
});
