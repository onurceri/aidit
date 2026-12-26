import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { broadcast } from './wsServer.js';
import { closeWatcher, initializeWatcher } from './fileWatcher.js';
import { replaceAll } from '../db/pathRegistry.js';

vi.mock('./wsServer.js', () => ({ broadcast: vi.fn() }));

afterEach(async () => {
  await closeWatcher();
  replaceAll([]);
});

const calls = () => vi.mocked(broadcast).mock.calls.map(([event]) => event);
const ids = (name: string) =>
  calls().flatMap((e) => (e.event === name && 'pathEntryId' in e ? [e.pathEntryId] : []));

it('notices configs and skills whose folders are created while aidit runs', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aidit-watch-missing-')));
  mkdirSync(join(root, '.present'));
  const files = {
    direct: join(root, '.present/mcp.json'),
    one: join(root, '.one/mcp.json'),
    deep: join(root, '.two/settings/mcp.json'),
    skills: join(root, '.three/skills/review/SKILL.md'),
    'present-skills': join(root, '.present/skills/review/SKILL.md'),
    glob: join(root, '.four/servers/alpha.yaml'),
  };
  const paths: Record<keyof typeof files, string> = {
    ...files,
    skills: join(root, '.three/skills'),
    'present-skills': join(root, '.present/skills'),
    glob: join(root, '.four/servers/*.yaml'),
  };
  replaceAll(
    Object.entries(paths).map(([id, path]) => ({
      id,
      label: id,
      path,
      type: id.includes('skills') ? ('skills-dir' as const) : ('mcp-config' as const),
      agent: null,
      scope: 'global' as const,
      source: 'user' as const,
      enabled: true,
    })),
  );
  initializeWatcher();
  await new Promise((done) => setTimeout(done, 700));
  vi.mocked(broadcast).mockClear();

  for (const file of Object.values(files)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(join(dirname(file), 'other.txt'), 'x');
    writeFileSync(file, 'a: 1');
  }
  mkdirSync(join(root, 'unrelated/.one'), { recursive: true });
  writeFileSync(join(root, 'unrelated/.one/mcp.json'), '{}');

  const all = Object.keys(files).sort();
  await vi.waitFor(() => expect([...new Set(ids('config:added'))].sort()).toEqual(all), 5000);
  expect(calls().some((e) => 'absolutePath' in e && e.absolutePath.includes('unrelated'))).toBe(
    false,
  );

  vi.mocked(broadcast).mockClear();
  for (const file of Object.values(files)) writeFileSync(file, 'a: changed');
  await vi.waitFor(() => expect([...new Set(ids('config:changed'))].sort()).toEqual(all), 5000);
}, 15000);
