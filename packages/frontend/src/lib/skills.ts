import type { SkillFile, SkillsDirResult } from '../../../shared/scan.js';
import { displayPath } from './paths.js';

export type SkillScope = 'global' | 'project';

/** A skills folder as `GET /api/skills` returns it. */
export interface SkillGroup extends SkillsDirResult {
  writable?: boolean;
  requiresGlobalConfirm?: boolean;
}

export interface SkillsData {
  global: SkillGroup[];
  project: SkillGroup[];
}

export interface SkillDestination {
  id: string;
  label: string;
  path: string;
  scope: SkillScope;
  requiresGlobalConfirm: boolean;
  exists: boolean;
}

export interface CopyFileEntry {
  path: string;
  size: number;
  exists: boolean;
  /** The destination already has the same content. */
  unchanged?: boolean;
}

export interface SkippedEntry {
  path: string;
  reason: string;
}

export function sanitizeSlugInput(value: string): string {
  return value
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, 128);
}

export function defaultSlugForSkill(skill: Pick<SkillFile, 'absolutePath' | 'name'>): string {
  const parts = skill.absolutePath.replace(/\\/g, '/').split('/');
  const raw =
    parts[parts.length - 1] === 'SKILL.md' ? (parts[parts.length - 2] ?? skill.name) : skill.name;
  return sanitizeSlugInput(raw) || 'skill';
}

export function newSkillSlug(name: string | undefined): string {
  return sanitizeSlugInput(name ?? '') || 'my-skill';
}

export function newSkillPath(dir: string, name: string | undefined): string {
  return `${dir}/${newSkillSlug(name)}/SKILL.md`;
}

/** The frontmatter line of a name. Quoted where YAML would not read a string. */
const nameLine = (name: string) =>
  `name: ${/^[^a-z]|^(true|false|null|yes|no|on|off|y|n)$/i.test(name) ? `"${name}"` : name}`;

/** Follows a new folder name in the template, unless the user already wrote another name there. */
export function renameSkillTemplate(content: string, from: string, to: string): string {
  return content
    .split('\n')
    .map((line, index) => {
      if (index === 1 && line === nameLine(from)) return nameLine(to);
      return line === `# ${from}` ? `# ${to}` : line;
    })
    .join('\n');
}

export function newSkillTemplate(name: string): string {
  return `---\n${nameLine(name)}\ndescription: What this skill does and when the agent should use it.\n---\n\n# ${name}\n\n## Instructions\n\n`;
}

export function groupTitle(group: Pick<SkillsDirResult, 'agentLabel' | 'absolutePath'>): string {
  if (group.agentLabel) return group.agentLabel;
  const parts = group.absolutePath.replace(/\/+$/, '').split('/');
  return parts.slice(-2).join('/');
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Linked copies of one file count once. */
export function uniqueSkillCount(groups: SkillsDirResult[]): number {
  const seen = new Set<string>();
  for (const group of groups) {
    for (const skill of group.skills) seen.add(skill.realPath ?? skill.absolutePath);
  }
  return seen.size;
}

/**
 * Whether writing needs the user's explicit confirmation. Any one signal is
 * enough: a project folder can hold a link to a global skill.
 */
export function needsGlobalConfirm(
  group: Pick<SkillGroup, 'scope' | 'requiresGlobalConfirm'>,
  skill?: Pick<SkillFile, 'requiresGlobalConfirm'>,
  fileRequiresConfirm?: boolean,
): boolean {
  return (
    group.scope !== 'project' ||
    group.requiresGlobalConfirm === true ||
    skill?.requiresGlobalConfirm === true ||
    fileRequiresConfirm === true
  );
}

export function globalWriteMessage(realPath: string, noun = 'skill'): string {
  return `This writes to ${displayPath(realPath)}. It is a global ${noun}: the change affects every project and agent that uses it.`;
}

/** The canonical file behind a listed path, or the path itself when it is not listed. */
export function realPathFor(path: string, data: SkillsData | null): string {
  for (const group of [...(data?.global ?? []), ...(data?.project ?? [])]) {
    const skill = group.skills.find((s) => s.absolutePath === path);
    if (skill?.realPath) return skill.realPath;
  }
  return path;
}

export function findSkill(data: SkillsData, path: string): SkillFile | undefined {
  for (const group of [...data.global, ...data.project]) {
    const skill = group.skills.find((s) => s.absolutePath === path);
    if (skill) return skill;
  }
  return undefined;
}

/** The skill at `path` if it was listed before and no longer is. */
export function findRemovedSkill(
  previous: SkillsData,
  next: SkillsData,
  path: string,
): SkillFile | undefined {
  return findSkill(next, path) ? undefined : findSkill(previous, path);
}

/**
 * Reload when a new scan arrives. The first scan after mounting is ignored
 * because the page fetches on mount anyway.
 */
export function shouldReloadOnScan(seen: string | null, next: string | null): boolean {
  return seen !== null && next !== null && seen !== next;
}

export interface ConflictCurrent {
  path?: string;
  exists?: boolean;
  content: string;
  lastModified?: string | null;
  contentHash?: string | null;
}

export function isConflictError(
  err: unknown,
): err is { status: number; message: string; current: ConflictCurrent } {
  if (!err || typeof err !== 'object') return false;
  const { status, current } = err as { status?: unknown; current?: unknown };
  if (status !== 409 || !current || typeof current !== 'object') return false;
  return typeof (current as { content?: unknown }).content === 'string';
}

export function errorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const { code } = err as { code?: unknown };
  return typeof code === 'string' ? code : undefined;
}

/** A readable message for a failed skill request. */
export function describeSkillError(err: unknown, fallback: string): string {
  const message = err instanceof Error && err.message ? err.message : fallback;
  switch (errorCode(err)) {
    case 'too_large':
      return `The skill folder is too large to copy. ${message}. Copy SKILL.md only, or remove large files from the folder.`;
    case 'unsafe_destination':
      return `Nothing was copied: a link in the destination would overwrite another file. ${message}.`;
    case 'same_path':
      return `Source and destination are the same skill. Choose another folder or name. ${message}.`;
    case 'operation_incomplete':
      return `The copy stopped part way, so the destination is incomplete. ${message}`;
    case 'path_changed':
      return 'The file now resolves to a different location (a link changed on disk). Nothing was written there; close this and open the file again.';
    case 'destination_type_mismatch':
      return `Nothing was copied: ${message}.`;
    default:
      return message;
  }
}

export function skipReasonText(reason: string): string {
  switch (reason) {
    case 'outside_source':
      return 'link points outside the skill folder';
    case 'broken_link':
      return 'broken link';
    case 'link_cycle':
      return 'link loops back to a parent folder';
    case 'not_regular_file':
      return 'not a regular file';
    default:
      return reason;
  }
}

export interface CopyConfirmation {
  title: string;
  description: string;
  confirmLabel: string;
}

const LISTED_FILES = 5;

/** What to confirm before a copy, or null when nothing needs it. */
export function copyConfirmation(input: {
  realPath: string;
  global: boolean;
  conflict: boolean;
  /** Folder-copy file list; absent when only SKILL.md is copied. */
  files?: CopyFileEntry[];
}): CopyConfirmation | null {
  const { realPath, global, conflict, files } = input;
  if (!global && !conflict) return null;

  const parts: string[] = [];
  if (global) parts.push(globalWriteMessage(realPath));
  if (conflict) {
    const existing = files?.filter((f) => f.exists).map((f) => f.path) ?? [];
    if (existing.length > 0) {
      const extra = existing.length - LISTED_FILES;
      const names = existing.slice(0, LISTED_FILES).join(', ');
      parts.push(
        `${existing.length} existing file(s) will be overwritten: ${names}${extra > 0 ? ` and ${extra} more` : ''}. Backups are kept.`,
      );
    } else {
      parts.push(
        `${displayPath(realPath)} already exists and will be overwritten. A backup is kept.`,
      );
    }
  }

  return {
    title: global ? 'Write to a global skill?' : 'Overwrite existing files?',
    description: parts.join(' '),
    confirmLabel: conflict ? 'Overwrite & copy' : 'Copy to global',
  };
}
