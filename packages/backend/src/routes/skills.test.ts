import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';

const { createServer } = await import('../server.js');
const { upsertEntry } = await import('../db/pathRegistry.js');
const { setSetting } = await import('../db/settings.js');
const { DATA_DIR } = await import('../dataDir.js');

interface ApiResponse {
  status: number;
  body: Record<string, unknown>;
}

let server: http.Server;
let port: number;
let root: string;
let globalDir: string;
let projectDir: string;
let otherProjectDir: string;
let outsideDir: string;

async function api(
  method: string,
  path: string,
  body?: Record<string, unknown>,
): Promise<ApiResponse> {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body: json };
}

function writeSkill(dir: string, slug: string, content: string): string {
  const skillDir = join(dir, slug);
  mkdirSync(skillDir, { recursive: true });
  const file = join(skillDir, 'SKILL.md');
  writeFileSync(file, content, 'utf-8');
  return file;
}

function listAllBackupFiles(): string[] {
  const base = join(DATA_DIR, 'backups', 'skills');
  if (!existsSync(base)) return [];
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.bak')) files.push(full);
    }
  };
  walk(base);
  return files;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'aidit-skills-'));
  globalDir = join(root, 'global-skills');
  projectDir = join(root, 'project-skills');
  otherProjectDir = join(root, 'other-project-skills');
  outsideDir = join(root, 'outside');
  mkdirSync(globalDir, { recursive: true });
  mkdirSync(projectDir, { recursive: true });
  mkdirSync(otherProjectDir, { recursive: true });
  mkdirSync(outsideDir, { recursive: true });

  upsertEntry({
    id: 'test-global-skills',
    label: 'Global skills',
    path: globalDir,
    type: 'skills-dir',
    agent: 'test',
    scope: 'global',
    source: 'user',
    enabled: true,
  });
  upsertEntry({
    id: 'test-project-skills',
    label: 'Project skills',
    path: projectDir,
    type: 'skills-dir',
    agent: 'test',
    scope: 'project',
    source: 'user',
    enabled: true,
  });
  upsertEntry({
    id: 'test-other-project-skills',
    label: 'Other project skills',
    path: otherProjectDir,
    type: 'skills-dir',
    agent: 'test',
    scope: 'project',
    source: 'user',
    enabled: true,
  });

  // Project scope only counts inside the workspace.
  setSetting('active_project_dir', root);

  ({ httpServer: server } = createServer());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  rmSync(join(DATA_DIR, 'backups', 'skills'), { recursive: true, force: true });
  setSetting('backup_retention', 10);
});

describe('project scope outside the workspace', () => {
  it('needs confirmation even though the entry says it is a project folder', async () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'aidit-elsewhere-'));
    upsertEntry({
      id: 'test-imported-skills',
      label: 'Imported skills',
      path: elsewhere,
      type: 'skills-dir',
      agent: 'test',
      scope: 'project',
      source: 'user',
      enabled: true,
    });
    const path = join(elsewhere, 'sneaky', 'SKILL.md');

    const refused = await api('POST', '/api/skills/file', { path, content: 'x\n' });
    expect(refused.status).toBe(403);
    expect(existsSync(path)).toBe(false);

    const confirmed = await api('POST', '/api/skills/file', {
      path,
      content: 'x\n',
      confirmGlobal: true,
    });
    expect(confirmed.status).toBe(200);
    rmSync(elsewhere, { recursive: true, force: true });
  });
});

describe('skills destinations', () => {
  it('lists registered skills directories with writable project scope', async () => {
    const res = await api('GET', '/api/skills/destinations');
    expect(res.status).toBe(200);
    const destinations = res.body.destinations as {
      id: string;
      path: string;
      scope: string;
      writable: boolean;
    }[];
    const globalDest = destinations.find((d) => d.id === 'test-global-skills');
    const projectDest = destinations.find((d) => d.id === 'test-project-skills');
    expect(globalDest?.writable).toBe(false);
    expect(globalDest?.path).toBe(globalDir);
    expect(projectDest?.writable).toBe(true);
    expect(projectDest?.path).toBe(projectDir);
  });
});

describe('skills global read-only scope', () => {
  it('rejects editing an existing global skill', async () => {
    const file = join(globalDir, 'shared', 'SKILL.md');
    mkdirSync(join(globalDir, 'shared'), { recursive: true });
    writeFileSync(file, '---\nname: shared\n---\noriginal\n', 'utf-8');

    const res = await api('POST', '/api/skills/file', { path: file, content: 'changed' });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('readonly');
    expect(readFileSync(file, 'utf-8')).toContain('original');
  });

  it('rejects creating a new skill file in a global skill directory', async () => {
    const file = join(globalDir, 'brand-new', 'SKILL.md');
    const res = await api('POST', '/api/skills/file', { path: file, content: '# new\n' });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('readonly');
    expect(existsSync(file)).toBe(false);
  });

  it('rejects restoring into a global skill directory', async () => {
    const file = join(globalDir, 'shared', 'SKILL.md');
    const res = await api('POST', '/api/skills/restore', {
      path: file,
      filename: '2026-01-01T00-00-00-000Z-abcd.bak',
    });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('readonly');
  });
});

describe('project skill writes, backups and conflicts', () => {
  it('writes atomically, creates a private per-file backup, and restores it', async () => {
    const file = writeSkill(projectDir, 'atomic', 'v1\n');
    chmodSync(file, 0o640);

    const first = await api('POST', '/api/skills/file', { path: file, content: 'v2\n' });
    expect(first.status).toBe(200);
    expect(readFileSync(file, 'utf-8')).toBe('v2\n');
    expect(statSync(file).mode & 0o777).toBe(0o640);
    const siblingFiles = readdirSync(join(projectDir, 'atomic'));
    expect(siblingFiles.filter((f) => f.startsWith('.'))).toEqual([]);

    await sleep(5);
    const backupsRes = await api('GET', `/api/skills/backups?path=${encodeURIComponent(file)}`);
    expect(backupsRes.status).toBe(200);
    const backups = backupsRes.body.backups as { filename: string; sizeBytes: number }[];
    expect(backups).toHaveLength(1);
    expect(backups[0].sizeBytes).toBe(3);

    const backupDir = join(DATA_DIR, 'backups', 'skills');
    const perFileDirs = readdirSync(backupDir);
    expect(perFileDirs).toHaveLength(1);
    const perFileDir = join(backupDir, perFileDirs[0]);
    expect(statSync(perFileDir).mode & 0o777).toBe(0o700);
    const backupFile = join(perFileDir, backups[0].filename);
    expect(statSync(backupFile).mode & 0o777).toBe(0o600);

    const contentRes = await api(
      'GET',
      `/api/skills/backups/content?path=${encodeURIComponent(file)}&filename=${encodeURIComponent(backups[0].filename)}`,
    );
    expect(contentRes.status).toBe(200);
    expect(contentRes.body.content).toBe('v1\n');

    const restored = await api('POST', '/api/skills/restore', {
      path: file,
      filename: backups[0].filename,
    });
    expect(restored.status).toBe(200);
    expect(readFileSync(file, 'utf-8')).toBe('v1\n');
    // Restoring the backup also backs up the state it replaced.
    expect(listAllBackupFiles()).toHaveLength(2);
  });

  it('keeps separate backups per file and prunes to the configured retention', async () => {
    setSetting('backup_retention', 2);
    const a = writeSkill(projectDir, 'retention-a', 'a0\n');
    const b = writeSkill(projectDir, 'retention-b', 'b0\n');

    for (let i = 1; i <= 4; i++) {
      await sleep(5);
      expect((await api('POST', '/api/skills/file', { path: a, content: `a${i}\n` })).status).toBe(
        200,
      );
    }
    expect((await api('POST', '/api/skills/file', { path: b, content: 'b1\n' })).status).toBe(200);

    const backupsA = await api('GET', `/api/skills/backups?path=${encodeURIComponent(a)}`);
    const backupsB = await api('GET', `/api/skills/backups?path=${encodeURIComponent(b)}`);
    expect((backupsA.body.backups as unknown[]).length).toBe(2);
    expect((backupsB.body.backups as unknown[]).length).toBe(1);
  });

  it('detects stale lastModified and content hash conflicts', async () => {
    const file = writeSkill(projectDir, 'conflict', 'base\n');
    const loaded = await api('GET', `/api/skills/file?path=${encodeURIComponent(file)}`);
    expect(loaded.status).toBe(200);

    writeFileSync(file, 'changed externally\n', 'utf-8');

    const stale = await api('POST', '/api/skills/file', {
      path: file,
      content: 'mine\n',
      expectedLastModified: loaded.body.lastModified,
      expectedContentHash: loaded.body.contentHash,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe('conflict');
    expect((stale.body.current as { content: string }).content).toBe('changed externally\n');
    expect(readFileSync(file, 'utf-8')).toBe('changed externally\n');

    const fresh = await api('GET', `/api/skills/file?path=${encodeURIComponent(file)}`);
    const ok = await api('POST', '/api/skills/file', {
      path: file,
      content: 'mine\n',
      expectedLastModified: fresh.body.lastModified,
      expectedContentHash: fresh.body.contentHash,
    });
    expect(ok.status).toBe(200);
    expect(readFileSync(file, 'utf-8')).toBe('mine\n');
  });

  it('detects creation conflicts when expected file was absent', async () => {
    const file = join(projectDir, 'created', 'SKILL.md');
    expect((await api('POST', '/api/skills/file', { path: file, content: 'v1\n' })).status).toBe(
      200,
    );
    const conflict = await api('POST', '/api/skills/file', {
      path: file,
      content: 'v2\n',
      expectedLastModified: null,
    });
    expect(conflict.status).toBe(409);
    expect(readFileSync(file, 'utf-8')).toBe('v1\n');
  });

  it('rejects restoring a backup filename from another file or with traversal', async () => {
    const a = writeSkill(projectDir, 'cross-a', 'a1\n');
    const b = writeSkill(projectDir, 'cross-b', 'b1\n');
    await api('POST', '/api/skills/file', { path: a, content: 'a2\n' });
    const backupsA = await api('GET', `/api/skills/backups?path=${encodeURIComponent(a)}`);
    const filename = (backupsA.body.backups as { filename: string }[])[0].filename;

    const wrongFile = await api('POST', '/api/skills/restore', { path: b, filename });
    expect(wrongFile.status).toBe(404);

    const traversal = await api('POST', '/api/skills/restore', {
      path: b,
      filename: '../../../etc/passwd',
    });
    expect(traversal.status).toBe(400);
  });
});

describe('skills copy across registered directories', () => {
  it('previews and copies a single global skill into a project destination', async () => {
    const source = writeSkill(
      globalDir,
      'copy-me',
      '---\nname: Copy Me\ndescription: Copied skill\n---\n\n# Copy Me\n',
    );

    const preview = await api('POST', '/api/skills/copy/preview', {
      sourcePath: source,
      destinationDir: projectDir,
    });
    expect(preview.status).toBe(200);
    const destination = preview.body.destination as {
      path: string;
      exists: boolean;
      writable: boolean;
    };
    expect(destination.path).toBe(join(projectDir, 'copy-me', 'SKILL.md'));
    expect(destination.exists).toBe(false);
    expect(destination.writable).toBe(true);
    expect(preview.body.conflict).toBe(false);
    expect((preview.body.source as { content: string }).content).toContain('# Copy Me');

    const copied = await api('POST', '/api/skills/copy', {
      sourcePath: source,
      destinationDir: projectDir,
      overwrite: false,
    });
    expect(copied.status).toBe(200);
    expect(copied.body.path).toBe(destination.path);
    expect((copied.body.skill as { name: string }).name).toBe('Copy Me');
    expect(readFileSync(destination.path, 'utf-8')).toBe(readFileSync(source, 'utf-8'));

    const previewAgain = await api('POST', '/api/skills/copy/preview', {
      sourcePath: source,
      destinationDir: projectDir,
      name: 'renamed',
    });
    expect(previewAgain.status).toBe(200);
    expect((previewAgain.body.destination as { path: string }).path).toBe(
      join(projectDir, 'renamed', 'SKILL.md'),
    );

    const conflictPreview = await api('POST', '/api/skills/copy/preview', {
      sourcePath: source,
      destinationDir: projectDir,
    });
    expect(conflictPreview.body.conflict).toBe(true);
    expect((conflictPreview.body.destination as { content: string }).content).toContain(
      '# Copy Me',
    );

    const blocked = await api('POST', '/api/skills/copy', {
      sourcePath: source,
      destinationDir: projectDir,
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toBe('conflict');

    const overwritten = await api('POST', '/api/skills/copy', {
      sourcePath: source,
      destinationDir: projectDir,
      overwrite: true,
      content: '---\nname: Copy Me\n---\n# Updated\n',
    });
    expect(overwritten.status).toBe(200);
    expect(readFileSync(destination.path, 'utf-8')).toBe('---\nname: Copy Me\n---\n# Updated\n');
    expect(listAllBackupFiles().length).toBeGreaterThan(0);
  });

  it('copies from another project directory into a destination inside a project directory', async () => {
    const source = writeSkill(otherProjectDir, 'portable', '# Portable\n');
    const res = await api('POST', '/api/skills/copy', {
      sourcePath: source,
      destinationPath: join(projectDir, 'portable', 'SKILL.md'),
    });
    expect(res.status).toBe(200);
    expect(readFileSync(join(projectDir, 'portable', 'SKILL.md'), 'utf-8')).toBe('# Portable\n');
  });

  it('rejects copying into global directories, outside paths, or with unsafe names', async () => {
    const source = writeSkill(projectDir, 'safe-source', '# Safe\n');

    const toGlobal = await api('POST', '/api/skills/copy/preview', {
      sourcePath: source,
      destinationDir: globalDir,
    });
    expect(toGlobal.status).toBe(403);
    expect(toGlobal.body.error).toBe('readonly');

    const outside = await api('POST', '/api/skills/copy/preview', {
      sourcePath: source,
      destinationDir: outsideDir,
    });
    expect(outside.status).toBe(403);

    const unsafeName = await api('POST', '/api/skills/copy/preview', {
      sourcePath: source,
      destinationDir: projectDir,
      name: '../escape',
    });
    expect(unsafeName.status).toBe(400);
    expect(unsafeName.body.error).toBe('invalid_name');

    const fromOutside = await api('POST', '/api/skills/copy/preview', {
      sourcePath: join(outsideDir, 'secret.md'),
      destinationDir: projectDir,
    });
    expect(fromOutside.status).toBe(403);
  });
});
