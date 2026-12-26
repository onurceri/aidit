import { describe, expect, it } from 'vitest';
import type { InstructionFile, InstructionLocation } from '../../../shared/instructions.js';
import {
  NO_FILTER,
  filterInstructions,
  instructionCopyNotes,
  instructionCopyOptions,
  instructionFolders,
  locationLabel,
} from './instructions';

const location = (
  fileName: string,
  folder: string | null,
  agentId: 'claude-code' | 'codex',
): InstructionLocation => ({
  id: `${folder}/${fileName}`,
  fileName,
  scope: folder === null ? 'global' : 'project',
  folder,
  absolutePath: `/x/${folder}/${fileName}`,
  isLink: false,
  readers: [{ agentId, label: agentId, note: '' }],
});
const file = (...locations: InstructionLocation[]) =>
  ({ id: locations[0].id, status: 'ok', locations }) as InstructionFile;

const root = file(location('AGENTS.md', '', 'codex'));
const nested = file(
  location('AGENTS.md', 'packages/api', 'codex'),
  location('CLAUDE.md', 'docs', 'claude-code'),
);
const global = file(location('CLAUDE.md', null, 'claude-code'));
const files = [root, nested, global];

describe('filterInstructions', () => {
  it('filters by agent, scope and folder', () => {
    expect(filterInstructions(files, NO_FILTER)).toEqual(files);
    expect(filterInstructions(files, { ...NO_FILTER, folder: '' })).toEqual([root]);
    expect(filterInstructions(files, { ...NO_FILTER, scope: 'global' })).toEqual([global]);
    expect(filterInstructions(files, { ...NO_FILTER, agentId: 'claude-code' })).toEqual([
      nested,
      global,
    ]);
  });

  it('needs one location to match all filters', () => {
    const filter = { ...NO_FILTER, agentId: 'claude-code', folder: 'packages/api' } as const;
    expect(filterInstructions(files, filter)).toEqual([]);
  });
});

describe('instructionCopyOptions', () => {
  it('keeps impossible destinations in the list and says why', () => {
    const broken = { ...nested, status: 'broken_link' } as InstructionFile;
    const options = instructionCopyOptions(root, 'text', [root, broken], [global.locations[0]]);
    expect(options.map((o) => [o.group, o.label, o.text, Boolean(o.blocked)])).toEqual([
      ['Existing project files', 'AGENTS.md', null, true],
      ['Existing project files', 'packages/api/AGENTS.md', null, true],
      ['Existing project files', 'docs/CLAUDE.md', null, true],
      ['New global files', 'claude-code: CLAUDE.md', 'text', false],
    ]);
    expect(options[3].global).toBe(true);
  });

  it('points out imports, but not email addresses', () => {
    const notes = (text: string) =>
      instructionCopyNotes(text, root.locations[0], nested.locations[0]).join(' ');
    expect(notes('See @docs/rules.md')).toContain('docs/rules.md');
    expect(notes('Mail a@b.com')).not.toContain('import');
  });
});

it('names folders and locations', () => {
  expect(instructionFolders(files)).toEqual(['', 'docs', 'packages/api']);
  expect(locationLabel(nested.locations[0])).toBe('packages/api/AGENTS.md');
  expect(locationLabel(global.locations[0])).toBe('CLAUDE.md');
});
