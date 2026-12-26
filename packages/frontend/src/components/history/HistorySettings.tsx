import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { HistoryCleanupPreview, HistoryUsageResponse } from '../../../../shared/history.js';
import { useToast } from '../../context/ToastContext';
import { formatBytes } from '../../lib/format';
import { historyApi, type CleanupRequest } from '../../lib/historyApi';
import { errorCode } from '../../lib/skills';
import { ConfirmModal } from '../ConfirmModal';

const day = (iso: string) => new Date(iso).toLocaleDateString();

/** How much History keeps. Nothing is deleted before its count was shown and agreed to. */
export function HistorySettings() {
  const { addToast } = useToast();
  const [usage, setUsage] = useState<HistoryUsageResponse | null>(null);
  const [operations, setOperations] = useState('');
  const [megabytes, setMegabytes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{
    request: CleanupRequest;
    preview: HistoryCleanupPreview;
    /** The history changed after an earlier confirmation, so this asks again. */
    again: boolean;
  } | null>(null);

  const show = useCallback((next: HistoryUsageResponse) => {
    setUsage(next);
    setOperations(String(next.maxOperations));
    setMegabytes(String(next.maxMegabytes));
    setError(null);
  }, []);
  const fail = (err: unknown) =>
    setError(err instanceof Error ? err.message : 'History settings are not available');

  useEffect(() => {
    historyApi.usage().then(show, fail);
  }, [show]);

  const apply = async (request: CleanupRequest, { deletes, token }: HistoryCleanupPreview) => {
    setPending(null);
    try {
      show(await historyApi.cleanup(request, token));
      addToast('success', deletes > 0 ? `Deleted ${deletes} from History` : 'Saved');
    } catch (err) {
      if (errorCode(err) === 'stale_preview') await askAgain(request);
      else fail(err);
    }
  };

  const askAgain = async (request: CleanupRequest) => {
    try {
      const preview = await historyApi.previewCleanup(request);
      setUsage(await historyApi.usage());
      if (preview.deletes > 0) setPending({ request, preview, again: true });
      else setError('History changed in the meantime. Nothing was deleted');
    } catch (err) {
      fail(err);
    }
  };

  const ask = async (request: CleanupRequest) => {
    try {
      const preview = await historyApi.previewCleanup(request);
      if (preview.deletes > 0) setPending({ request, preview, again: false });
      else if ('all' in request) addToast('success', 'There is nothing to delete');
      else await apply(request, preview);
    } catch (err) {
      fail(err);
    }
  };

  const changed =
    usage !== null &&
    (operations !== String(usage.maxOperations) || megabytes !== String(usage.maxMegabytes));

  return (
    <section className="card p-6">
      <h2 className="text-sm font-semibold text-fg">History</h2>
      <p className="mt-1 text-sm text-fg-2">
        {usage
          ? `${usage.operations} changes, ${formatBytes(usage.bytes)} of stored versions${
              usage.oldest ? `, since ${day(usage.oldest)}` : ''
            }`
          : 'Loading'}
        {usage && usage.awaitingReview > 0
          ? `. ${usage.awaitingReview} unfinished, kept until you decide about them`
          : ''}
        .{' '}
        <Link to="/history" className="text-fg underline">
          Open History
        </Link>
      </p>
      <p className="mt-1 text-xs text-fg-3">
        Stored versions hold the real contents of your files, including keys. Only your user account
        may read them, but they are not encrypted.
      </p>
      <form
        className="mt-4 flex flex-wrap items-end gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void ask({ maxOperations: Number(operations), maxMegabytes: Number(megabytes) });
        }}
      >
        <label className="label mb-0">
          Changes to keep
          <input
            type="number"
            min={1}
            max={10000}
            required
            value={operations}
            onChange={(event) => setOperations(event.target.value)}
            className="input mt-1 h-8"
          />
        </label>
        <label className="label mb-0">
          Size limit (MB)
          <input
            type="number"
            min={16}
            max={10240}
            required
            value={megabytes}
            onChange={(event) => setMegabytes(event.target.value)}
            className="input mt-1 h-8"
          />
        </label>
        <button type="submit" disabled={!changed} className="btn-primary">
          Save
        </button>
        <button
          type="button"
          onClick={() => void ask({ all: true })}
          disabled={!usage || usage.operations === 0}
          className="btn-secondary"
        >
          Delete History
        </button>
      </form>
      <p className="helper mt-2">
        The oldest changes go first once either limit is reached. Backups below are separate.
      </p>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-fg">
          {error}
        </p>
      ) : null}
      <ConfirmModal
        open={pending !== null}
        title={`Delete ${pending?.preview.deletes ?? 0} changes from History?`}
        description={`${
          pending?.again ? 'History changed after you were asked, so nothing was deleted yet. ' : ''
        }They can no longer be reverted, and this cannot be undone. It frees ${formatBytes(
          pending?.preview.freesBytes ?? 0,
        )}. ${pending?.preview.keeps ?? 0} changes stay${
          pending?.preview.oldestKept ? `, from ${day(pending.preview.oldestKept)} on` : ''
        }. Your files and the backups below are not touched.`}
        confirmLabel="Delete for good"
        onConfirm={() => {
          if (pending) void apply(pending.request, pending.preview);
        }}
        onCancel={() => setPending(null)}
      />
    </section>
  );
}
