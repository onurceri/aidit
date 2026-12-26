import { describe, expect, it } from 'vitest';
import type { InstructionFile, InstructionLocation } from '../../../shared/instructions.js';
import { NO_FILTER, filterInstructions, instructionFolders, locationLabel } from './instructions';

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

it('names folders and locations', () => {
  expect(instructionFolders(files)).toEqual(['', 'docs', 'packages/api']);
  expect(locationLabel(nested.locations[0])).toBe('packages/api/AGENTS.md');
  expect(locationLabel(global.locations[0])).toBe('CLAUDE.md');
});
