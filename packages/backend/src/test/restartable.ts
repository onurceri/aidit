import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';

export type Body = Record<string, unknown>;

/**
 * aidit on a database file in a throwaway home, with a real restart: modules are
 * loaded again, so nothing that only lives in memory survives.
 */
export async function createRestartableApp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aidit-restart-')));
  const home = join(root, 'home');
  const workspace = join(root, 'one', 'project');
  const otherWorkspace = join(root, 'two', 'project');
  for (const dir of [home, workspace, otherWorkspace]) mkdirSync(dir, { recursive: true });
  const dbPath = join(root, 'data', 'aidit.db');
  vi.stubEnv('HOME', home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
  vi.stubEnv('AIDIT_DATA_DIR', join(root, 'data'));
  vi.stubEnv('AIDIT_DB_PATH', dbPath);

  let server: http.Server | undefined;
  let database: { close: () => void } | undefined;

  async function stop(): Promise<void> {
    if (server) await new Promise((resolve) => server?.close(resolve));
    server?.closeAllConnections();
    server = undefined;
    database?.close();
    database = undefined;
  }

  async function start(): Promise<void> {
    await stop();
    vi.resetModules();
    const { DATA_DIR } = await import('../dataDir.js');
    if (!DATA_DIR.startsWith(root)) throw new Error('Tests must not use the real data directory');
    ({ db: database } = await import('../db/db.js'));
    const { createServer } = await import('../server.js');
    server = createServer().httpServer;
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  }

  async function api(path: string, body?: Body, method = body ? 'POST' : 'GET') {
    const { port } = server?.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text) as Body };
  }

  return { root, home, workspace, otherWorkspace, dbPath, start, stop, api };
}
