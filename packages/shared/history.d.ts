/** Contract of `/api/history`, shared by backend and frontend. Never holds real contents. */

export type HistoryArea = 'mcp' | 'skill' | 'instruction' | 'prompt' | 'command' | 'paths';
export type HistoryAction =
  | 'create'
  | 'edit'
  | 'delete'
  | 'rename'
  | 'toggle'
  | 'copy'
  | 'sync'
  | 'import'
  | 'reset'
  | 'restore'
  | 'revert';
export type HistoryStatus =
  'prepared' | 'applying' | 'completed' | 'failed' | 'partial' | 'needs_review';
export type HistoryExistence = 'missing' | 'empty' | 'non-empty';

export interface HistoryEntry {
  id: string;
  createdAt: string;
  finishedAt: string | null;
  workspaceDir: string;
  /** False for a change in another workspace. */
  currentWorkspace: boolean;
  scope: 'global' | 'project' | 'mixed';
  area: HistoryArea;
  action: HistoryAction;
  item: string;
  agent: string | null;
  agentLabel: string | null;
  sourceAgentLabel: string | null;
  status: HistoryStatus;
  errorCode: string | null;
  /** The operation this one reverted, even if that has been cleaned up. */
  revertsId: string | null;
  created: number;
  modified: number;
  removed: number;
  fileCount: number;
}

export interface HistoryListResponse {
  workspaceDir: string;
  entries: HistoryEntry[];
  /** Pass as `cursor` for the next page. Null on the last one. */
  nextCursor: number | null;
}

export interface HistoryVersion {
  state: HistoryExistence;
  size: number | null;
  mode: number | null;
}

export interface HistoryBlocker {
  /** Null when the whole operation is affected. */
  position: number | null;
  path: string | null;
  code: string;
  message: string;
}

export interface HistoryTarget {
  position: number;
  path: string;
  realPath: string;
  /** Set when only this workspace's part of a shared file was changed. */
  projection: string | null;
  scope: 'global' | 'project';
  agentLabel: string | null;
  before: HistoryVersion;
  after: HistoryVersion;
  result: 'pending' | 'applied' | 'not_applied' | 'not_attempted' | 'uncertain';
  errorCode: string | null;
}

export interface HistoryDetail extends HistoryEntry {
  targets: HistoryTarget[];
  servers: { file: string; name: string; action: string; ok: boolean }[];
  unchanged: string[];
  skipped: { path: string; reason: string }[];
  /** False once the source operation has been cleaned up. */
  revertsAvailable: boolean;
  revertedBy: string[];
  /** The user still has to look at it. It is kept until then. */
  awaitsReview: boolean;
  revert: { possible: boolean; blockers: HistoryBlocker[] };
}

/** `text` and `servers` are already redacted. */
export type HistoryContent = HistoryVersion &
  (
    | { kind: 'none' }
    | { kind: 'binary' }
    | { kind: 'hidden'; reason: 'too_large' | 'unparseable' | 'unavailable' }
    | { kind: 'text' | 'servers'; text: string }
  );

export interface HistoryDiff {
  position: number;
  before: HistoryContent;
  after: HistoryContent;
  current: HistoryContent;
  /** The versions differ in a part History does not show. */
  hiddenDifference: boolean;
}

export type HistoryRequestAction =
  { action: 'revert' } | { action: 'restore'; position: number; side: 'before' | 'after' };

export interface HistoryPreviewFile {
  position: number;
  path: string;
  realPath: string;
  scope: 'global' | 'project';
  effect: 'replace' | 'recreate' | 'remove' | 'permissions';
  current: HistoryContent;
  next: HistoryContent;
  hiddenDifference: boolean;
}

export interface HistoryPreview {
  id: string;
  /** Send back unchanged: it stops the write if anything moved since. */
  token: string;
  requiresGlobalConfirm: boolean;
  files: HistoryPreviewFile[];
  blockers: HistoryBlocker[];
  /** Later changes to the same files, newest first. A restore would replace them. */
  laterChanges: HistoryEntry[];
  /** Files of an incomplete operation that this does not touch. */
  leftOut: string[];
}

export interface HistoryApplyResult {
  operationId: string | null;
  changed: string[];
}

export interface HistoryUsageResponse {
  operations: number;
  awaitingReview: number;
  bytes: number;
  databaseBytes: number;
  maxOperations: number;
  maxMegabytes: number;
  oldest: string | null;
}

export interface HistoryCleanupPreview {
  /** Operations that would be deleted for good. */
  deletes: number;
  keeps: number;
  awaitingReview: number;
  freesBytes: number;
  oldestKept: string | null;
  /** Send back to confirm. Stops working once other operations would be deleted. */
  token: string;
}
