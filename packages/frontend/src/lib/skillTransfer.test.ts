import { describe, expect, it } from 'vitest';
import { skillTransferNotes } from './skillTransfer';

describe('skillTransferNotes', () => {
  it('says nothing about a plain skill', () => {
    expect(skillTransferNotes('---\nname: a\ndescription: model: x\n---\n\nUse `!x`.')).toEqual([]);
  });

  it('names tool-specific fields, commands and placeholders', () => {
    const notes = skillTransferNotes(
      '---\nname: a\nallowed-tools: Read\ncompatibility: needs jq\n---\n\nState: !`git status`\n$ARGUMENTS',
    );
    expect(notes).toHaveLength(4);
    expect(notes[0]).toMatch(/^allowed-tools:/);
  });
});
