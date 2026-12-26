import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, Globe, Loader, RotateCcw } from 'lucide-react';
import type {
  HistoryDetail,
  HistoryDiff,
  HistoryRequestAction,
  HistoryTarget,
} from '../../../../shared/history.js';
import { useToast } from '../../context/ToastContext';
import { entrySummary, entryTitle, STATUS_LABELS, versionText } from '../../lib/history';
import { historyApi } from '../../lib/historyApi';
import { displayPath } from '../../lib/paths';
import { skipReasonText } from '../../lib/skills';
import { BlockerList } from './BlockerList';
import { HistoryDiffView } from './HistoryDiffView';
import { RecoveryDialog } from './RecoveryDialog';

const RESULTS: Record<HistoryTarget['result'], string> = {
  pending: 'Not finished',
  applied: 'Written',
  not_applied: 'Not written',
  not_attempted: 'Not attempted',
  uncertain: 'Unclear, check this file',
};

interface HistoryDetailViewProps {
  id: string;
  /** Changes when files changed on disk, so that what can be reverted is checked again. */
  revision: string | null;
  onSelect: (id: string | null) => void;
  onChanged: () => void;
}

/** Key by id. */
export function HistoryDetailView({ id, revision, onSelect, onChanged }: HistoryDetailViewProps) {
  const { addToast } = useToast();
  const [detail, setDetail] = useState<HistoryDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<{ title: string; request: HistoryRequestAction } | null>(
    null,
  );

  const load = useCallback(async () => {
    try {
      setDetail(await historyApi.detail(id));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'This change could not be loaded');
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load, revision]);

  if (error) {
    return (
      <div className="space-y-3 p-6">
        <p role="alert" className="text-sm text-fg">
          {error}
        </p>
        <button type="button" onClick={() => onSelect(null)} className="btn-secondary btn-sm">
          Back to the list
        </button>
      </div>
    );
  }
  if (!detail) {
    return (
      <div role="status" aria-label="Loading" className="flex justify-center py-16">
        <Loader className="h-5 w-5 animate-spin text-fg-2" />
      </div>
    );
  }

  const keepFiles = async () => {
    try {
      await historyApi.review(id);
      addToast('success', 'Kept the files as they are');
      onChanged();
      await load();
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Could not save your choice');
    }
  };

  return (
    <div className="space-y-5 px-6 py-5">
      <header className="space-y-2">
        <button type="button" onClick={() => onSelect(null)} className="btn-ghost btn-sm lg:hidden">
          <ChevronLeft className="h-3.5 w-3.5" />
          All changes
        </button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="break-words text-base font-semibold text-fg">{entryTitle(detail)}</h2>
            <p className="mt-1 text-sm text-fg-2">{entrySummary(detail)}</p>
            <p className="mt-1 text-xs text-fg-3">
              {new Date(detail.createdAt).toLocaleString()} · {STATUS_LABELS[detail.status]}
              {detail.errorCode ? ` (${detail.errorCode})` : ''}
            </p>
            <p className="mt-1 break-all font-mono text-xs text-fg-3">
              {displayPath(detail.workspaceDir)}
              {detail.currentWorkspace ? '' : ' (another workspace)'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {detail.awaitsReview ? (
              <button type="button" onClick={() => void keepFiles()} className="btn-secondary">
                Keep files as they are
              </button>
            ) : null}
            <button
              type="button"
              onClick={() =>
                setRecovery({
                  title: `Revert: ${entryTitle(detail)}`,
                  request: { action: 'revert' },
                })
              }
              className={detail.revert.possible ? 'btn-primary' : 'btn-secondary'}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {detail.revert.possible
                ? detail.awaitsReview
                  ? 'Undo what was written'
                  : 'Revert'
                : 'Why not revert?'}
            </button>
          </div>
        </div>
        {detail.revertsId ? (
          detail.revertsAvailable ? (
            <button
              type="button"
              onClick={() => onSelect(detail.revertsId)}
              className="text-xs text-fg underline"
            >
              Open the original change
            </button>
          ) : (
            <p className="text-xs text-fg-3">The original change was cleaned up.</p>
          )
        ) : null}
        {detail.revertedBy.length > 0 ? (
          <button
            type="button"
            onClick={() => onSelect(detail.revertedBy[0])}
            className="text-xs text-fg underline"
          >
            This was reverted. Open the revert
          </button>
        ) : null}
      </header>

      <BlockerList blockers={detail.revert.blockers} />

      <section className="space-y-3" aria-label="Files">
        {detail.targets.map((target) => (
          <TargetCard
            key={target.position}
            id={id}
            revision={revision}
            target={target}
            only={detail.targets.length === 1}
            onRestore={(side) =>
              setRecovery({
                title: `Restore the version ${side} this change`,
                request: { action: 'restore', position: target.position, side },
              })
            }
          />
        ))}
      </section>

      {detail.servers.length > 0 ? (
        <section className="card p-4 text-xs" aria-label="Servers">
          <h3 className="font-medium text-fg">Servers</h3>
          <ul className="mt-2 space-y-1 text-fg-2">
            {detail.servers.map((server, index) => (
              <li key={index} className="break-all">
                {server.name}: {server.ok ? 'written to' : 'could not be written to'}{' '}
                <span className="font-mono">{displayPath(server.file)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {detail.unchanged.length + detail.skipped.length > 0 ? (
        <section className="card p-4 text-xs text-fg-2" aria-label="Files left alone">
          {detail.unchanged.length > 0 ? (
            <p className="break-words">Already the same: {detail.unchanged.join(', ')}</p>
          ) : null}
          {detail.skipped.map((file) => (
            <p key={file.path} className="break-words">
              Skipped {file.path}: {skipReasonText(file.reason)}
            </p>
          ))}
        </section>
      ) : null}

      {recovery ? (
        <RecoveryDialog
          id={id}
          {...recovery}
          onClose={() => {
            setRecovery(null);
            void load();
          }}
          onDone={(operationId) => {
            setRecovery(null);
            onChanged();
            if (operationId) onSelect(operationId);
            else void load();
          }}
        />
      ) : null}
    </div>
  );
}

function TargetCard({
  id,
  revision,
  target,
  only,
  onRestore,
}: {
  id: string;
  revision: string | null;
  target: HistoryTarget;
  only: boolean;
  onRestore: (side: 'before' | 'after') => void;
}) {
  const [open, setOpen] = useState(only);
  const [withCurrent, setWithCurrent] = useState(false);
  const [diff, setDiff] = useState<HistoryDiff | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    historyApi.diff(id, target.position).then(
      (next) => {
        if (cancelled) return;
        setDiff(next);
        setError(null);
      },
      (err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load the file');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, id, target.position, revision]);

  const same = diff && withCurrent && JSON.stringify(diff.after) === JSON.stringify(diff.current);
  return (
    <details
      className="card"
      open={open}
      onToggle={(event) => setOpen((event.target as HTMLDetailsElement).open)}
    >
      <summary className="cursor-pointer p-3 text-xs">
        <span className="break-all font-mono text-fg">{displayPath(target.path)}</span>
        {target.scope === 'global' ? (
          <span className="badge ml-2">
            <Globe className="h-3 w-3" />
            global
          </span>
        ) : null}
        <span className="mt-1 block pl-4 text-fg-3">
          {RESULTS[target.result]}
          {target.errorCode ? ` (${target.errorCode})` : ''} · {versionText(target.before)} →{' '}
          {versionText(target.after)}
        </span>
        {target.realPath !== target.path && target.realPath !== 'registry' ? (
          <span className="mt-1 block break-all pl-4 font-mono text-fg-3">
            Real file: {displayPath(target.realPath)}
          </span>
        ) : null}
        {target.projection ? (
          <span className="mt-1 block pl-4 text-fg-3">
            Only the servers of this workspace. The rest of the file is not part of this change.
          </span>
        ) : null}
      </summary>
      <div className="space-y-3 border-t border-border p-3">
        {error ? (
          <p role="alert" className="text-xs text-fg">
            {error}
          </p>
        ) : null}
        {diff ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="segmented">
                {[false, true].map((value) => (
                  <button
                    key={String(value)}
                    type="button"
                    aria-pressed={withCurrent === value}
                    onClick={() => setWithCurrent(value)}
                    className={`segment ${withCurrent === value ? 'segment-active' : ''}`}
                  >
                    {value ? 'Compare with now' : 'This change'}
                  </button>
                ))}
              </div>
              <span className="ml-auto flex gap-2">
                {(['before', 'after'] as const).map((side) =>
                  target[side].state === 'missing' ? null : (
                    <button
                      key={side}
                      type="button"
                      onClick={() => onRestore(side)}
                      className="btn-secondary btn-sm"
                    >
                      Restore version {side}
                    </button>
                  ),
                )}
              </span>
            </div>
            {same ? (
              <p className="helper">The file is still as this change left it.</p>
            ) : (
              <HistoryDiffView
                before={withCurrent ? diff.after : diff.before}
                after={withCurrent ? diff.current : diff.after}
                beforeLabel={withCurrent ? 'After this change' : 'Before'}
                afterLabel={withCurrent ? 'Now' : 'After'}
                hiddenDifference={!withCurrent && diff.hiddenDifference}
              />
            )}
          </>
        ) : null}
      </div>
    </details>
  );
}
