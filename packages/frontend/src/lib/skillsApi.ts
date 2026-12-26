import { getAuthToken } from '../api/client';
import type {
  ConflictCurrent,
  CopyFileEntry,
  SkillDestination,
  SkillScope,
  SkillsData,
  SkippedEntry,
} from './skills';

export class SkillApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public current?: ConflictCurrent,
    /** Files a failed folder copy had already written. */
    public written: string[] = [],
  ) {
    super(message);
    this.name = 'SkillApiError';
  }
}

export async function request<T>(url: string, body?: object): Promise<T> {
  const token = getAuthToken();
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (body) headers.set('Content-Type', 'application/json');
  const res = await fetch(url, {
    headers,
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {
      error?: unknown;
      message?: unknown;
      current?: ConflictCurrent;
      written?: unknown;
    };
    throw new SkillApiError(
      res.status,
      typeof data.error === 'string' ? data.error : 'unknown',
      typeof data.message === 'string' ? data.message : res.statusText || 'Request failed',
      data.current,
      Array.isArray(data.written) ? (data.written as string[]) : [],
    );
  }
  return res.json() as Promise<T>;
}

export interface SkillFileSnapshot {
  path: string;
  content: string;
  lastModified: string;
  contentHash: string;
  realPath?: string;
  requiresGlobalConfirm?: boolean;
  undoId?: string | null;
}

export interface SkillBackup {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

/** Optimistic-concurrency tokens; omit them to overwrite whatever is on disk. */
export interface SkillWriteTokens {
  expectedLastModified?: string | null;
  expectedContentHash?: string | null;
  /** Only ever set after the user confirmed a write to a global skill. */
  confirmGlobal?: true;
}

export interface CopyRequest {
  sourcePath: string;
  destinationDir: string;
  name: string;
  includeAssets: boolean;
}

export interface CopyPreview {
  destination: {
    path: string;
    requiresGlobalConfirm: boolean;
    content: string | null;
    lastModified: string | null;
    contentHash: string | null;
  };
  conflict: boolean;
  content: string;
  files?: CopyFileEntry[];
  skipped?: SkippedEntry[];
  totalBytes?: number;
}

export interface CopyResult {
  path: string;
  destination: { scope: SkillScope };
  undoId?: string | null;
  operationId?: string | null;
  skipped?: SkippedEntry[];
}

const fileQuery = (path: string) => `path=${encodeURIComponent(path)}`;

export const listSkills = () => request<SkillsData>('/api/skills');

export interface SkillDestinations {
  destinations: SkillDestination[];
  /** Names of the tools without a registered skills folder. */
  unavailable: string[];
}

export const listDestinations = () => request<SkillDestinations>('/api/skills/destinations');

export const getSkillFile = (path: string) =>
  request<SkillFileSnapshot>(`/api/skills/file?${fileQuery(path)}`);

export const writeSkill = (path: string, content: string, tokens: SkillWriteTokens) =>
  request<SkillFileSnapshot>('/api/skills/file', { path, content, ...tokens });

export async function listSkillBackups(path: string): Promise<SkillBackup[]> {
  const result = await request<{ backups?: SkillBackup[] }>(
    `/api/skills/backups?${fileQuery(path)}`,
  );
  return result.backups ?? [];
}

export async function getSkillBackup(path: string, filename: string): Promise<string> {
  const result = await request<{ content?: string }>(
    `/api/skills/backups/content?${fileQuery(path)}&filename=${encodeURIComponent(filename)}`,
  );
  return result.content ?? '';
}

export const restoreSkillBackup = (path: string, filename: string, tokens: SkillWriteTokens) =>
  request<SkillFileSnapshot>('/api/skills/restore', { path, filename, ...tokens });

/** How the editor reaches the backups of one kind of file. */
export interface BackupsApi {
  listBackups: (key: string) => Promise<SkillBackup[]>;
  readBackup: (key: string, filename: string) => Promise<string>;
  restore: (key: string, filename: string, tokens: SkillWriteTokens) => Promise<SkillFileSnapshot>;
}

export const skillBackupsApi: BackupsApi = {
  listBackups: listSkillBackups,
  readBackup: getSkillBackup,
  restore: restoreSkillBackup,
};

/** Writes nothing, so it always asks to see global destinations too. */
export const previewSkillCopy = (copy: CopyRequest) =>
  request<CopyPreview>('/api/skills/copy/preview', { ...copy, confirmGlobal: true });

export const copySkill = (
  copy: CopyRequest & SkillWriteTokens & { content: string; overwrite: boolean },
) => request<CopyResult>('/api/skills/copy', copy);
