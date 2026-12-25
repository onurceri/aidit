import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';

// Env (AIDIT_DATA_DIR, AIDIT_DB_PATH) is set by src/test/setup.ts before any import.
vi.mock('../watcher/fileWatcher.js', () => ({ reinitializeWatcher: async () => {} }));
const { createServer } = await import('../server.js');
const { setSetting } = await import('../db/settings.js');
const { DATA_DIR } = await import('../dataDir.js');

const dir = join(DATA_DIR, 'backups', 'path-registry');
const mode = (path: string) => statSync(path).mode & 0o777;

describe('path registry backups', () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    ({ httpServer: server } = createServer());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/paths`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    rmSync(dir, { recursive: true, force: true });
    setSetting('backup_retention', 10);
  });

  async function save(): Promise<void> {
    const registry = await (await fetch(url)).text();
    const res = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: registry,
    });
    expect(res.status).toBe(200);
  }

  it.skipIf(process.platform === 'win32')('creates owner-only directories and files', async () => {
    await save();
    expect(mode(dir)).toBe(0o700);
    expect(mode(join(dir, readdirSync(dir)[0]))).toBe(0o600);
  });

  it('keeps one file per save, even within the same millisecond', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await save();
      await save();
    } finally {
      vi.useRealTimers();
    }
    expect(readdirSync(dir)).toHaveLength(2);
  });

  it('prunes to backup_retention, leaving unrelated files alone', async () => {
    mkdirSync(dir, { recursive: true });
    const old = [
      '2020-01-01T00-00-00-000Z.json',
      '2020-01-02T00-00-00-000Z-0123abcd.json',
      '2020-01-03T00-00-00-000Z.json',
    ];
    const unrelated = ['notes.json', '2020-01-01T00-00-00-000Z.json.keep'];
    for (const name of [...old, ...unrelated]) writeFileSync(join(dir, name), '{}');
    setSetting('backup_retention', 2);

    await save();

    const names = readdirSync(dir);
    expect(names).toEqual(expect.arrayContaining([...unrelated, old[2]]));
    expect(names).not.toContain(old[0]);
    expect(names).not.toContain(old[1]);
    expect(names).toHaveLength(unrelated.length + 2);
    if (process.platform !== 'win32') expect(mode(join(dir, old[2]))).toBe(0o600);
  });

  it('always keeps the backup it has just written', async () => {
    setSetting('backup_retention', 1);
    await save();
    await save();
    expect(readdirSync(dir)).toHaveLength(1);
  });
});
