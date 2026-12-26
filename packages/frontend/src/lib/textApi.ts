import type { InstructionsResponse } from '../../../shared/instructions.js';
import type { PromptDetails, PromptsResponse } from '../../../shared/prompts.js';
import { request, type SkillBackup, type SkillWriteTokens } from './skillsApi';

/** A text file as opened: a write goes back with its hash and real path. */
export interface TextSnapshot {
  id: string;
  path: string;
  realPath: string;
  requiresGlobalConfirm: boolean;
  /** Why the file can only be viewed, or null. */
  readOnlyReason: string | null;
  content: string;
  contentHash: string;
  lastModified: string;
  /** Only for prompts and commands. */
  details?: PromptDetails;
}

export interface TextWriteResult extends TextSnapshot {
  hasBackup: boolean;
  undoId: string | null;
  operationId: string | null;
}

export interface TextWrite extends SkillWriteTokens {
  id: string;
  content: string;
  expectedContentHash: string | null;
  expectedRealPath?: string;
  /** Set for a copy, so the server can refuse to copy a file onto itself. */
  sourceId?: string;
}

/** Files that are named by id, never by path. */
export function createTextApi(base: string) {
  const query = (id: string) => `id=${encodeURIComponent(id)}`;
  return {
    open: (id: string) => request<TextSnapshot>(`${base}/file?${query(id)}`),
    save: (write: TextWrite) => request<TextWriteResult>(`${base}/file`, write),
    listBackups: async (id: string) =>
      (await request<{ backups: SkillBackup[] }>(`${base}/backups?${query(id)}`)).backups,
    readBackup: async (id: string, filename: string) =>
      (
        await request<{ content: string }>(
          `${base}/backups/content?${query(id)}&filename=${encodeURIComponent(filename)}`,
        )
      ).content,
    restore: (id: string, filename: string, tokens: SkillWriteTokens) =>
      request<TextWriteResult>(`${base}/restore`, { id, filename, ...tokens }),
  };
}

export type TextApi = ReturnType<typeof createTextApi>;

export const instructionsApi = {
  ...createTextApi('/api/instructions'),
  list: () => request<InstructionsResponse>('/api/instructions'),
};

export const promptsApi = {
  ...createTextApi('/api/prompts'),
  list: () => request<PromptsResponse>('/api/prompts'),
  /** Deletes the version that was opened. The returned operation can be reverted. */
  remove: ({ id, contentHash, realPath }: TextSnapshot) =>
    request<{ backup: string; operationId: string }>('/api/prompts/delete', {
      id,
      expectedContentHash: contentHash,
      expectedRealPath: realPath,
    }),
};
