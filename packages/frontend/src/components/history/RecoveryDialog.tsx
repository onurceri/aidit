import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader } from 'lucide-react';
import type { HistoryPreview, HistoryRequestAction } from '../../../../shared/history.js';
import { useToast } from '../../context/ToastContext';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { effectSummary, entryTitle } from '../../lib/history';
import { historyApi } from '../../lib/historyApi';
import { displayPath } from '../../lib/paths';
import { relativeTime } from '../../lib/time';
import { BlockerList } from './BlockerList';
import { HistoryDiffView } from './HistoryDiffView';

const EFFECTS = {
  replace: 'Will be changed',
  recreate: 'Will be created again',
  remove: 'Will be removed',
  permissions: 'Will get its permissions back',
};

interface RecoveryDialogProps {
  id: string;
  request: HistoryRequestAction;
  title: string;
  onClose: () => void;
  /** Gets the new operation, or null when nothing had to change. */
  onDone: (operationId: string | null) => void;
}

/** Shows exactly what a revert or restore will do, and does it only on confirmation. */
export function RecoveryDialog({ id, request, title, onClose, onDone }: RecoveryDialogProps) {
  const { addToast } = useToast();
  const [preview, setPreview] = useState<HistoryPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [globalAgreed, setGlobalAgreed] = useState(false);
  // One id per confirmation: a double click or a lost answer must not run it twice.
  const requestId = useRef(crypto.randomUUID());
  const cancelRef = useRef<HTMLButtonElement>(null);
  const close = () => {
    if (!busy) onClose();
  };
  const dialogRef = useDialogFocus(true, close, cancelRef);

  const load = useCallback(async () => {
    try {
      setPreview(await historyApi.preview(id, request));
    } catch (err) {
      setPreview(null);
      setError(err instanceof Error ? err.message : 'The preview could not be loaded');
    }
  }, [id, request]);

  useEffect(() => {
    void load();
  }, [load]);

  const blocked = !preview || preview.blockers.length > 0 || preview.files.length === 0;

  const confirm = async () => {
    if (blocked || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await historyApi.apply(preview, request, requestId.current, globalAgreed);
      addToast('success', request.action === 'revert' ? 'Change reverted' : 'Version restored');
      onDone(result.operationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nothing was changed');
      setGlobalAgreed(false);
      requestId.current = crypto.randomUUID();
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-xs" onClick={close} aria-hidden />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="recovery-title"
        tabIndex={-1}
        className="relative flex max-h-[90vh] w-full max-w-4xl flex-col rounded-md border border-border bg-surface shadow-md"
      >
        <div className="border-b border-border px-5 py-3">
          <h2 id="recovery-title" className="text-sm font-semibold text-fg">
            {title}
          </h2>
          {preview && preview.files.length > 0 && !blocked ? (
            <p className="mt-1 text-xs text-fg-2">
              {effectSummary(preview)}. This becomes a new entry in History, so it can be reverted
              too.
            </p>
          ) : null}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && !preview?.blockers.length ? (
            <p role="alert" className="card border-border-strong p-3 text-sm text-fg">
              {error}
            </p>
          ) : null}
          {!preview && !error ? (
            <div role="status" aria-label="Loading" className="flex justify-center py-12">
              <Loader className="h-5 w-5 animate-spin text-fg-2" />
            </div>
          ) : null}
          {preview ? (
            <>
              <BlockerList blockers={preview.blockers} />
              {preview.leftOut.length > 0 ? (
                <div className="text-xs text-fg-2">
                  <p>Not touched, because aidit did not finish writing them:</p>
                  <ul className="mt-1 list-disc pl-5">
                    {preview.leftOut.map((path) => (
                      <li key={path} className="break-all font-mono">
                        {displayPath(path)}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {preview.laterChanges.length > 0 ? (
                <div className="card p-3 text-xs text-fg-2">
                  <p className="font-medium text-fg">
                    {request.action === 'restore'
                      ? 'These later changes to the file will be replaced. They stay in History:'
                      : 'The same files were changed later. Revert these first, from the top:'}
                  </p>
                  <ul className="mt-1 list-disc pl-5">
                    {preview.laterChanges.map((entry) => (
                      <li key={entry.id}>
                        {entryTitle(entry)}, {relativeTime(entry.createdAt)}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {(blocked ? [] : preview.files).map((file) => (
                <details key={file.position} open={preview.files.length <= 3}>
                  <summary className="cursor-pointer text-xs">
                    <span className="font-medium text-fg">{EFFECTS[file.effect]}:</span>{' '}
                    <span className="break-all font-mono text-fg-2">{displayPath(file.path)}</span>
                    {file.scope === 'global' ? <span className="badge ml-2">global</span> : null}
                    {file.realPath !== file.path && file.realPath !== 'registry' ? (
                      <span className="block break-all pl-4 font-mono text-fg-3">
                        Real file: {displayPath(file.realPath)}
                      </span>
                    ) : null}
                  </summary>
                  <div className="mt-2 pl-4">
                    <HistoryDiffView
                      before={file.current}
                      after={file.next}
                      beforeLabel="Now"
                      afterLabel={
                        request.action === 'revert' ? 'After reverting' : 'After restoring'
                      }
                      hiddenDifference={file.hiddenDifference}
                    />
                  </div>
                </details>
              ))}
            </>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3">
          {preview?.requiresGlobalConfirm && !blocked ? (
            <label className="mr-auto flex items-center gap-2 text-xs text-fg">
              <input
                type="checkbox"
                checked={globalAgreed}
                onChange={(event) => setGlobalAgreed(event.target.checked)}
              />
              This affects every project
            </label>
          ) : null}
          <button
            ref={cancelRef}
            type="button"
            onClick={close}
            disabled={busy}
            className="btn-secondary"
          >
            {blocked ? 'Close' : 'Cancel'}
          </button>
          {!blocked ? (
            <button
              type="button"
              onClick={() => void confirm()}
              disabled={busy || (preview.requiresGlobalConfirm && !globalAgreed)}
              className="btn-primary"
            >
              {busy ? <Loader className="h-3.5 w-3.5 animate-spin" /> : null}
              {request.action === 'revert' ? 'Revert' : 'Restore'}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
