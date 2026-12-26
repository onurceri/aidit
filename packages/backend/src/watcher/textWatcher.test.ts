import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

vi.mock('./wsServer.js', () => ({ broadcast: vi.fn() }));

const { broadcast } = await import('./wsServer.js');
const { setSetting } = await import('../db/settings.js');
const { startTextWatcher, stopTextWatcher, watchLinkTargets } = await import('./textWatcher.js');

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'aidit-text-watch-')));
const seen = () =>
  vi.mocked(broadcast).mock.calls.map(([e]) => 'absolutePath' in e && e.absolutePath);

async function watch(): Promise<string> {
  process.env.HOME = temp();
  const project = temp();
  mkdirSync(join(project, 'packages/api'), { recursive: true });
  mkdirSync(join(project, 'node_modules/x'), { recursive: true });
  mkdirSync(join(project, 'docs'));
  writeFileSync(join(project, 'docs/shared.md'), 'a');
  symlinkSync('docs/shared.md', join(project, 'CLAUDE.md'));
  setSetting('active_project_dir', project);
  const watcher = startTextWatcher();
  await new Promise<void>((done) => watcher.once('ready', () => done()));
  // macOS can still report the files created just before the watcher started.
  await new Promise((done) => setTimeout(done, 700));
  vi.mocked(broadcast).mockClear();
  return project;
}

describe('text watcher', () => {
  afterEach(stopTextWatcher);

  it('notices prompts and commands in folders that did not exist at the start', async () => {
    const project = await watch();
    const files = [
      join(project, '.aidit/prompts/a.md'),
      join(project, '.claude/commands/git/b.md'),
      join(project, '.gemini/commands/c.toml'),
      join(realpathSync(process.env.HOME as string), '.gemini/commands/d.toml'),
      join(realpathSync(process.env.HOME as string), '.claude/commands/e.md'),
    ];
    for (const file of files) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(join(dirname(file), 'other.json'), '{}');
      writeFileSync(file, 'x');
    }
    writeFileSync(join(project, '.claude/settings.json'), '{}');
    writeFileSync(join(process.env.HOME as string, '.claude/history.jsonl'), 'x');
    await vi.waitFor(() => expect([...new Set(seen())].sort()).toEqual([...files].sort()), 5000);
  });

  it('announces instruction files being added, replaced and removed, and nothing else', async () => {
    const project = await watch();
    const file = join(project, 'packages/api/AGENTS.md');
    writeFileSync(join(project, 'node_modules/x/AGENTS.md'), 'dependency');
    writeFileSync(join(project, 'README.md'), 'other');
    writeFileSync(file, 'one');
    await vi.waitFor(() => expect(seen()).toEqual([file]), 4000);

    // Editors often save by renaming a new file over the old one.
    writeFileSync(join(project, 'packages/api/tmp'), 'longer text');
    renameSync(join(project, 'packages/api/tmp'), file);
    await vi.waitFor(() => expect(seen().length).toBeGreaterThan(1), 4000);

    vi.mocked(broadcast).mockClear();
    unlinkSync(file);
    await vi.waitFor(() => expect(seen()).toContain(file), 4000);
    expect(seen().every((path) => path === file)).toBe(true);
  }, 15000);

  it('notices edits to the real file behind a listed link', async () => {
    const project = await watch();
    const shared = join(project, 'docs/shared.md');
    watchLinkTargets([shared]);
    await new Promise((done) => setTimeout(done, 500));
    writeFileSync(shared, 'edited');
    await vi.waitFor(() => expect(seen()).toContain(shared), 4000);
  }, 15000);
});
