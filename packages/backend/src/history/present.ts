import type { HistoryDetail, HistoryEntry, HistoryTarget } from '../../../shared/history.js';
import { canonicalizePath } from '../canonicalPath.js';
import {
  getListRow,
  getOperation,
  getRevertsOf,
  getTargets,
  isReviewed,
  type OperationListRow,
  type OperationRow,
  type TargetRow,
} from '../db/operations.js';
import { getAgentInfo } from '../registry/agents.js';
import type { OperationDetails } from '../writer/operations.js';
import { getWorkspaceDir } from '../workspace.js';
import { Redactor } from './redact.js';

const agentLabel = (id: string | null) => (id ? (getAgentInfo(id)?.label ?? id) : null);

export function toEntry(row: OperationRow | OperationListRow): HistoryEntry {
  const counted = 'target_count' in row ? row : (getListRow(row.id) as OperationListRow);
  return {
    id: row.id,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
    workspaceDir: row.workspace_dir,
    currentWorkspace: row.workspace_dir === canonicalizePath(getWorkspaceDir()),
    scope: row.has_global ? (row.has_project ? 'mixed' : 'global') : 'project',
    area: row.area,
    action: row.action,
    // A server or skill can be named after a pasted key.
    item: new Redactor().text(row.item),
    agent: row.agent,
    agentLabel: agentLabel(row.agent),
    sourceAgentLabel: agentLabel(row.source_agent),
    status: row.status,
    errorCode: row.error_code,
    revertsId: row.reverts_id,
    created: counted.created,
    modified: counted.modified,
    removed: counted.removed,
    fileCount: counted.target_count,
  };
}

const toTarget = (row: TargetRow): HistoryTarget => ({
  position: row.position,
  path: row.path,
  realPath: row.real_path,
  projection: row.projection,
  scope: row.scope,
  agentLabel: agentLabel(row.agent),
  before: { state: row.before_state, size: row.before_size, mode: row.before_mode },
  after: { state: row.after_state, size: row.after_size, mode: row.after_mode },
  result: row.result,
  errorCode: row.error_code,
});

export const awaitsReview = (row: OperationRow) =>
  !['completed', 'failed'].includes(row.status) && !isReviewed(row.id);

export function toDetail(row: OperationRow, revert: HistoryDetail['revert']): HistoryDetail {
  const {
    servers = [],
    unchanged = [],
    skipped = [],
  } = JSON.parse(row.details) as OperationDetails;
  const redactor = new Redactor();
  return {
    ...toEntry(row),
    targets: getTargets(row.id).map(toTarget),
    servers: servers.map((server) => ({ ...server, name: redactor.text(server.name) })),
    unchanged,
    skipped,
    revertsAvailable: row.reverts_id !== null && getOperation(row.reverts_id) !== undefined,
    revertedBy: getRevertsOf(row.id).map((revertRow) => revertRow.id),
    awaitsReview: awaitsReview(row),
    revert,
  };
}
