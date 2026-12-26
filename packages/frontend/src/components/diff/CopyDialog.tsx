import { useId, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { PendingCopy } from '../../hooks/useServerCopy';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { ExposureNotice } from '../ExposureNotice';
import { DiffView } from '../DiffView';
import { comparableEntry, copyKind } from '../../lib/compare';
import { displayPath } from '../../lib/paths';

interface CopyDialogProps {
  pendingCopy: PendingCopy;
  busy: boolean;
  onConfirm: (name: string) => void;
  onCancel: () => void;
}

/** Previews copying one server into another file. */
export function CopyDialog({ pendingCopy, busy, onConfirm, onCancel }: CopyDialogProps) {
  const id = useId();
  const [name, setName] = useState(pendingCopy.serverName);
  const { toConfig, fromConfig } = pendingCopy;
  const findExisting = (value: string) => toConfig.mcpServers.find((s) => s.name === value) ?? null;
  const existing = findExisting(name.trim());
  const initiallyExists = findExisting(pendingCopy.serverName) !== null;
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useDialogFocus(true, onCancel, initiallyExists ? cancelRef : confirmRef);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-xs"
        onClick={onCancel}
        aria-hidden
      />
      <div
        ref={dialogRef}
        role={existing ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        tabIndex={-1}
        className="relative mx-4 w-full max-w-3xl max-h-[90vh] overflow-auto rounded-md border border-border bg-surface p-6 shadow-md"
      >
        <div className="flex items-start gap-3">
          {existing ? (
            <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-border-strong bg-surface-3">
              <AlertTriangle className="w-4 h-4 text-fg" />
            </div>
          ) : null}
          <div className="flex-1 min-w-0">
            <h3 id={`${id}-title`} className="text-base font-semibold text-fg">
              {existing ? `Replace "${name.trim()}"?` : `Copy "${pendingCopy.serverName}"?`}
            </h3>
            <div id={`${id}-description`} className="mt-1.5 space-y-1 text-xs text-fg-2">
              <p className="break-all">
                <span className="text-fg-3">From:</span> {pendingCopy.fromLabel},{' '}
                <span className="font-mono">
                  {displayPath(pendingCopy.fromConfig.absolutePath)}
                </span>
              </p>
              <p className="break-all">
                <span className="text-fg-3">To:</span> {pendingCopy.toOwner},{' '}
                <span className="font-mono">{displayPath(pendingCopy.toConfig.absolutePath)}</span>
              </p>
              <p>{copyKind(fromConfig, toConfig)}. The source file is not changed.</p>
            </div>
            <label className="mt-3 block space-y-1">
              <span className="text-xs text-fg-2">Name in the destination</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={busy}
                className="input w-full text-xs"
              />
            </label>
            {existing ? (
              <p role="status" className="mt-2 text-xs text-fg">
                The destination already has a server with this name. Change the name to keep both,
                or cancel to leave it as it is. Replacing it keeps a backup of the file.
              </p>
            ) : null}
            {pendingCopy.losses.length > 0 ? (
              <div className="mt-3 p-2.5 rounded-md border border-border-strong bg-surface-2 flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-fg flex-shrink-0 mt-0.5" />
                <p className="text-xs text-fg">
                  This copy cannot preserve: {pendingCopy.losses.join(', ')}. The destination config
                  will not contain that field or state.
                </p>
              </div>
            ) : null}
            <ExposureNotice
              copies={[{ server: pendingCopy.server, target: displayPath(toConfig.absolutePath) }]}
            />
            <div className="mt-4">
              <p className="text-xs font-medium text-fg-2 mb-1.5">Preview (secrets masked)</p>
              <div className="card overflow-auto max-h-72">
                <DiffView
                  oldJson={existing ? comparableEntry(existing) : {}}
                  newJson={comparableEntry(pendingCopy.server)}
                  oldLabel="In the destination now"
                  newLabel="Server being copied"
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
            onClick={() => onConfirm(name.trim())}
            disabled={busy || !name.trim()}
            className={existing ? 'btn-danger' : 'btn-primary'}
          >
            {existing ? 'Replace' : 'Copy'}
          </button>
        </div>
      </div>
    </div>
  );
}
