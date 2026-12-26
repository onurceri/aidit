import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { createRestartableApp } from '../test/restartable.js';
import { MIGRATIONS } from './migrations.js';

let app: Awaited<ReturnType<typeof createRestartableApp>>;
afterEach(async () => {
  await app.stop();
  vi.unstubAllEnvs();
  rmSync(app.root, { recursive: true, force: true });
});

it('upgrades a 0.3.0 database and keeps its settings, write log and backups', async () => {
  app = await createRestartableApp();
  const file = join(app.workspace, 'old.json');
  const oldText = '{"mcpServers":{"old":{"command":"x"}}}';
  writeFileSync(file, '{"mcpServers":{}}');
  mkdirSync(dirname(app.dbPath), { recursive: true });
  const old = new DatabaseSync(app.dbPath);
  for (const sql of MIGRATIONS.slice(0, 2)) old.exec(sql);
  old.exec('PRAGMA user_version = 2');
  const setting = old.prepare(`INSERT INTO settings VALUES (?, ?, '2026')`);
  setting.run('active_project_dir', app.workspace);
  setting.run('backup_retention', '7');
  old.exec(`INSERT INTO path_registry VALUES
    ('old', 'Old', 'old.json', 'mcp-config', NULL, 'project', 'user', 1, 0)`);
  old
    .prepare(
      `INSERT INTO write_log (written_at, path_entry_id, absolute_path, backup_path,
        content_before, content_after, triggered_by) VALUES ('2026', 'old', ?, '', '', ?, 'user_json')`,
    )
    .run(file, oldText);
  old.close();
  const key = createHash('sha256').update(file).digest('hex');
  const backups = join(app.root, 'data', 'backups', 'old', key);
  mkdirSync(backups, { recursive: true });
  writeFileSync(join(backups, '2026-01-01T00-00-00-000Z.bak'), oldText);

  await app.start();
  expect((await app.api('/settings')).body).toMatchObject({ backup_retention: 7 });
  const { entries } = (await app.api('/config/old/history')).body as {
    entries: { id: number; operationId: null }[];
  };
  expect(entries).toMatchObject([{ operationId: null }]);
  expect((await app.api('/history')).body.entries).toEqual([]);
  const restore = { filename: '2026-01-01T00-00-00-000Z.bak' };
  expect((await app.api('/backups/old/restore', restore)).status).toBe(200);
  expect(readFileSync(file, 'utf-8')).toBe(oldText);
  expect((await app.api('/history')).body.entries).toHaveLength(1);
  if (process.platform !== 'win32') expect(statSync(app.dbPath).mode & 0o077).toBe(0);
});
