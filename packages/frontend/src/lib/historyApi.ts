import type {
  HistoryApplyResult,
  HistoryCleanupPreview,
  HistoryDetail,
  HistoryDiff,
  HistoryEntry,
  HistoryListResponse,
  HistoryPreview,
  HistoryRequestAction,
  HistoryUsageResponse,
} from '../../../shared/history.js';
import { filterQuery, type HistoryFilters } from './history';
import { request } from './skillsApi';

const BASE = '/api/history';
const one = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

export interface HistoryLimits {
  maxOperations: number;
  maxMegabytes: number;
}
export type CleanupRequest = HistoryLimits | { all: true };

export const historyApi = {
  list: (filters: HistoryFilters, cursor?: number | null) =>
    request<HistoryListResponse>(`${BASE}?${filterQuery(filters, cursor)}`),
  recovery: async () => (await request<{ entries: HistoryEntry[] }>(`${BASE}/recovery`)).entries,
  detail: (id: string) => request<HistoryDetail>(one(id)),
  diff: (id: string, position: number) => request<HistoryDiff>(`${one(id)}/files/${position}`),
  preview: (id: string, action: HistoryRequestAction) =>
    request<HistoryPreview>(`${one(id)}/preview`, action),
  /** `requestId` belongs to one confirmation, so sending it twice changes files once. */
  apply: (
    preview: HistoryPreview,
    action: HistoryRequestAction,
    requestId: string,
    confirmGlobal: boolean,
  ) =>
    request<HistoryApplyResult>(`${one(preview.id)}/apply`, {
      ...action,
      token: preview.token,
      requestId,
      confirmGlobal,
    }),
  review: (id: string) => request<{ reviewed: true }>(`${one(id)}/review`, {}),
  usage: () => request<HistoryUsageResponse>(`${BASE}/usage`),
  previewCleanup: (cleanup: CleanupRequest) =>
    request<HistoryCleanupPreview>(`${BASE}/cleanup/preview`, cleanup),
  cleanup: (cleanup: CleanupRequest, expectedDeletes: number) =>
    request<HistoryUsageResponse>(`${BASE}/cleanup`, { ...cleanup, expectedDeletes }),
};

/** Undo from a notification, for a change the user made a moment ago. */
export async function revertChange(id: string): Promise<HistoryApplyResult> {
  const action = { action: 'revert' } as const;
  const preview = await historyApi.preview(id, action);
  if (preview.blockers.length > 0) throw new Error(preview.blockers[0].message);
  return historyApi.apply(preview, action, crypto.randomUUID(), true);
}
