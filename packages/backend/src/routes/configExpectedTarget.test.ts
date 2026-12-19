import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from '../server.js';
import { upsertEntry } from '../db/pathRegistry.js';
import { setSetting } from '../db/settings.js';

function configWith(name: string): string {
  return (
    JSON.stringify({ mcpServers: { [name]: { command: 'echo', args: [name] } } }, null, 2) + '\n'
  );
}

async function listen(server: http.Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

describe('config write expectedAbsolutePath guard', () => {
  const root = mkdtempSync(join(tmpdir(), 'aidit-routes-expected-target-'));
  const projA = join(root, 'a');
  const projB = join(root, 'b');
  const fileA = join(projA, '.mcp.json');
  const fileB = join(projB, '.mcp.json');
  const entryId = 'expected-target-project-mcp';
  let server: http.Server;
  let port: number;

  beforeAll(async () => {
    mkdirSync(projA);
    mkdirSync(projB);
    writeFileSync(fileA, configWith('same'));
    writeFileSync(fileB, configWith('same'));
    const sharedMtime = new Date('2024-01-01T00:00:00.000Z');
    utimesSync(fileA, sharedMtime, sharedMtime);
    utimesSync(fileB, sharedMtime, sharedMtime);
    upsertEntry({
      id: entryId,
      label: 'Expected target project MCP',
      path: '.mcp.json',
      type: 'mcp-config',
      agent: 'claude-code',
      scope: 'project',
      source: 'user',
      enabled: true,
    });
    const distDir = mkdtempSync(join(tmpdir(), 'aidit-routes-expected-dist-'));
    writeFileSync(join(distDir, 'index.html'), '<!doctype html><title>aidit</title>');
    ({ httpServer: server } = createServer({ frontendDistPath: distDir }));
    port = await listen(server);
  });

  afterAll(() => {
    setSetting('active_project_dir', null);
    server.closeAllConnections();
    server.close();
  });

  const base = () => `http://127.0.0.1:${port}`;

  it('rejects PATCH when workspace switch resolves to another project with the same mtime', async () => {
    const cwdA = encodeURIComponent(projA);
    const cwdB = encodeURIComponent(projB);
    const loadedA = (await (await fetch(`${base()}/api/config/${entryId}?cwd=${cwdA}`)).json()) as {
      lastModified: string;
    };
    const loadedB = (await (await fetch(`${base()}/api/config/${entryId}?cwd=${cwdB}`)).json()) as {
      lastModified: string;
    };
    expect(loadedA.lastModified).toBe(loadedB.lastModified);

    // A stale client loaded project A, but the active workspace now points at B.
    setSetting('active_project_dir', projB);
    const conflict = await fetch(`${base()}/api/config/${entryId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: configWith('wrong-project'),
        expectedLastModified: loadedA.lastModified,
        expectedAbsolutePath: fileA,
      }),
    });
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as { error: string }).error).toBe('conflict');
    expect(readFileSync(fileA, 'utf-8')).toBe(configWith('same'));
    expect(readFileSync(fileB, 'utf-8')).toBe(configWith('same'));

    const invalid = await fetch(`${base()}/api/config/${entryId}?cwd=${cwdB}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: configWith('invalid'),
        expectedLastModified: loadedB.lastModified,
        expectedAbsolutePath: 42,
      }),
    });
    expect(invalid.status).toBe(400);

    const ok = await fetch(`${base()}/api/config/${entryId}?cwd=${cwdA}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: configWith('project-a-edit'),
        expectedLastModified: loadedA.lastModified,
        expectedAbsolutePath: fileA,
      }),
    });
    expect(ok.status).toBe(200);
    expect(readFileSync(fileA, 'utf-8')).toBe(configWith('project-a-edit'));
    expect(readFileSync(fileB, 'utf-8')).toBe(configWith('same'));
  });

  it('rejects servers API writes against a mismatched expectedAbsolutePath', async () => {
    const cwdA = encodeURIComponent(projA);
    const cwdB = encodeURIComponent(projB);
    const loadedB = (await (await fetch(`${base()}/api/config/${entryId}?cwd=${cwdB}`)).json()) as {
      lastModified: string;
    };
    const loadedA = (await (await fetch(`${base()}/api/config/${entryId}?cwd=${cwdA}`)).json()) as {
      lastModified: string;
    };

    const conflict = await fetch(`${base()}/api/config/${entryId}/servers?cwd=${cwdB}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        op: 'upsert',
        server: { name: 'extra', transport: 'stdio', command: 'echo', enabled: true },
        expectedLastModified: loadedB.lastModified,
        expectedAbsolutePath: fileA,
      }),
    });
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as { error: string }).error).toBe('conflict');
    expect(readFileSync(fileB, 'utf-8')).toBe(configWith('same'));

    const ok = await fetch(`${base()}/api/config/${entryId}/servers?cwd=${cwdA}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        op: 'upsert',
        server: { name: 'extra', transport: 'stdio', command: 'echo', enabled: true },
        expectedLastModified: loadedA.lastModified,
        expectedAbsolutePath: fileA,
      }),
    });
    expect(ok.status).toBe(200);
    expect(readFileSync(fileA, 'utf-8')).toContain('"extra"');
    expect(readFileSync(fileB, 'utf-8')).toBe(configWith('same'));

    // Backwards compatibility: omitting expectedAbsolutePath still works.
    const updatedA = (await (
      await fetch(`${base()}/api/config/${entryId}?cwd=${cwdA}`)
    ).json()) as {
      lastModified: string;
    };
    const legacy = await fetch(`${base()}/api/config/${entryId}/servers?cwd=${cwdA}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        op: 'upsert',
        server: { name: 'legacy', transport: 'stdio', command: 'echo', enabled: true },
        expectedLastModified: updatedA.lastModified,
      }),
    });
    expect(legacy.status).toBe(200);
    expect(readFileSync(fileA, 'utf-8')).toContain('"legacy"');
  });
});
