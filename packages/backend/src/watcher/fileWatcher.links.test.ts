import chokidar from 'chokidar';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { broadcast } from './wsServer.js';
import { closeWatcher, initializeWatcher } from './fileWatcher.js';
import { replaceAll } from '../db/pathRegistry.js';

vi.mock('./wsServer.js', () => ({ broadcast: vi.fn() }));

afterEach(async () => {
  await closeWatcher();
  vi.restoreAllMocks();
  replaceAll([]);
});

it('announces a skill folder that is linked into a skills directory', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aidit-watch-links-')));
  const skills = join(root, 'skills');
  const shared = join(root, 'shared', 'linked');
  mkdirSync(skills);
  mkdirSync(shared, { recursive: true });
  writeFileSync(join(shared, 'SKILL.md'), '# Linked\n');
  replaceAll([
    {
      id: 'user-skills',
      label: 'Skills',
      path: skills,
      type: 'skills-dir',
      agent: null,
      scope: 'global',
      source: 'user',
      enabled: true,
    },
  ]);

  const watch = vi.spyOn(chokidar, 'watch');
  initializeWatcher();
  const watcher = watch.mock.results[0]!.value as chokidar.FSWatcher;
  await new Promise<void>((resolve) => watcher.once('ready', () => resolve()));

  symlinkSync(shared, join(skills, 'linked'));

  await vi.waitFor(
    () =>
      expect(vi.mocked(broadcast)).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'config:added', pathEntryId: 'user-skills' }),
      ),
    { timeout: 4000 },
  );
});
