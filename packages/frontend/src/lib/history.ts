import type {
  HistoryAction,
  HistoryArea,
  HistoryContent,
  HistoryEntry,
  HistoryPreview,
  HistoryStatus,
  HistoryVersion,
} from '../../../shared/history.js';
import { formatBytes } from './format';

export interface HistoryFilters {
  view: 'workspace' | 'global' | 'all';
  area: string;
  action: string;
  status: string;
  agent: string;
  /** `YYYY-MM-DD`, in the user's time zone. */
  from: string;
  to: string;
  deleted: boolean;
  /** One file, when opened from its own page. */
  path: string;
}

export const NO_FILTERS: HistoryFilters = {
  view: 'workspace',
  area: '',
  action: '',
  status: '',
  agent: '',
  from: '',
  to: '',
  deleted: false,
  path: '',
};

export const historyLink = (path: string) => `/history?path=${encodeURIComponent(path)}`;

export const isFiltered = ({ view: _view, ...filters }: HistoryFilters) =>
  Object.values(filters).some(Boolean);

function localDay(day: string, offset: number): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + offset);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function filterQuery(filters: HistoryFilters, cursor?: number | null): string {
  const query = new URLSearchParams({ view: filters.view });
  for (const key of ['area', 'action', 'status', 'agent', 'path'] as const) {
    if (filters[key]) query.set(key, filters[key]);
  }
  const from = localDay(filters.from, 0);
  // The chosen end day is included.
  const to = localDay(filters.to, 1);
  if (from) query.set('from', from);
  if (to) query.set('to', to);
  if (filters.deleted) query.set('deleted', 'true');
  if (cursor !== undefined && cursor !== null) query.set('cursor', String(cursor));
  return query.toString();
}

export const AREA_LABELS: Record<HistoryArea, string> = {
  mcp: 'MCP servers',
  skill: 'Skills',
  instruction: 'Instructions',
  prompt: 'Prompts',
  command: 'Commands',
  paths: 'Scan paths',
};

export const ACTION_LABELS: Record<HistoryAction, string> = {
  create: 'Created',
  edit: 'Edited',
  delete: 'Deleted',
  rename: 'Renamed',
  toggle: 'Turned on or off',
  copy: 'Copied',
  sync: 'Applied',
  import: 'Imported',
  reset: 'Reset',
  restore: 'Restored a version of',
  revert: 'Reverted',
};

export const STATUS_LABELS: Record<HistoryStatus, string> = {
  prepared: 'In progress',
  applying: 'In progress',
  completed: 'Completed',
  failed: 'Nothing written',
  partial: 'Partly written',
  needs_review: 'Needs review',
};

/** E.g. `Copied frontend-design`. */
export const entryTitle = (entry: HistoryEntry) => `${ACTION_LABELS[entry.action]} ${entry.item}`;

/** E.g. `Claude Code → Cursor · 3 created, 2 modified`. */
export function entrySummary(entry: HistoryEntry): string {
  const tools = [entry.sourceAgentLabel, entry.agentLabel].filter(Boolean).join(' → ');
  const counts = (['created', 'modified', 'removed'] as const)
    .filter((key) => entry[key] > 0)
    .map((key) => `${entry[key]} ${key}`)
    .join(', ');
  return [tools, counts || 'No files changed'].filter(Boolean).join(' · ');
}

const octal = (mode: number) => mode.toString(8).padStart(3, '0');

/** Facts about a version when its content is not shown. */
export function versionText(version: HistoryVersion): string {
  if (version.state === 'missing') return 'No file';
  const size = version.state === 'empty' ? 'Empty file' : formatBytes(version.size ?? 0);
  return version.mode === null ? size : `${size}, permissions ${octal(version.mode)}`;
}

/** The text to compare, or null when only facts can be shown. */
export function contentText(content: HistoryContent): string | null {
  if (content.kind === 'none') return '';
  return content.kind === 'text' || content.kind === 'servers' ? content.text : null;
}

export function hiddenReason(content: HistoryContent): string | null {
  if (content.kind === 'binary') return 'This is a binary file, so only its size is shown.';
  if (content.kind !== 'hidden') return null;
  switch (content.reason) {
    case 'too_large':
      return 'The file is too large to show here.';
    case 'unparseable':
      return 'The file could not be parsed. It is not shown because it may contain keys.';
    case 'unavailable':
      return 'This version cannot be read.';
  }
}

/** What a confirmation will do, counted by effect. */
export function effectSummary({ files }: Pick<HistoryPreview, 'files'>): string {
  const count = (effect: string) => files.filter((file) => file.effect === effect).length;
  const plural = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
  const parts = [
    [count('replace'), 'changed'],
    [count('recreate'), 'created again'],
    [count('remove'), 'removed'],
    [count('permissions'), 'given back its permissions'],
  ] as const;
  return parts
    .filter(([n]) => n > 0)
    .map(([n, verb]) => `${plural(n)} ${verb}`)
    .join(', ');
}
