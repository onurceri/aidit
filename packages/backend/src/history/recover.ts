import { createHash } from 'node:crypto';
import type {
  HistoryApplyResult,
  HistoryBlocker,
  HistoryDiff,
  HistoryPreview,
  HistoryPreviewFile,
  HistoryRequestAction,
} from '../../../shared/history.js';
import { canonicalizePath } from '../canonicalPath.js';
import {
  getFolders,
  getNewer,
  getOperation,
  getOperationByRequest,
  getRevertsOf,
  getTargets,
  markReviewed,
  readSnapshot,
  type OperationRow,
  type TargetRow,
} from '../db/operations.js';
import { restoreClaudeProjection } from '../scanner/virtualConfigs.js';
import { OperationError } from '../writer/errors.js';
import { MISSING, readFileState, sameState, stateOf, type FileState } from '../writer/fileState.js';
import {
  removeEmptyFolders,
  runOperation,
  viewState,
  type PlannedTarget,
} from '../writer/operations.js';
import { getWorkspaceDir } from '../workspace.js';
import { toEntry } from './present.js';
import { Redactor } from './redact.js';
import {
  parseRegistry,
  recordRegistryChange,
  REGISTRY_ID,
  registryState,
  replaceRegistry,
} from './registryHistory.js';
import { authorizeTarget, type AuthorizedTarget } from './targets.js';
import { describeContent } from './view.js';

type Side = 'before' | 'after';

const recorded = (row: TargetRow, side: Side) => ({
  state: row[`${side}_state`],
  hash: row[`${side}_hash`],
  mode: row[`${side}_mode`],
});

/** A recorded version with its bytes, or null when they are gone or damaged. */
function loadVersion(row: TargetRow, side: Side): FileState | null {
  const { state, hash, mode } = recorded(row, side);
  if (state === 'missing') return MISSING;
  const content = hash === null ? null : readSnapshot(hash);
  return content && stateOf(content, mode);
}

const blocker = (row: TargetRow | null, code: string, message: string): HistoryBlocker => ({
  position: row?.position ?? null,
  path: row?.path ?? null,
  code,
  message,
});

interface Located {
  access: AuthorizedTarget | null;
  current: FileState;
}

/** The file as it is now, or the reason aidit will not touch it. */
function locate(operation: OperationRow, row: TargetRow): Located | HistoryBlocker {
  if (row.logical_id === REGISTRY_ID) return { access: null, current: registryState() };
  if (row.scope === 'project' && operation.workspace_dir !== canonicalizePath(getWorkspaceDir())) {
    return blocker(
      row,
      'other_workspace',
      `This change belongs to ${operation.workspace_dir}. Select that workspace first.`,
    );
  }
  let access: AuthorizedTarget | null = null;
  try {
    access = authorizeTarget(row);
  } catch {
    /* treated like any other place aidit cannot open */
  }
  if (!access) {
    return blocker(
      row,
      'no_access',
      'aidit no longer manages this location. Its scan path was removed or turned off, or its folder is gone.',
    );
  }
  if (access.realPath !== row.real_path) {
    return blocker(
      row,
      'path_changed',
      `This path now leads to ${access.realPath}, not to the file that was changed.`,
    );
  }
  try {
    return { access, current: viewState(readFileState(access.realPath), row.projection) };
  } catch {
    return blocker(row, 'unreadable', 'The file cannot be read. Check its permissions and format.');
  }
}

const isBlocker = (value: Located | HistoryBlocker): value is HistoryBlocker => 'code' in value;

function mismatch(row: TargetRow, current: FileState): HistoryBlocker {
  if (row.after_state === 'missing') {
    return blocker(row, 'exists', 'A new file exists here now. It is kept.');
  }
  if (current.state === 'missing') {
    return blocker(row, 'missing', 'The file has been deleted since this change.');
  }
  return current.hash === row.after_hash
    ? blocker(row, 'mode_changed', 'The file permissions changed after this change.')
    : blocker(row, 'changed', 'The file changed after this change.');
}

interface PlannedFile {
  row: TargetRow;
  access: AuthorizedTarget | null;
  current: FileState;
  next: FileState;
}

interface RecoveryPlan {
  operation: OperationRow;
  rows: TargetRow[];
  files: PlannedFile[];
  blockers: HistoryBlocker[];
  requiresGlobalConfirm: boolean;
  token: string;
}

function requireOperation(id: string): OperationRow {
  const operation = getOperation(id);
  if (operation) return operation;
  throw new OperationError('This change is no longer in History', 404, 'not_found');
}

export function planRecovery(id: string, request: HistoryRequestAction): RecoveryPlan {
  const operation = requireOperation(id);
  const all = getTargets(id);
  const reverting = request.action === 'revert';
  const blockers: HistoryBlocker[] = [];
  const files: PlannedFile[] = [];

  // Reversed, so SKILL.md, which is written last, is also the first to go.
  const rows = reverting
    ? all.filter((row) => row.result === 'applied').reverse()
    : all.filter((row) => row.position === request.position);
  if (!reverting && rows.length === 0) {
    throw new OperationError('This change has no such file', 404, 'not_found');
  }
  if (operation.status === 'prepared' || operation.status === 'applying') {
    blockers.push(blocker(null, 'unfinished', 'This change is still being written.'));
  } else if (rows.length === 0) {
    blockers.push(blocker(null, 'nothing_applied', 'This change wrote nothing.'));
  }

  for (const row of rows) {
    const located = locate(operation, row);
    if (isBlocker(located)) {
      blockers.push(located);
      continue;
    }
    const { access, current } = located;
    const side: Side = reverting ? 'before' : request.side;
    if (reverting && !sameState(current, recorded(row, 'after'))) {
      blockers.push(mismatch(row, current));
      continue;
    }
    const next = loadVersion(row, side);
    if (!next) {
      blockers.push(
        blocker(
          row,
          'snapshot_missing',
          'The stored version is missing or damaged. It is not used.',
        ),
      );
      continue;
    }
    if (!reverting && next.state === 'missing') {
      blockers.push(blocker(row, 'no_version', 'There was no file here at that point.'));
      continue;
    }
    if (!reverting && sameState(current, next)) {
      blockers.push(blocker(row, 'already_current', 'The file already is this version.'));
      continue;
    }
    if (row.logical_id === REGISTRY_ID) {
      try {
        parseRegistry(next.content as Buffer);
      } catch {
        blockers.push(blocker(row, 'invalid_version', 'These scan paths are no longer valid.'));
        continue;
      }
    }
    files.push({ row, access, current, next });
  }

  if (reverting && blockers.some((item) => item.code !== 'nothing_applied')) {
    const [revert] = getRevertsOf(id);
    if (revert) {
      blockers.unshift(blocker(null, 'already_reverted', 'This change was already reverted.'));
    }
  }

  const facts = (state: FileState) => [state.state, state.hash, state.mode];
  const token = createHash('sha256')
    .update(
      JSON.stringify([
        id,
        request,
        files.map(({ row, current, next }) => [row.real_path, facts(current), facts(next)]),
      ]),
    )
    .digest('hex');
  return {
    operation,
    rows: all,
    files,
    blockers,
    requiresGlobalConfirm: files.some(
      ({ row, access }) => row.scope === 'global' || access?.requiresGlobalConfirm === true,
    ),
    token,
  };
}

function effectOf({ current, next }: PlannedFile): HistoryPreviewFile['effect'] {
  if (next.state === 'missing') return 'remove';
  if (current.state === 'missing') return 'recreate';
  return current.hash === next.hash ? 'permissions' : 'replace';
}

const shows = (content: { kind: string; text?: string }) => content.text ?? content.kind;

export function previewRecovery(id: string, request: HistoryRequestAction): HistoryPreview {
  const plan = planRecovery(id, request);
  const redactor = new Redactor();
  const later = new Map<string, OperationRow>();
  const paths =
    request.action === 'revert'
      ? plan.rows.filter((row) => row.result === 'applied')
      : plan.rows.filter((row) => row.position === request.position);
  for (const row of paths) {
    for (const newer of getNewer(plan.operation.seq, row.real_path)) later.set(newer.id, newer);
  }

  return {
    id,
    token: plan.token,
    requiresGlobalConfirm: plan.requiresGlobalConfirm,
    files: plan.files.map((file) => {
      const current = describeContent(file.row, file.current, redactor);
      const next = describeContent(file.row, file.next, redactor);
      return {
        position: file.row.position,
        path: file.row.path,
        realPath: file.row.real_path,
        scope: file.row.scope,
        effect: effectOf(file),
        current,
        next,
        hiddenDifference: file.current.hash !== file.next.hash && shows(current) === shows(next),
      };
    }),
    blockers: plan.blockers,
    laterChanges: [...later.values()]
      .sort((a, b) => b.seq - a.seq)
      .slice(0, 50)
      .map((row) => toEntry(row)),
    leftOut:
      request.action === 'revert'
        ? plan.rows.filter((row) => row.result !== 'applied').map((row) => row.path)
        : [],
  };
}

export interface ApplyOptions {
  token?: string;
  requestId?: string;
  confirmGlobal: boolean;
}

function toPlannedTarget({ row, access, current, next }: PlannedFile): PlannedTarget {
  const target = access as AuthorizedTarget;
  let after: PlannedTarget['after'] = null;
  if (next.content) {
    // For a shared file, merge into what is there now, so other projects stay as they are.
    const content = row.projection
      ? Buffer.from(
          restoreClaudeProjection(
            readFileState(target.realPath).content?.toString('utf-8') ?? '',
            row.projection,
            next.content.toString('utf-8'),
          ),
        )
      : next.content;
    after = { content, mode: row.projection ? undefined : (next.mode ?? undefined) };
  }
  return {
    ...target.hooks(after?.content.toString('utf-8') ?? ''),
    logicalId: row.logical_id,
    path: target.path,
    realPath: target.realPath,
    scope: row.scope,
    agent: row.agent,
    projection: row.projection ?? undefined,
    after,
    check: (before) => {
      if (!sameState(viewState(before, row.projection), current)) {
        throw new OperationError(
          `${row.path} changed since the preview. Nothing was written`,
          409,
          'stale_preview',
        );
      }
    },
  };
}

/** Reverts an operation or restores one version, as a new operation of its own. */
export function applyRecovery(
  id: string,
  request: HistoryRequestAction,
  options: ApplyOptions,
): HistoryApplyResult {
  const previous = options.requestId && getOperationByRequest(options.requestId);
  if (previous) {
    if (previous.reverts_id !== id || previous.status !== 'completed') {
      throw new OperationError(
        'This request was already used. Open History for its result',
        409,
        'request_used',
      );
    }
    return {
      operationId: previous.id,
      changed: getTargets(previous.id).map((row) => row.path),
    };
  }

  const plan = planRecovery(id, request);
  if (plan.blockers.length > 0) {
    throw new OperationError(
      `Nothing was changed. ${plan.blockers
        .slice(0, 3)
        .map((item) => (item.path ? `${item.path}: ${item.message}` : item.message))
        .join(' ')}`,
      409,
      'blocked',
      { blockers: plan.blockers },
    );
  }
  if (options.token !== undefined && options.token !== plan.token) {
    throw new OperationError(
      'Something changed since the preview, so nothing was written. Look at the new preview first',
      409,
      'stale_preview',
    );
  }
  if (plan.requiresGlobalConfirm && !options.confirmGlobal) {
    throw new OperationError(
      'This affects every project and needs "confirmGlobal": true',
      403,
      'readonly',
    );
  }

  const { operation, files } = plan;
  const meta = {
    area: operation.area,
    action: request.action,
    item: operation.item,
    agent: operation.agent,
    revertsId: id,
    requestId: options.requestId,
  };
  let operationId: string | null;
  if (files[0].row.logical_id === REGISTRY_ID) {
    operationId = recordRegistryChange(meta, () =>
      replaceRegistry(files[0].next.content as Buffer),
    );
  } else {
    // Read first: the new entry may push the one it reverts out of History.
    const folders = getFolders(id);
    ({ operationId } = runOperation(meta, files.map(toPlannedTarget)));
    if (request.action === 'revert') {
      removeEmptyFolders(folders);
      if (operation.status !== 'completed' && !plan.rows.some((r) => r.result === 'uncertain')) {
        markReviewed(id);
      }
    }
  }
  return { operationId, changed: files.map((file) => file.row.path) };
}

/** Both recorded versions and the file as it is now, all redacted. */
export function diffTarget(id: string, position: number): HistoryDiff {
  const operation = requireOperation(id);
  const row = getTargets(id).find((target) => target.position === position);
  if (!row) throw new OperationError('This change has no such file', 404, 'not_found');
  const redactor = new Redactor();
  const describe = (side: Side) => {
    const version = loadVersion(row, side);
    return version
      ? describeContent(row, version, redactor)
      : {
          state: row[`${side}_state`],
          size: row[`${side}_size`],
          mode: row[`${side}_mode`],
          kind: 'hidden' as const,
          reason: 'unavailable' as const,
        };
  };
  const before = describe('before');
  const after = describe('after');
  const located = locate(operation, row);
  return {
    position,
    before,
    after,
    current: isBlocker(located)
      ? { state: 'missing', size: null, mode: null, kind: 'hidden', reason: 'unavailable' }
      : describeContent(row, located.current, redactor),
    hiddenDifference: row.before_hash !== row.after_hash && shows(before) === shows(after),
  };
}

/** Undo from a notification: deletes what one change created, if nobody touched it since. */
export function undoCreation(id: string): string[] {
  const operation = getOperation(id);
  if (!operation || getRevertsOf(id).length > 0) {
    throw new OperationError('This can no longer be undone.', 404, 'not_found');
  }
  if (getTargets(id).some((row) => row.before_state !== 'missing')) {
    throw new OperationError(
      'This change also replaced files. Revert it in History',
      400,
      'unsupported',
    );
  }
  return applyRecovery(id, { action: 'revert' }, { confirmGlobal: true }).changed;
}
