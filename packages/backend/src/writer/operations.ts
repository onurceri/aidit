import { randomUUID } from 'node:crypto';
import { readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { canonicalizePath } from '../canonicalPath.js';
import {
  deleteOperations,
  getHistoryLimits,
  getUnfinished,
  getTargets,
  insertOperation,
  maxHistoryBytes,
  operationsOverLimit,
  setStatus,
  setTargetResult,
  type OperationAction,
  type OperationArea,
  type OperationStatus,
  type TargetRow,
} from '../db/operations.js';
import { transaction } from '../db/db.js';
import { claudeProjectionEditText } from '../scanner/virtualConfigs.js';
import { getWorkspaceDir } from '../workspace.js';
import { OperationError } from './errors.js';
import {
  isSamePhysicalTarget,
  missingFolders,
  readFileState,
  replaceFile,
  sameState,
  stateOf,
  type FileState,
} from './fileState.js';

/** Names of the servers or files a user picked, never their contents. */
export interface OperationDetails {
  servers?: { file: string; name: string; action: string; ok: boolean }[];
  unchanged?: string[];
  skipped?: { path: string; reason: string }[];
}

/** What the user confirmed. One confirmation is one operation. */
export interface OperationMeta {
  area: OperationArea;
  action: OperationAction;
  item: string;
  agent?: string | null;
  sourceAgent?: string | null;
  workspaceDir?: string;
  revertsId?: string;
  /** Makes a repeated request find the first one instead of running again. */
  requestId?: string;
  details?: OperationDetails;
}

export interface PlannedTarget {
  logicalId: string;
  path: string;
  realPath: string;
  scope: 'global' | 'project';
  agent?: string | null;
  /** Null removes the file. `mode` defaults to the current one, or `newMode`. */
  after: { content: Buffer; mode?: number } | null;
  newMode?: number;
  /** Set when only this workspace's part of a shared Claude Code file is changed. */
  projection?: string;
  /** Refuses a version the user has not seen. Runs before anything is written. */
  check?: (before: FileState) => void;
  /** Keeps the per-file `.bak` copy. Runs for every target before the first write. */
  backup?: (before: Buffer) => string | null;
  /** Bookkeeping after a verified write. Must not decide whether it succeeded. */
  written?: (result: { before: FileState; backupPath: string | null; operationId: string }) => void;
}

export interface TargetOutcome {
  path: string;
  realPath: string;
  before: FileState;
  changed: boolean;
  backupPath: string | null;
}

export interface OperationOutcome {
  /** Null when nothing had to change, which is not recorded. */
  operationId: string | null;
  targets: TargetOutcome[];
}

/** The part of a file this operation is about. */
export function viewState(physical: FileState, projection: string | null | undefined): FileState {
  if (!projection) return physical;
  const text = claudeProjectionEditText(physical.content?.toString('utf-8') ?? '', projection);
  return stateOf(Buffer.from(text), physical.mode);
}

interface Step {
  plan: PlannedTarget;
  before: FileState;
  after: FileState;
  viewBefore: FileState;
  viewAfter: FileState;
  backupPath: string | null;
  /** Set right before aidit writes. Until then the file is certainly not aidit's doing. */
  touched: boolean;
  row: TargetRow;
}

const newFileMode = (plan: PlannedTarget) => plan.newMode ?? 0o644 & ~process.umask();

function conflict(plan: PlannedTarget, reason: 'changed' | 'path_changed'): OperationError {
  return new OperationError(
    reason === 'changed'
      ? `${plan.path} changed on disk since it was loaded. It was not written`
      : `${plan.path} now resolves to a different location. It was not written`,
    409,
    reason === 'changed' ? 'conflict' : 'path_changed',
    { path: plan.path },
  );
}

function assertUnchanged(step: Step): void {
  if (!isSamePhysicalTarget(step.plan.path, step.plan.realPath)) {
    throw conflict(step.plan, 'path_changed');
  }
  if (!sameState(readFileState(step.plan.realPath), step.before)) {
    throw conflict(step.plan, 'changed');
  }
}

function prepareSteps(operationId: string, plans: PlannedTarget[]) {
  const outcomes: TargetOutcome[] = [];
  const steps: Step[] = [];
  const seen = new Set<string>();

  for (const plan of plans) {
    if (seen.has(plan.realPath)) {
      throw new OperationError(
        `${plan.path} leads to a file that is already part of this change`,
        400,
        'duplicate_target',
      );
    }
    seen.add(plan.realPath);
    if (!isSamePhysicalTarget(plan.path, plan.realPath)) throw conflict(plan, 'path_changed');

    const before = readFileState(plan.realPath);
    plan.check?.(before);
    const after: FileState = plan.after
      ? stateOf(plan.after.content, plan.after.mode ?? before.mode ?? newFileMode(plan))
      : { state: 'missing', content: null, hash: null, size: null, mode: null };
    const viewBefore = viewState(before, plan.projection);
    const viewAfter = viewState(after, plan.projection);
    const changed = !sameState(viewBefore, viewAfter);
    const outcome = {
      path: plan.path,
      realPath: plan.realPath,
      before,
      changed,
      backupPath: null,
    };
    outcomes.push(outcome);
    if (!changed) continue;
    steps.push({
      plan,
      before,
      after,
      viewBefore,
      viewAfter,
      backupPath: null,
      touched: false,
      row: {
        operation_id: operationId,
        position: steps.length,
        logical_id: plan.logicalId,
        path: plan.path,
        real_path: plan.realPath,
        projection: plan.projection ?? null,
        scope: plan.scope,
        agent: plan.agent ?? null,
        before_state: viewBefore.state,
        before_hash: viewBefore.hash,
        before_size: viewBefore.size,
        before_mode: viewBefore.mode,
        after_state: viewAfter.state,
        after_hash: viewAfter.hash,
        after_size: viewAfter.size,
        after_mode: viewAfter.mode,
        result: 'pending',
        error_code: null,
      },
    });
  }
  return { outcomes, steps };
}

const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Refuses a change whose own undo data would not fit, before anything is touched. */
export function assertFitsHistory(contents: Map<string, Buffer>): void {
  const needed = [...contents.values()].reduce((sum, content) => sum + content.length, 0);
  const budget = maxHistoryBytes();
  if (needed <= budget) return;
  throw new OperationError(
    `Nothing was changed. Keeping this change revertible needs ${megabytes(needed)}, but History ` +
      `may use ${megabytes(budget)}. Raise the History size limit in Settings and try again`,
    507,
    'history_full',
    { neededBytes: needed, budgetBytes: budget },
  );
}

function historyUnavailable(err: unknown): OperationError {
  return new OperationError(
    `Nothing was changed, because the previous version could not be saved in History: ${
      err instanceof Error ? err.message : String(err)
    }`,
    500,
    'history_unavailable',
  );
}

function makeBackups(steps: Step[]): void {
  for (const step of steps) {
    if (step.before.state !== 'missing') {
      try {
        step.backupPath = step.plan.backup?.(step.before.content as Buffer) ?? null;
      } catch (err) {
        throw new OperationError(
          `Failed to create backup: ${err instanceof Error ? err.message : String(err)}`,
          500,
          'backup_failed',
        );
      }
    }
  }
}

function applyStep(step: Step): void {
  assertUnchanged(step);
  const { plan, after, row } = step;
  step.touched = true;
  if (after.state === 'missing') unlinkSync(plan.realPath);
  else replaceFile(plan.realPath, after.content as Buffer, after.mode as number);

  const written = readFileState(plan.realPath);
  if (written.state !== after.state || written.hash !== after.hash) {
    throw new OperationError(
      `${plan.path} does not hold what was written to it`,
      500,
      'verification_failed',
    );
  }
  // A filesystem without these permission bits: record what it really kept.
  if (written.mode !== after.mode) row.after_mode = written.mode;
}

/** Compares the disk with the two recorded versions. Never writes. */
export function inspectTarget(row: TargetRow): 'applied' | 'not_applied' | 'uncertain' {
  try {
    if (canonicalizePath(row.real_path) !== row.real_path) return 'uncertain';
    const now = viewState(readFileState(row.real_path), row.projection);
    if (sameState(now, { state: row.after_state, hash: row.after_hash, mode: row.after_mode })) {
      return 'applied';
    }
    if (sameState(now, { state: row.before_state, hash: row.before_hash, mode: row.before_mode })) {
      return 'not_applied';
    }
  } catch {
    /* unreadable: nothing can be said about it */
  }
  return 'uncertain';
}

export function statusFor(rows: TargetRow[]): OperationStatus {
  if (rows.some((row) => row.result === 'uncertain')) return 'needs_review';
  const applied = rows.filter((row) => row.result === 'applied').length;
  return applied === rows.length ? 'completed' : applied === 0 ? 'failed' : 'partial';
}

const shortCode = (err: unknown): string => {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Za-z_]{1,40}$/.test(code) ? code : 'write_failed';
};

/** Records how far the operation got. Null when all of it turns out to be in place. */
function stopOperation(operationId: string, steps: Step[], err: unknown): Error | null {
  const code = shortCode(err);
  const open = steps.findIndex((step) => step.row.result !== 'applied');
  const failed = open < 0 ? steps.length - 1 : open;
  steps.slice(failed).forEach(({ row, touched }, index) => {
    if (row.result === 'applied') return;
    row.result = touched ? inspectTarget(row) : index === 0 ? 'not_applied' : 'not_attempted';
    if (index === 0) row.error_code = code;
  });
  const status = statusFor(steps.map((step) => step.row));
  try {
    transaction(() => {
      for (const step of steps) setTargetResult(step.row);
      setStatus(operationId, status, status === 'completed' ? null : code);
    });
    if (status === 'completed') return null;
  } catch {
    /* the operation stays unfinished and is examined again later */
  }
  if (status === 'failed' && err instanceof OperationError) return err;

  const message = err instanceof Error ? err.message : String(err);
  if (status === 'failed') {
    if (code === 'ENOENT') {
      return new OperationError('File disappeared while writing', 409, 'conflict');
    }
    return new OperationError(`Failed to write file: ${message}`, 500, 'write_failed');
  }
  const written = steps.filter((step) => step.row.result === 'applied').length;
  return new OperationError(
    `Stopped at "${steps[failed].plan.path}" after writing ${written} of ${steps.length} file(s): ` +
      `${message}. History shows what was written and can undo it`,
    500,
    'operation_incomplete',
    {
      operationId,
      failed: steps[failed].plan.path,
      written: steps.filter((s) => s.row.result === 'applied').map((s) => s.plan.path),
    },
  );
}

/** Removes folders an operation created, if nothing else has been put in them. */
export function removeEmptyFolders(folders: string[]): void {
  for (const folder of folders) {
    try {
      if (canonicalizePath(folder) === folder && readdirSync(folder).length === 0) {
        rmdirSync(folder);
      }
    } catch {
      /* someone else uses or removed it */
    }
  }
}

/** Applies the History limits. Never blocks the write that has just succeeded. */
export function pruneHistory(): void {
  try {
    deleteOperations(operationsOverLimit(getHistoryLimits()));
  } catch (err) {
    console.error('[history] cleanup failed:', err instanceof Error ? err.message : err);
  }
}

/**
 * The only way aidit writes a user's file. Every version involved is stored and the plan
 * is committed to SQLite before the first write. Each target is checked again right
 * before it is written and read back after. SQLite cannot roll a file back, so an
 * operation that stops halfway stays recorded as such.
 *
 * Runs synchronously, which keeps writes inside one aidit process in order. Another
 * program can still write between the last check and the rename.
 */
export function runOperation(meta: OperationMeta, plans: PlannedTarget[]): OperationOutcome {
  const operationId = randomUUID();
  const { outcomes, steps } = prepareSteps(operationId, plans);
  if (steps.length === 0) return { operationId: null, targets: outcomes };

  const contents = new Map<string, Buffer>();
  for (const { viewBefore, viewAfter } of steps) {
    for (const { hash, content } of [viewBefore, viewAfter]) {
      if (hash && content) contents.set(hash, content);
    }
  }
  assertFitsHistory(contents);
  makeBackups(steps);
  try {
    insertOperation(
      {
        id: operationId,
        request_id: meta.requestId ?? null,
        created_at: new Date().toISOString(),
        workspace_dir: canonicalizePath(meta.workspaceDir ?? getWorkspaceDir()),
        area: meta.area,
        action: meta.action,
        item: meta.item.slice(0, 200),
        agent: meta.agent ?? null,
        source_agent: meta.sourceAgent ?? null,
        has_global: Number(steps.some((step) => step.plan.scope === 'global')),
        has_project: Number(steps.some((step) => step.plan.scope === 'project')),
        status: 'prepared',
        reverts_id: meta.revertsId ?? null,
        details: JSON.stringify(meta.details ?? {}),
      },
      steps.map((step) => step.row),
      missingFolders(steps.filter((s) => s.after.state !== 'missing').map((s) => s.plan.realPath)),
      contents,
    );
  } catch (err) {
    throw historyUnavailable(err);
  }

  try {
    // One known conflict stops the whole group before its first write.
    for (const step of steps) assertUnchanged(step);
    setStatus(operationId, 'applying');
    for (const step of steps) {
      applyStep(step);
      step.row.result = 'applied';
      setTargetResult(step.row);
    }
    setStatus(operationId, 'completed');
  } catch (err) {
    const stopped = stopOperation(operationId, steps, err);
    if (stopped) throw stopped;
  }

  for (const step of steps) {
    try {
      step.plan.written?.({ before: step.before, backupPath: step.backupPath, operationId });
    } catch (err) {
      console.error('[history] bookkeeping failed:', err instanceof Error ? err.message : err);
    }
    const outcome = outcomes.find((item) => item.realPath === step.plan.realPath);
    if (outcome) outcome.backupPath = step.backupPath;
  }
  pruneHistory();
  return { operationId, targets: outcomes };
}

/**
 * Settles operations that were cut off, e.g. by a crash, from what is on disk. Reads
 * only: it never writes a user's file and never adds a second history entry.
 */
export function reconcileOperations(): number {
  const unfinished = getUnfinished();
  for (const operation of unfinished) {
    const rows = getTargets(operation.id);
    for (const row of rows) {
      if (row.result === 'pending') row.result = inspectTarget(row);
    }
    transaction(() => {
      for (const row of rows) setTargetResult(row);
      const status = statusFor(rows);
      setStatus(operation.id, status, status === 'completed' ? null : 'interrupted');
    });
  }
  return unfinished.length;
}
