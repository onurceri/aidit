import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { CopyTargetKind, PromptDetails, PromptsResponse } from '../../../shared/prompts.js';

const { createServer } = await import('../server.js');
const { setSetting } = await import('../db/settings.js');
const { libraryRoots } = await import('../prompts/library.js');
const { initializeRegistry } = await import('../registry/pathRegistry.js');

let server: http.Server;
let home: string;
let project: string;

type Body = Record<string, unknown>;

async function api(method: string, path: string, body?: Body) {
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as Body };
}

const list = async () => (await api('GET', '/prompts')).body as unknown as PromptsResponse;
const open = (id: string) => api('GET', `/prompts/file?id=${encodeURIComponent(id)}`);
const save = (id: string, content: string, expectedContentHash: unknown, extra: Body = {}) =>
  api('POST', '/prompts/file', { id, content, expectedContentHash, ...extra });
const planFor = async (id: string, target: CopyTargetKind) =>
  ((await open(id)).body.details as PromptDetails).copies[target];

function put(path: string, content: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

const tempDir = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `aidit-${name}-`)));

beforeAll(async () => {
  initializeRegistry();
  ({ httpServer: server } = createServer());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(() => {
  server.close();
});
beforeEach(() => {
  home = tempDir('home');
  process.env.HOME = home;
  project = tempDir('project');
  setSetting('active_project_dir', project);
  // The data folder is fixed for the whole run, so only its prompts are cleared.
  const { global } = libraryRoots();
  if (existsSync(global)) readdirSync(global).forEach((name) => unlinkSync(join(global, name)));
});

describe('prompt library', () => {
  it('creates the project folder on the first save only, and never touches .gitignore', async () => {
    const ignore = put(join(project, '.gitignore'), 'dist\n');
    expect((await list()).libraryFolders.map((folder) => folder.problem)).toEqual([null, null]);
    expect((await open('library:project:review.md')).status).toBe(404);
    expect(existsSync(join(project, '.aidit'))).toBe(false);

    const text = '---\ntitle: "Review"\n---\n\nReview {{branch}}\n';
    const saved = await save('library:project:review.md', text, null);
    expect(saved.status).toBe(200);
    expect(readFileSync(join(project, '.aidit/prompts/review.md'), 'utf-8')).toBe(text);
    expect(readFileSync(ignore, 'utf-8')).toBe('dist\n');

    await api('POST', '/undo', { undoId: saved.body.undoId });
    expect(existsSync(join(project, '.aidit'))).toBe(false);
  });

  it('keeps the same title in both scopes apart and refuses a silent overwrite', async () => {
    const text = '---\ntitle: Same\n---\n\nx';
    await save('library:project:same.md', text, null);
    await save('library:global:same.md', text, null);
    const { library } = await list();
    expect(library.map((p) => [p.title, p.scope])).toEqual([
      ['Same', 'global'],
      ['Same', 'project'],
    ]);
    expect((await save('library:project:same.md', 'other', null)).status).toBe(409);
  });

  it('lists a file made in another editor, whatever its name', async () => {
    put(join(project, '.aidit/prompts/Kod inceleme (kısa).md'), 'Plain text');
    const [prompt] = (await list()).library;
    expect(prompt.title).toBe('Kod inceleme (kısa)');
    expect((await open(prompt.id)).body).toMatchObject({ content: 'Plain text' });
  });

  it('deletes only the version that was shown, and can bring it back', async () => {
    const file = put(join(project, '.aidit/prompts/My prompt.md'), 'one');
    const id = 'library:project:My prompt.md';
    const { contentHash, realPath } = (await open(id)).body;
    const remove = (hash: unknown) =>
      api('POST', '/prompts/delete', { id, expectedContentHash: hash, expectedRealPath: realPath });

    expect((await remove(undefined)).status).toBe(400);
    expect((await remove(null)).status).toBe(400);
    writeFileSync(file, 'two');
    expect((await remove(contentHash)).status).toBe(409);
    expect(readFileSync(file, 'utf-8')).toBe('two');

    const deleted = await remove((await open(id)).body.contentHash);
    expect(deleted.status).toBe(200);
    expect(existsSync(file)).toBe(false);
    const restored = await api('POST', '/prompts/restore', {
      id,
      filename: deleted.body.backup,
      expectedContentHash: null,
    });
    expect(restored.status).toBe(200);
    expect(readFileSync(file, 'utf-8')).toBe('two');
  });

  it('does not follow links out of the folder', async () => {
    const secret = put(join(tempDir('outside'), 'secret.md'), 'secret');
    mkdirSync(join(project, '.aidit/prompts'), { recursive: true });
    symlinkSync(secret, join(project, '.aidit/prompts/link.md'));
    expect((await list()).library[0].problem).toContain('link');
    expect((await open('library:project:link.md')).status).toBe(403);

    const other = tempDir('project');
    symlinkSync(dirname(secret), join(other, '.aidit'));
    setSetting('active_project_dir', other);
    const { library, libraryFolders } = await list();
    expect(library).toEqual([]);
    expect(libraryFolders.find((folder) => folder.scope === 'project')?.problem).toContain('link');
    expect((await save('library:project:new.md', 'x', null)).status).toBe(403);
  });

  it.each([
    'library:project:../x.md',
    'library:project:a/b.md',
    'library:other:x.md',
    'library:global:x.txt',
    '/etc/x.md',
  ])('refuses the id %s', async (id) => {
    expect((await open(id)).status).toBe(403);
    expect((await save(id, 'x', null)).status).toBe(403);
  });
});

describe('slash commands', () => {
  it('lists each source with the name that starts it', async () => {
    put(
      join(home, '.claude/commands/frontend/component.md'),
      '---\ndescription: Make\nargument-hint: [name]\n---\nMake $ARGUMENTS',
    );
    put(
      join(project, '.gemini/commands/git/commit.toml'),
      'description = "Commit"\nprompt = "Commit {{args}}"',
    );
    put(
      join(project, '.claude/skills/deploy/SKILL.md'),
      '---\nname: deploy\ndescription: D\n---\nx',
    );
    put(
      join(project, '.claude/skills/quiet/SKILL.md'),
      '---\nname: quiet\nuser-invocable: false\n---\nx',
    );
    const { commands, hiddenCommands } = await list();
    expect(commands.map((c) => [c.invocation, c.tool, c.source, c.scope, c.parameters])).toEqual([
      ['/deploy', 'claude-code', 'skill', 'project', []],
      ['/frontend:component', 'claude-code', 'command', 'global', ['$ARGUMENTS']],
      ['/git:commit', 'gemini-cli', 'command', 'project', ['{{args}}']],
    ]);
    expect(commands[1].argumentHint).toBe('[name]');
    expect(hiddenCommands).toEqual([join(project, '.claude/skills/quiet/SKILL.md')]);
  });

  it('keeps entries with one name apart and says which one is used', async () => {
    put(join(project, '.claude/commands/review.md'), 'a');
    put(join(home, '.claude/skills/review/SKILL.md'), '---\nname: review\n---\nb');
    put(join(home, '.gemini/commands/review.toml'), 'prompt = "c"');
    put(join(project, '.gemini/commands/review.toml'), 'prompt = "d"');
    put(join(home, '.claude/commands/twice.md'), 'e');
    put(join(project, '.claude/commands/twice.md'), 'f');
    const { commands } = await list();
    const notes = (path: string) => commands.find((c) => c.path === path)?.notes.join(' ');
    expect(commands).toHaveLength(6);
    expect(notes(join(project, '.claude/commands/review.md'))).toContain('Not used: a skill');
    expect(notes(join(home, '.gemini/commands/review.toml'))).toContain('Not used in this project');
    expect(notes(join(project, '.claude/commands/twice.md'))).toContain('does not say');
  });

  it('counts a skill linked from two places once', async () => {
    const skill = put(join(home, '.claude/skills/shared/SKILL.md'), '---\nname: shared\n---\nx');
    mkdirSync(join(project, '.claude/skills'), { recursive: true });
    symlinkSync(dirname(skill), join(project, '.claude/skills/shared'));
    const { commands } = await list();
    expect(commands).toHaveLength(1);
    expect(commands[0].notes.join(' ')).toContain('Also linked from');
  });

  it('shows prompts that would run something as text, and runs nothing', async () => {
    const marker = join(project, 'ran');
    put(join(project, '.claude/commands/run.md'), `Now: !\`touch ${marker}\` and @${marker}`);
    put(join(project, '.gemini/commands/run.toml'), `prompt = "!{touch ${marker}} @{/etc/hosts}"`);
    await list();
    for (const [id, target] of [
      ['claude-code:project:run.md', 'gemini-cli'],
      ['gemini-cli:project:run.toml', 'claude-code'],
    ] as const) {
      const plan = await planFor(id, target);
      expect(plan.text).toBeNull();
      expect(plan.problems.join(' ')).toContain('shell');
      expect((await planFor(id, 'library')).kind).toBe('text_only');
    }
    expect(existsSync(marker)).toBe(false);
  });

  it('opens a command linked between commands folders, but none linked from elsewhere', async () => {
    const shared = put(join(home, '.claude/commands/shared.md'), 'shared');
    const outside = put(join(tempDir('outside'), 'notes.md'), 'private');
    mkdirSync(join(project, '.claude/commands'), { recursive: true });
    symlinkSync(shared, join(project, '.claude/commands/shared.md'));
    symlinkSync(outside, join(project, '.claude/commands/notes.md'));
    const opened = await open('claude-code:project:shared.md');
    expect(opened.body).toMatchObject({ realPath: shared, requiresGlobalConfirm: true });
    expect((await open('claude-code:project:notes.md')).status).toBe(403);
    expect((await list()).commands.find((c) => c.invocation === '/notes')?.problem).toContain(
      'link',
    );

    // A project folder that is itself a link out of the project gives no access either.
    const other = tempDir('project');
    mkdirSync(join(other, '.claude'));
    symlinkSync(dirname(outside), join(other, '.claude/commands'));
    setSetting('active_project_dir', other);
    expect((await open('claude-code:project:notes.md')).status).toBe(403);
  });

  it('keeps comments and settings in an edit, and refuses TOML that Gemini could not load', async () => {
    const text = '# Team command\nprompt = "Old" # keep\ndescription = "D"\n';
    const file = put(join(project, '.gemini/commands/a.toml'), text);
    const id = 'gemini-cli:project:a.toml';
    const { contentHash } = (await open(id)).body;
    expect((await save(id, 'prompt = ', contentHash)).body.error).toBe('invalid_content');
    expect((await save(id, 'description = "x"', contentHash)).body.error).toBe('invalid_content');
    expect(readFileSync(file, 'utf-8')).toBe(text);
    const next = text.replace('Old', 'New');
    expect((await save(id, next, contentHash)).status).toBe(200);
    expect(readFileSync(file, 'utf-8')).toBe(next);
  });

  it('installs a converted command, reads it back as that tool would, and undoes it', async () => {
    const source = put(join(project, '.claude/commands/aidit-review.md'), 'Review $ARGUMENTS');
    const { text } = await planFor('claude-code:project:aidit-review.md', 'gemini-cli');
    const id = 'gemini-cli:global:aidit-review.toml';
    const extra = { sourceId: 'claude-code:project:aidit-review.md' };
    expect((await save(id, text as string, null, extra)).status).toBe(403);
    const saved = await save(id, text as string, null, { ...extra, confirmGlobal: true });
    expect(saved.status).toBe(200);
    const added = (await list()).commands.find((c) => c.id === id);
    expect(added).toMatchObject({ invocation: '/aidit-review', parameters: ['{{args}}'] });
    expect((saved.body.details as PromptDetails).prompt).toBe('Review {{args}}');
    expect(readFileSync(source, 'utf-8')).toBe('Review $ARGUMENTS');
    await api('POST', '/undo', { undoId: saved.body.undoId });
    expect(existsSync(join(home, '.gemini'))).toBe(false);
  });

  it.each([
    'claude-code:project:../x.md',
    'claude-code:project:a/../../x.md',
    'claude-code:project:x.toml',
    'claude-code:project:.hidden.md',
    'gemini-cli:project:x.md',
    'cursor:project:x.md',
    'skill:/etc/x/SKILL.md',
  ])('refuses the id %s', async (id) => {
    expect((await save(id, 'prompt = "x"', null, { confirmGlobal: true })).status).toBe(403);
  });

  it('does not delete commands', async () => {
    put(join(project, '.claude/commands/a.md'), 'a');
    const { contentHash } = (await open('claude-code:project:a.md')).body;
    const result = await api('POST', '/prompts/delete', {
      id: 'claude-code:project:a.md',
      expectedContentHash: contentHash,
    });
    expect(result.status).toBe(403);
  });
});
