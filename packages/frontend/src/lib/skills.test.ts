import { describe, expect, it } from 'vitest';
import type { SkillFile } from '../../../shared/scan.js';
import {
  copyConfirmation,
  defaultSlugForSkill,
  describeSkillError,
  findRemovedSkill,
  formatSize,
  globalWriteMessage,
  isConflictError,
  needsGlobalConfirm,
  newSkillPath,
  newSkillTemplate,
  renameSkillTemplate,
  realPathFor,
  shouldReloadOnScan,
  skipReasonText,
  uniqueSkillCount,
  type SkillsData,
} from './skills';

function skill(absolutePath: string, extra: Partial<SkillFile> = {}): SkillFile {
  return {
    name: 's',
    description: '',
    filename: 'SKILL.md',
    absolutePath,
    sizeBytes: 1,
    lastModified: '',
    previewLines: [],
    ...extra,
  };
}

const data: SkillsData = {
  global: [
    { absolutePath: '/g', scope: 'global', skills: [skill('/g/a/SKILL.md', { realPath: '/r/a' })] },
  ],
  project: [
    {
      absolutePath: '/p',
      scope: 'project',
      skills: [skill('/p/a/SKILL.md', { realPath: '/r/a' }), skill('/p/b/SKILL.md')],
    },
  ],
};

const coded = (code: string, message: string) => Object.assign(new Error(message), { code });

describe('uniqueSkillCount', () => {
  it('counts linked copies once and falls back to the path', () => {
    expect(uniqueSkillCount([...data.global, ...data.project])).toBe(2);
    expect(uniqueSkillCount(data.project)).toBe(2);
    expect(uniqueSkillCount([])).toBe(0);
  });
});

describe('needsGlobalConfirm', () => {
  it('honours the skill flag inside a project folder', () => {
    const project = { scope: 'project' as const };
    expect(needsGlobalConfirm(project, {})).toBe(false);
    expect(needsGlobalConfirm(project, { requiresGlobalConfirm: true })).toBe(true);
    expect(needsGlobalConfirm(project, {}, true)).toBe(true);
    expect(needsGlobalConfirm({ ...project, requiresGlobalConfirm: true })).toBe(true);
    expect(needsGlobalConfirm({ scope: 'global' })).toBe(true);
  });
});

describe('paths', () => {
  it('names the real file', () => {
    expect(realPathFor('/p/a/SKILL.md', data)).toBe('/r/a');
    expect(realPathFor('/p/new/SKILL.md', data)).toBe('/p/new/SKILL.md');
    expect(globalWriteMessage('/r/a')).toContain('/r/a');
  });

  it('builds safe slugs', () => {
    expect(defaultSlugForSkill(skill('/x/My Skill/SKILL.md'))).toBe('My-Skill');
    expect(newSkillPath('/d', '  ../evil name ')).toBe('/d/evil-name/SKILL.md');
    expect(newSkillPath('/d', '')).toBe('/d/my-skill/SKILL.md');
  });
});

describe('reloading', () => {
  it('ignores the first scan and repeats', () => {
    expect(shouldReloadOnScan(null, 't1')).toBe(false);
    expect(shouldReloadOnScan('t1', 't1')).toBe(false);
    expect(shouldReloadOnScan('t1', null)).toBe(false);
    expect(shouldReloadOnScan('t1', 't2')).toBe(true);
  });

  it('finds a selected skill that disappeared', () => {
    const next: SkillsData = { global: data.global, project: [] };
    expect(findRemovedSkill(data, next, '/p/b/SKILL.md')?.absolutePath).toBe('/p/b/SKILL.md');
    expect(findRemovedSkill(data, next, '/g/a/SKILL.md')).toBeUndefined();
    expect(findRemovedSkill(data, next, '/never')).toBeUndefined();
  });
});

describe('errors', () => {
  it('recognises only 409 responses that carry the current file', () => {
    expect(isConflictError({ status: 409, current: { content: '' } })).toBe(true);
    expect(isConflictError({ status: 409 })).toBe(false);
    expect(isConflictError({ status: 500, current: { content: '' } })).toBe(false);
    expect(isConflictError(null)).toBe(false);
  });

  it.each([
    ['too_large', 'too large'],
    ['unsafe_destination', 'Nothing was copied'],
    ['same_path', 'same skill'],
    ['operation_incomplete', 'incomplete'],
    ['path_changed', 'different location'],
  ])('explains %s', (code, text) => {
    expect(describeSkillError(coded(code, 'server text'), 'fallback')).toContain(text);
  });

  it('falls back to the server message', () => {
    expect(describeSkillError(coded('other', 'server text'), 'fallback')).toBe('server text');
    expect(describeSkillError('x', 'fallback')).toBe('fallback');
  });

  it('describes skipped files', () => {
    expect(skipReasonText('outside_source')).toContain('outside');
    expect(skipReasonText('new_reason')).toBe('new_reason');
  });
});

describe('copyConfirmation', () => {
  const base = { realPath: '/r/a', global: false, conflict: false };

  it('is not needed for a new project copy', () => {
    expect(copyConfirmation(base)).toBeNull();
  });

  it('names the global file', () => {
    const result = copyConfirmation({ ...base, global: true });
    expect(result?.description).toContain('/r/a');
    expect(result?.description).toContain('every project');
    expect(result?.confirmLabel).toBe('Copy to global');
  });

  it('lists the files to be overwritten', () => {
    const files = Array.from({ length: 7 }, (_, i) => ({
      path: `f${i}`,
      size: 1,
      exists: i < 6,
    }));
    const result = copyConfirmation({ ...base, conflict: true, files });
    expect(result?.description).toContain('6 existing file(s)');
    expect(result?.description).toContain('and 1 more');
    expect(result?.description).not.toContain('f6');
  });
});

describe('formatSize', () => {
  it('uses readable units', () => {
    expect(formatSize(10)).toBe('10 B');
    expect(formatSize(2048)).toBe('2.0 KB');
    expect(formatSize(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});

describe('renameSkillTemplate', () => {
  it('follows the folder name while it is typed', () => {
    let content = `${newSkillTemplate('my-skill')}my-skill is used here`;
    content = renameSkillTemplate(content, 'my-skill', '2');
    expect(content).toContain('name: "2"\n');
    content = renameSkillTemplate(content, '2', '2fa-setup');
    content = renameSkillTemplate(content, '2fa-setup', 'setup');
    expect(content).toBe(`${newSkillTemplate('setup')}my-skill is used here`);
  });

  it('keeps a name the user wrote in the file', () => {
    const content = newSkillTemplate('chosen');
    expect(renameSkillTemplate(content, 'my-skill', 'other')).toBe(content);
  });
});
