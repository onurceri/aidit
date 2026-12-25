import { useId, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { PendingCopy } from '../../hooks/useServerCopy';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { DiffView } from '../DiffView';
import { displayPath } from '../../lib/paths';

interface CopyDialogProps {
  pendingCopy: PendingCopy;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Previews copying one server into another file. */
export function CopyDialog({ pendingCopy, busy, onConfirm, onCancel }: CopyDialogProps) {
  const id = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useDialogFocus(true, onCancel, pendingCopy.existing ? cancelRef : confirmRef);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-sm"
        onClick={onCancel}
        aria-hidden
      />
      <div
        ref={dialogRef}
        role={pendingCopy.existing ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        tabIndex={-1}
        className="relative mx-4 w-full max-w-3xl max-h-[90vh] overflow-auto rounded-md border border-border bg-surface p-6 shadow-md"
      >
        <div className="flex items-start gap-3">
          {pendingCopy.existing ? (
            <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-border-strong bg-surface-3">
              <AlertTriangle className="w-4 h-4 text-fg" />
            </div>
          ) : null}
          <div className="flex-1 min-w-0">
            <h3 id={`${id}-title`} className="text-base font-semibold text-fg">
              {pendingCopy.existing
                ? `Overwrite "${pendingCopy.serverName}"?`
                : `Copy "${pendingCopy.serverName}"?`}
            </h3>
            <div id={`${id}-description`} className="mt-1.5 space-y-1 text-xs text-fg-2">
              <p className="break-all">
                <span className="text-fg-3">From:</span>{' '}
                <span className="font-mono">
                  {displayPath(pendingCopy.fromConfig.absolutePath)}
                </span>
              </p>
              <p className="break-all">
                <span className="text-fg-3">To:</span>{' '}
                <span className="font-mono">{displayPath(pendingCopy.toConfig.absolutePath)}</span>
              </p>
            </div>
            {pendingCopy.losses.length > 0 ? (
              <div className="mt-3 p-2.5 rounded-md border border-border-strong bg-surface-2 flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-fg flex-shrink-0 mt-0.5" />
                <p className="text-xs text-fg">
                  This copy cannot preserve: {pendingCopy.losses.join(', ')}. The destination config
                  will not contain that field or state.
                </p>
              </div>
            ) : null}
            <div className="mt-4">
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-xs font-medium text-fg-2">Preview (secrets masked)</p>
                <p className="text-[11px] text-fg-3">Current destination vs incoming source</p>
              </div>
              <div className="card overflow-auto max-h-72">
                <DiffView
                  oldJson={(pendingCopy.existing?.raw ?? {}) as Record<string, unknown>}
                  newJson={pendingCopy.server.raw as Record<string, unknown>}
                  oldLabel="Current destination"
                  newLabel="Incoming source"
                />
              </div>
            </div>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button ref={cancelRef} type="button" onClick={onCancel} className="btn-secondary">
            Cancel
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={pendingCopy.existing ? 'btn-danger' : 'btn-primary'}
          >
            {pendingCopy.existing ? 'Overwrite' : 'Copy'}
          </button>
        </div>
      </div>
    </div>
  );
}
