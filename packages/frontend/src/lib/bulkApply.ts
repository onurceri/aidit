import { changeServers, toServerInput } from '../api/client';
import type { ServerInput } from '../api/client';
import type { TargetConfig } from './targetConfigs';
import { serverInputSignature } from './profile';

export type ConflictMode = 'skip' | 'overwrite';
export type PlanAction = 'add' | 'overwrite' | 'skip-unchanged' | 'skip-conflict';
export type BulkApplyAction = 'add' | 'overwrite';

export interface PlannedOperation {
  target: TargetConfig;
  server: ServerInput;
  action: PlanAction;
}

export interface BulkPlan {
  operations: PlannedOperation[];
  add: PlannedOperation[];
  overwrite: PlannedOperation[];
  skipUnchanged: PlannedOperation[];
  skipConflict: PlannedOperation[];
  conflicts: PlannedOperation[];
}

/** A plan as the user saw it when the confirmation opened. */
export interface ConfirmedPlan {
  plan: BulkPlan;
  description: string;
  confirmLabel: string;
}

export interface ApplyOperationResult {
  targetLabel: string;
  targetPath: string;
  serverName: string;
  action: BulkApplyAction;
  ok: boolean;
  error?: string;
}

export interface BulkApplyResult {
  succeeded: number;
  failed: number;
  results: ApplyOperationResult[];
}

export function planBulkApply(
  servers: ServerInput[],
  targets: TargetConfig[],
  conflictMode: ConflictMode,
): BulkPlan {
  const operations: PlannedOperation[] = [];
  const add: PlannedOperation[] = [];
  const overwrite: PlannedOperation[] = [];
  const skipUnchanged: PlannedOperation[] = [];
  const skipConflict: PlannedOperation[] = [];
  const conflicts: PlannedOperation[] = [];

  for (const target of targets) {
    if (!target.canAddServers) continue;
    for (const server of servers) {
      const name = server.name.trim();
      if (!name) continue;
      const normalized: ServerInput = { ...server, name };
      const existing = target.servers.find((s) => s.name === name);
      let action: PlanAction;
      if (!existing) {
        action = 'add';
      } else {
        const existingInput = toServerInput(existing);
        if (
          existingInput &&
          serverInputSignature(existingInput) === serverInputSignature(normalized)
        ) {
          action = 'skip-unchanged';
        } else if (conflictMode === 'overwrite') {
          action = 'overwrite';
        } else {
          action = 'skip-conflict';
        }
      }
      const op: PlannedOperation = { target, server: normalized, action };
      operations.push(op);
      if (action === 'add') add.push(op);
      else if (action === 'overwrite') {
        overwrite.push(op);
        conflicts.push(op);
      } else if (action === 'skip-unchanged') skipUnchanged.push(op);
      else {
        skipConflict.push(op);
        conflicts.push(op);
      }
    }
  }

  return { operations, add, overwrite, skipUnchanged, skipConflict, conflicts };
}

export function pendingCount(plan: BulkPlan): number {
  return plan.add.length + plan.overwrite.length;
}

/** Writes the plan as one change. If any file changed since, none of them is written. */
export async function applyBulkPlan(plan: BulkPlan): Promise<BulkApplyResult> {
  const pending = plan.operations.filter((op) => op.action === 'add' || op.action === 'overwrite');
  const { results: written } = await changeServers(
    pending.map(({ target, server }) => ({
      pathEntryId: target.pathEntryId,
      server,
      expectedLastModified: target.lastModified,
      expectedAbsolutePath: target.absolutePath,
    })),
  );
  const results = pending.map((op, index): ApplyOperationResult => ({
    targetLabel: op.target.label,
    targetPath: op.target.absolutePath,
    serverName: op.server.name,
    action: op.action as BulkApplyAction,
    ok: written[index].ok,
    error: written[index].error,
  }));
  return {
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
  };
}
