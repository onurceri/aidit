import { describe, expect, it } from 'vitest';
import type { CopyPlan, PromptDetails, PromptsResponse } from '../../../shared/prompts.js';
import { filterCommands, nameFromId, promptCopyOptions, promptSlug } from './prompts';

const plan = (text: string | null, kind: CopyPlan['kind']): CopyPlan => ({
  text,
  kind,
  problems: text === null ? ['It runs shell commands.'] : [],
  notes: [],
});
const details: PromptDetails = {
  prompt: 'x',
  copies: {
    'claude-code': plan('x', 'direct'),
    'gemini-cli': plan(null, 'converted'),
    library: plan('x', 'text_only'),
  },
};
const data = {
  commands: [
    {
      tool: 'claude-code',
      source: 'skill',
      invocation: '/review',
      scope: 'global',
      description: 'İnceleme',
    },
  ],
  commandFolders: [
    { tool: 'claude-code', scope: 'global', path: '/h/.claude/commands' },
    { tool: 'claude-code', scope: 'project', path: '/p/.claude/commands' },
    { tool: 'gemini-cli', scope: 'project', path: '/p/.gemini/commands' },
  ],
  libraryFolders: [
    { scope: 'project', path: '/p/.aidit/prompts', exists: false, problem: null },
    { scope: 'global', path: '/d/prompts', exists: true, problem: 'It is a link.' },
  ],
} as unknown as PromptsResponse;
const options = (name: string) =>
  promptCopyOptions('claude-code:project:review.md', details, name, data);

describe('promptCopyOptions', () => {
  it('keeps impossible destinations in the list with their reason', () => {
    expect(options('review').map((o) => [o.id, o.text, o.blocked])).toEqual([
      ['claude-code:global:review.md', 'x', undefined],
      ['claude-code:project:review.md', null, 'It is the same file.'],
      ['gemini-cli:project:review.toml', null, 'It runs shell commands.'],
      ['library:project:review.md', 'x', undefined],
      ['library:global:review.md', null, 'It is a link.'],
    ]);
  });

  it('warns about a skill with the same name and about Git', () => {
    expect(options('review')[0].notes.join(' ')).toContain('uses the skill');
    expect(options('review')[3].notes.join(' ')).toContain('Git');
  });

  it('checks a new name', () => {
    expect(options('git/review')[1]).toMatchObject({
      id: 'claude-code:project:git/review.md',
      text: 'x',
    });
    expect(options('git/review')[3].id).toBe('library:project:git-review.md');
    for (const name of ['', '../x', 'a b', '/', 'a//b']) expect(options(name)[1].text).toBeNull();
  });
});

it('makes file names from titles', () => {
  expect(promptSlug('  Kod İnceleme: ışık & gölge! ')).toBe('kod-inceleme-isik-golge');
  expect(promptSlug('../..')).toBe('');
  expect(nameFromId('gemini-cli:project:git/commit.toml')).toBe('git/commit');
});

it('searches name, description and tool', () => {
  const found = (query: string) => filterCommands(data.commands, query, '').length;
  expect([found('REVIEW'), found('claude'), found('gemini')]).toEqual([1, 1, 0]);
});
