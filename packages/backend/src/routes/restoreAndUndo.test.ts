import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';

const { createServer } = await import('../server.js');
const { upsertEntry } = await import('../db/pathRegistry.js');
const { setSetting } = await import('../db/settings.js');

let server: http.Server;
let project: string;
type Body = Record<string, unknown>;

async function api(path: string, body?: Body) {
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as Body };
}

beforeAll(async () => {
  project = mkdtempSync(join(tmpdir(), 'aidit-restore-'));
  setSetting('active_project_dir', project);
  const entry = { agent: null, scope: 'project', source: 'user', enabled: true } as const;
  upsertEntry({ ...entry, id: 'r-mcp', label: 'MCP', path: 'r.json', type: 'mcp-config' });
  upsertEntry({ ...entry, id: 'r-skills', label: 'Skills', path: 'r-skills', type: 'skills-dir' });
  ({ httpServer: server } = createServer());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(() => {
  server.close();
});

describe('restoring a config', () => {
  it('refuses to overwrite a version the user has not seen', async () => {
    const file = join(project, 'r.json');
    writeFileSync(file, '{"mcpServers":{}}\n');
    const seen = (await api('/config/r-mcp')).body.lastModified;
    const op = {
      op: 'upsert',
      server: { name: 'a', transport: 'stdio', command: 'a', enabled: true },
    };
    const saved = (await api('/config/r-mcp/servers', { ...op, expectedLastModified: seen })).body;
    const backups = (await api('/backups/r-mcp')).body.backups as { filename: string }[];
    const history = (await api('/config/r-mcp/history')).body.entries as { id: number }[];
    const restoreBackup = { filename: backups[0].filename };

    const written = readFileSync(file, 'utf-8');
    for (const [path, body] of [
      ['/backups/r-mcp/restore', restoreBackup],
      [`/config/r-mcp/history/${history[0].id}/restore`, {}],
    ] as [string, Body][]) {
      const stale = await api(path, { ...body, expectedLastModified: seen });
      expect(stale.status).toBe(409);
      expect(stale.body.error).toBe('conflict');
      expect((await api(path, { ...body, expectedLastModified: 5 })).status).toBe(400);
    }
    expect(readFileSync(file, 'utf-8')).toBe(written);

    const restored = await api('/backups/r-mcp/restore', {
      ...restoreBackup,
      expectedLastModified: saved.lastModified,
    });
    expect(restored.status).toBe(200);
    expect(readFileSync(file, 'utf-8')).toBe('{"mcpServers":{}}\n');
  });
});

describe('undoing a new skill', () => {
  const skills = () => join(project, 'r-skills');
  const skillFile = (name: string) => join(skills(), name, 'SKILL.md');

  it('deletes a created skill and a copied folder, and leaves the source', async () => {
    const created = await api('/skills/file', { path: skillFile('one'), content: '# one\n' });
    expect(created.status).toBe(200);
    mkdirSync(join(skills(), 'one', 'scripts'));
    writeFileSync(join(skills(), 'one', 'scripts', 'run.sh'), 'echo\n');

    const copied = await api('/skills/copy', {
      sourcePath: skillFile('one'),
      destinationDir: skills(),
      name: 'two',
      includeAssets: true,
    });
    expect(existsSync(join(skills(), 'two', 'scripts', 'run.sh'))).toBe(true);
    expect((await api('/undo', { undoId: copied.body.undoId })).status).toBe(200);
    expect(existsSync(join(skills(), 'two'))).toBe(false);
    expect(existsSync(skillFile('one'))).toBe(true);
    expect((await api('/undo', { undoId: copied.body.undoId })).status).toBe(404);

    // The folder has gained a file since, so only what was created goes.
    expect((await api('/undo', { undoId: created.body.undoId })).status).toBe(200);
    expect(existsSync(skillFile('one'))).toBe(false);
    expect(existsSync(join(skills(), 'one', 'scripts', 'run.sh'))).toBe(true);
  });

  it('offers no undo for a replaced skill, which has a backup', async () => {
    mkdirSync(join(skills(), 'three'), { recursive: true });
    writeFileSync(skillFile('three'), 'old');
    const saved = await api('/skills/file', { path: skillFile('three'), content: 'new' });
    expect(saved.body.undoId).toBeNull();
    expect(saved.body.backupPath).toBeTruthy();
  });

  it('names the tools that have no skills folder', async () => {
    const { unavailable } = (await api('/skills/destinations')).body;
    expect(unavailable).toContain('Claude Desktop');
  });

  it('ignores a workspace sent by the client', async () => {
    const other = mkdtempSync(join(tmpdir(), 'aidit-other-'));
    const path = join(other, 'r-skills', 'x', 'SKILL.md');
    await api('/skills/file', { path, content: 'x', cwd: other });
    expect(existsSync(path)).toBe(false);
  });
});
