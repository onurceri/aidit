import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import type { BulkApplyResult, BulkPlan, ConflictMode } from '../../lib/bulkApply';
import { displayPath } from '../../lib/paths';

export function ConflictModeControl({
  mode,
  onChange,
  conflictCount,
  disabled,
}: {
  mode: ConflictMode;
  onChange: (mode: ConflictMode) => void;
  conflictCount: number;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface-2 px-3 py-2">
      <div className="min-w-0">
        <p className="text-xs font-medium text-fg">When a server name already exists</p>
        <p className="text-[11px] text-fg-2">
          {conflictCount > 0
            ? `${conflictCount} name conflict${conflictCount === 1 ? '' : 's'} detected in the selected files.`
            : 'Skip keeps existing servers untouched. Overwrite replaces them.'}
        </p>
      </div>
      <div className="segmented" role="group" aria-label="Conflict handling">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange('skip')}
          className={`segment ${mode === 'skip' ? 'segment-active' : ''}`}
        >
          Skip conflicts
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange('overwrite')}
          className={`segment ${mode === 'overwrite' ? 'segment-active' : ''}`}
        >
          Overwrite conflicts
        </button>
      </div>
    </div>
  );
}

export function BulkPlanPreview({ plan }: { plan: BulkPlan }) {
  const skipped = plan.skipUnchanged.length + plan.skipConflict.length;
  const pending = plan.add.length + plan.overwrite.length;

  return (
    <div className="card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="heading-section">Apply preview</h3>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="badge">+{plan.add.length} add</span>
          <span className="badge">~{plan.overwrite.length} overwrite</span>
          <span className="badge-outline">{skipped} skipped</span>
          <span className="badge-outline">{plan.skipConflict.length} conflicts skipped</span>
        </div>
      </div>

      {plan.operations.length === 0 ? (
        <p className="text-sm text-fg-2">
          Select at least one server and one writable target file to preview the changes.
        </p>
      ) : (
        <>
          {pending === 0 ? (
            <p className="text-sm text-fg-2">
              Nothing to write. Every selected server is already present or skipped.
            </p>
          ) : null}
          <div className="max-h-56 overflow-y-auto rounded-md border border-border divide-y divide-border">
            {plan.operations.map((op, index) => {
              const isConflict = op.action === 'overwrite' || op.action === 'skip-conflict';
              const tone =
                op.action === 'add'
                  ? 'text-fg'
                  : op.action === 'overwrite'
                    ? 'text-fg'
                    : 'text-fg-3';
              const label =
                op.action === 'add'
                  ? 'add'
                  : op.action === 'overwrite'
                    ? 'overwrite'
                    : op.action === 'skip-unchanged'
                      ? 'unchanged'
                      : 'conflict · skipped';
              return (
                <div
                  key={`${op.target.key}:${op.server.name}:${index}`}
                  className="flex items-center gap-2 px-3 py-1.5 text-xs"
                >
                  {isConflict ? (
                    <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 text-fg-2" />
                  ) : (
                    <span className="w-3.5 flex-shrink-0" />
                  )}
                  <span className={`w-28 flex-shrink-0 ${tone}`}>{label}</span>
                  <span className="font-medium text-fg truncate">{op.server.name}</span>
                  <span className="text-fg-2 truncate">
                    → {op.target.label} · {displayPath(op.target.absolutePath)}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

export function ApplyResultList({ result }: { result: BulkApplyResult | null }) {
  if (!result) return null;
  return (
    <div className="card p-4 space-y-2">
      <div className="flex items-center gap-2">
        {result.failed === 0 ? (
          <CheckCircle2 className="w-4 h-4 text-fg" />
        ) : (
          <XCircle className="w-4 h-4 text-fg" />
        )}
        <h3 className="heading-section">
          {result.succeeded} applied
          {result.failed > 0 ? ` · ${result.failed} failed` : ''}
        </h3>
      </div>
      <div className="max-h-48 overflow-y-auto divide-y divide-border rounded-md border border-border">
        {result.results.map((row, index) => (
          <div key={`${row.targetPath}:${row.serverName}:${index}`} className="px-3 py-1.5 text-xs">
            <div className="flex items-center gap-2">
              <span className={`status-dot ${row.ok ? 'status-ok' : 'status-err'}`} />
              <span className="font-medium text-fg">{row.serverName}</span>
              <span className="text-fg-2">
                {row.action} → {row.targetLabel} · {displayPath(row.targetPath)}
              </span>
            </div>
            {row.error ? <p className="mt-0.5 pl-4 text-fg-2">{row.error}</p> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
