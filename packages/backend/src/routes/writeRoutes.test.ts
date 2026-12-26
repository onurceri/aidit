import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from '../server.js';
import { upsertEntry } from '../db/pathRegistry.js';
import { canonicalizePath } from '../canonicalPath.js';
import { safeWrite } from '../writer/safeWriter.js';

function configWith(name: string): string {
  return (
    JSON.stringify({ mcpServers: { [name]: { command: 'echo', args: [name] } } }, null, 2) + '\n'
  );
}

async function listen(server: http.Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

describe('write config routes', () => {
  const root = mkdtempSync(join(tmpdir(), 'aidit-routes-write-'));
  const projA = join(root, 'a');
  const projB = join(root, 'b');
  const entryId = 'routes-test-project-mcp';
  let server: http.Server;
  let port: number;

  beforeAll(async () => {
    mkdirSync(projA);
    mkdirSync(projB);
    writeFileSync(join(projA, '.mcp.json'), configWith('initial-a'));
    writeFileSync(join(projB, '.mcp.json'), configWith('initial-b'));
    upsertEntry({
      id: entryId,
      label: 'Routes project MCP',
      path: '.mcp.json',
      type: 'mcp-config',
      agent: 'claude-code',
      scope: 'project',
      source: 'user',
      enabled: true,
    });
    const distDir = mkdtempSync(join(tmpdir(), 'aidit-routes-dist-'));
    writeFileSync(join(distDir, 'index.html'), '<!doctype html><title>aidit</title>');
    ({ httpServer: server } = createServer({ frontendDistPath: distDir }));
    port = await listen(server);
  });

  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  const base = () => `http://127.0.0.1:${port}`;

  it('rejects stale expectedLastModified on PATCH with 409 and writes when current', async () => {
    const cwd = encodeURIComponent(projA);
    const before = await fetch(`${base()}/api/config/${entryId}?cwd=${cwd}`);
    expect(before.status).toBe(200);
    const loaded = (await before.json()) as { lastModified: string };

    const stale = new Date(Date.parse(loaded.lastModified) - 1000).toISOString();
    const conflict = await fetch(`${base()}/api/config/${entryId}?cwd=${cwd}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: configWith('stale'), expectedLastModified: stale }),
    });
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as { error: string }).error).toBe('conflict');
    expect(readFileSync(join(projA, '.mcp.json'), 'utf-8')).toBe(configWith('initial-a'));

    const invalid = await fetch(`${base()}/api/config/${entryId}?cwd=${cwd}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: configWith('bad'), expectedLastModified: 'not-a-date' }),
    });
    expect(invalid.status).toBe(400);

    const ok = await fetch(`${base()}/api/config/${entryId}?cwd=${cwd}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: configWith('from-route'),
        expectedLastModified: loaded.lastModified,
      }),
    });
    expect(ok.status).toBe(200);
    const updated = (await ok.json()) as { lastModified: string; raw: string };
    expect(updated.raw).toBe(configWith('from-route'));

    const staleAgain = new Date(Date.parse(updated.lastModified) - 1000).toISOString();
    const serversConflict = await fetch(`${base()}/api/config/${entryId}/servers?cwd=${cwd}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        op: 'upsert',
        server: { name: 'extra', transport: 'stdio', command: 'echo', enabled: true },
        expectedLastModified: staleAgain,
      }),
    });
    expect(serversConflict.status).toBe(409);
    expect(readFileSync(join(projA, '.mcp.json'), 'utf-8')).toBe(configWith('from-route'));

    const serversOk = await fetch(`${base()}/api/config/${entryId}/servers?cwd=${cwd}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        op: 'upsert',
        server: { name: 'extra', transport: 'stdio', command: 'echo', enabled: true },
        expectedLastModified: updated.lastModified,
      }),
    });
    expect(serversOk.status).toBe(200);
    const final = (await serversOk.json()) as { raw: string };
    expect(final.raw).toContain('"extra"');
  });

  it('refuses to create a server over an existing one, but still replaces on request', async () => {
    const url = `${base()}/api/config/${entryId}/servers?cwd=${encodeURIComponent(projA)}`;
    const upsert = (command: string, create?: boolean) =>
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          op: 'upsert',
          server: { name: 'taken', transport: 'stdio', command, enabled: true },
          create,
        }),
      });
    const file = () => readFileSync(join(projA, '.mcp.json'), 'utf-8');

    expect((await upsert('first', true)).status).toBe(200);
    const duplicate = await upsert('second', true);
    expect(duplicate.status).toBe(409);
    expect(((await duplicate.json()) as { message: string }).message).toContain('already exists');
    expect(file()).toContain('"first"');

    // Compare copy and bulk apply overwrite on purpose.
    expect((await upsert('third')).status).toBe(200);
    expect(file()).toContain('"third"');
  });

  it('lists backups and history only for the requested project target', async () => {
    // Create a write in project B too, so both targets have scoped backups/history.
    safeWrite(entryId, configWith('project-b-edit'), 'user_json', projB);
    const contentBBefore = readFileSync(join(projB, '.mcp.json'), 'utf-8');
    const targetA = canonicalizePath(join(projA, '.mcp.json'));
    const backupA = await (
      await fetch(`${base()}/api/backups/${entryId}?cwd=${encodeURIComponent(projA)}`)
    ).json();
    const backupB = await (
      await fetch(`${base()}/api/backups/${entryId}?cwd=${encodeURIComponent(projB)}`)
    ).json();
    const backupsA = (backupA as { backups: Array<{ filename: string }> }).backups;
    const backupsB = (backupB as { backups: Array<{ filename: string }> }).backups;
    expect(backupsA.length).toBeGreaterThan(0);
    expect(backupsB.length).toBeGreaterThan(0);
    expect(backupsA.some((b) => backupsB.some((o) => o.filename === b.filename))).toBe(false);

    const historyA = await (
      await fetch(`${base()}/api/config/${entryId}/history?cwd=${encodeURIComponent(projA)}`)
    ).json();
    const entriesA = (historyA as { entries: Array<{ id: number }> }).entries;
    expect(entriesA.length).toBeGreaterThan(0);

    const detailWrongTarget = await fetch(
      `${base()}/api/config/${entryId}/history/${entriesA[0].id}?cwd=${encodeURIComponent(projB)}`,
    );
    expect(detailWrongTarget.status).toBe(404);

    const restoreCross = await fetch(
      `${base()}/api/config/${entryId}/history/${entriesA[0].id}/restore`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd: projB }),
      },
    );
    expect(restoreCross.status).toBe(404);

    // Restoring project A's backup through the backup route with cwd B must fail.
    const crossBackup = await fetch(`${base()}/api/backups/${entryId}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: backupsA[0].filename, cwd: projB }),
    });
    expect(crossBackup.status).not.toBe(200);
    expect(readFileSync(join(projB, '.mcp.json'), 'utf-8')).toBe(contentBBefore);
    expect(targetA).not.toBe(canonicalizePath(join(projB, '.mcp.json')));
  });
});
