import { describe, expect, it } from 'vitest';
import type { HistoryEntry } from '../../../shared/history.js';
import {
  effectSummary,
  entrySummary,
  entryTitle,
  filterQuery,
  isFiltered,
  NO_FILTERS,
  versionText,
} from './history';

const entry = {
  action: 'copy',
  item: 'frontend-design',
  sourceAgentLabel: 'Claude Code',
  agentLabel: 'Cursor',
  created: 3,
  modified: 2,
  removed: 0,
} as HistoryEntry;

describe('history rows', () => {
  it('describes a folder copy in one line', () => {
    expect(`${entryTitle(entry)} · ${entrySummary(entry)}`).toBe(
      'Copied frontend-design · Claude Code → Cursor · 3 created, 2 modified',
    );
  });

  it('says so when nothing was written', () => {
    const failed = { ...entry, sourceAgentLabel: null, created: 0, modified: 0 };
    expect(entrySummary(failed)).toBe('Cursor · No files changed');
  });

  it('tells no file from an empty one', () => {
    expect(versionText({ state: 'missing', size: null, mode: null })).toBe('No file');
    expect(versionText({ state: 'empty', size: 0, mode: 0o644 })).toBe(
      'Empty file, permissions 644',
    );
  });

  it('counts what a confirmation does', () => {
    const files = ['remove', 'replace', 'remove'].map((effect) => ({ effect }));
    expect(effectSummary({ files } as never)).toBe('1 file changed, 2 files removed');
  });
});

describe('filters', () => {
  it('sends only what is set and includes the whole last day', () => {
    const query = new URLSearchParams(
      filterQuery({ ...NO_FILTERS, area: 'skill', from: '2026-03-01', to: '2026-03-01' }, 7),
    );
    expect(query.get('area')).toBe('skill');
    expect(query.has('status')).toBe(false);
    expect(query.get('cursor')).toBe('7');
    const hours =
      (Date.parse(query.get('to') ?? '') - Date.parse(query.get('from') ?? '')) / 3_600_000;
    expect(hours).toBe(24);
  });

  it('does not count the chosen view as a filter', () => {
    expect(isFiltered({ ...NO_FILTERS, view: 'all' })).toBe(false);
    expect(isFiltered({ ...NO_FILTERS, deleted: true })).toBe(true);
  });
});
