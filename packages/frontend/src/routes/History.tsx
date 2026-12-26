import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, Globe, History as HistoryIcon, Loader, X } from 'lucide-react';
import type { HistoryEntry } from '../../../shared/history.js';
import { HistoryDetailView } from '../components/history/HistoryDetailView';
import { EmptyState, Page } from '../components/Layout';
import { useScan } from '../hooks/useScan';
import {
  ACTION_LABELS,
  AREA_LABELS,
  entrySummary,
  entryTitle,
  isFiltered,
  NO_FILTERS,
  STATUS_LABELS,
  type HistoryFilters,
} from '../lib/history';
import { historyApi } from '../lib/historyApi';
import { displayPath } from '../lib/paths';
import { relativeTime } from '../lib/time';

const VIEWS: { value: HistoryFilters['view']; label: string }[] = [
  { value: 'workspace', label: 'This workspace and global' },
  { value: 'global', label: 'Global only' },
  { value: 'all', label: 'All workspaces' },
];
const STATUSES = ['completed', 'partial', 'needs_review', 'failed'] as const;

export function History() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('id');
  const path = params.get('path') ?? '';
  const { scanResult, lastScanned } = useScan();
  const [local, setLocal] = useState<HistoryFilters>(NO_FILTERS);
  const filters: HistoryFilters = { ...local, path };
  const filterKey = JSON.stringify(filters);

  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [waiting, setWaiting] = useState<HistoryEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const [recovery, page] = await Promise.all([
        historyApi.recovery(),
        historyApi.list(JSON.parse(filterKey) as HistoryFilters),
      ]);
      if (current !== sequence.current) return;
      setWaiting(recovery);
      setEntries(page.entries);
      setCursor(page.nextCursor);
      setError(null);
    } catch (err) {
      if (current !== sequence.current) return;
      setError(err instanceof Error ? err.message : 'History could not be loaded');
    }
  }, [filterKey]);

  // A finished rescan means files or paths changed, possibly through another window.
  useEffect(() => {
    void load();
  }, [load, lastScanned]);

  const loadMore = async () => {
    if (cursor === null) return;
    const current = sequence.current;
    setLoadingMore(true);
    try {
      const page = await historyApi.list(filters, cursor);
      if (current !== sequence.current) return;
      setEntries((prev) => [...(prev ?? []), ...page.entries]);
      setCursor(page.nextCursor);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'More changes could not be loaded');
    } finally {
      setLoadingMore(false);
    }
  };

  const setParam = (key: string, value: string | null) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
  const select = (id: string | null) => setParam('id', id);
  const update = (change: Partial<HistoryFilters>) => setLocal((prev) => ({ ...prev, ...change }));
  const reset = () => {
    setLocal(NO_FILTERS);
    setParam('path', null);
  };

  const agents = [...(scanResult?.agents ?? [])].sort((a, b) => a.label.localeCompare(b.label));

  return (
    <Page title="History" description="What aidit changed, and how to take it back" bare>
      <div className="split">
        <aside
          className={`split-aside ${selected ? 'max-lg:hidden' : ''}`}
          aria-label="Changes made by aidit"
        >
          <div className="space-y-2 border-b border-border p-3">
            <Select
              label="Show"
              value={local.view}
              onChange={(view) => update({ view: view as HistoryFilters['view'] })}
            >
              {VIEWS.map((view) => (
                <option key={view.value} value={view.value}>
                  {view.label}
                </option>
              ))}
            </Select>
            <details>
              <summary className="cursor-pointer text-xs text-fg-2">
                Filters{isFiltered(filters) ? ' (on)' : ''}
              </summary>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Select label="Type" value={local.area} onChange={(area) => update({ area })}>
                  <Options labels={AREA_LABELS} />
                </Select>
                <Select
                  label="Action"
                  value={local.action}
                  onChange={(action) => update({ action })}
                >
                  <Options labels={ACTION_LABELS} />
                </Select>
                <Select
                  label="Result"
                  value={local.status}
                  onChange={(status) => update({ status })}
                >
                  <option value="">Any</option>
                  {STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {STATUS_LABELS[status]}
                    </option>
                  ))}
                </Select>
                <Select label="Tool" value={local.agent} onChange={(agent) => update({ agent })}>
                  <option value="">Any</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.label}
                    </option>
                  ))}
                </Select>
                {(['from', 'to'] as const).map((key) => (
                  <label key={key} className="block min-w-0 text-xs text-fg-3">
                    {key === 'from' ? 'From' : 'To'}
                    <input
                      type="date"
                      value={local[key]}
                      onChange={(event) => update({ [key]: event.target.value })}
                      className="input input-sm mt-1 w-full"
                    />
                  </label>
                ))}
              </div>
            </details>
            <label className="flex items-center gap-2 text-xs text-fg-2">
              <input
                type="checkbox"
                checked={local.deleted}
                onChange={(event) => update({ deleted: event.target.checked })}
              />
              Only changes that deleted a file
            </label>
            {path ? (
              <p className="flex items-start gap-2 text-xs text-fg-2">
                <span className="min-w-0 flex-1 break-all font-mono">{displayPath(path)}</span>
                <button
                  type="button"
                  onClick={() => setParam('path', null)}
                  className="btn-icon"
                  aria-label="Show all files"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </p>
            ) : null}
          </div>

          {waiting.length > 0 ? (
            <section aria-label="Unfinished changes" className="border-b border-border-strong">
              <p className="flex items-center gap-2 px-3 pt-3 text-xs font-medium text-fg">
                <AlertTriangle className="h-3.5 w-3.5" />
                {waiting.length === 1 ? 'One change' : `${waiting.length} changes`} stopped halfway
              </p>
              <EntryList entries={waiting} selected={selected} onSelect={select} />
            </section>
          ) : null}

          {error ? (
            <div role="alert" className="space-y-2 p-4 text-sm text-fg">
              <p>{error}</p>
              <button type="button" onClick={() => void load()} className="btn-secondary btn-sm">
                Retry
              </button>
            </div>
          ) : null}
          {entries === null && !error ? (
            <div role="status" aria-label="Loading" className="flex justify-center py-12">
              <Loader className="h-5 w-5 animate-spin text-fg-2" />
            </div>
          ) : null}
          {entries?.length === 0 && !error ? (
            isFiltered(filters) ? (
              <EmptyState
                icon={HistoryIcon}
                title="No matching changes"
                action={
                  <button type="button" onClick={reset} className="btn-secondary btn-sm">
                    Clear filters
                  </button>
                }
              />
            ) : (
              <EmptyState icon={HistoryIcon} title="No changes yet">
                Changes you make in aidit from now on appear here. Edits made in other programs do
                not. Older config backups stay in Settings.
              </EmptyState>
            )
          ) : null}
          {entries && entries.length > 0 ? (
            <EntryList entries={entries} selected={selected} onSelect={select} />
          ) : null}
          {cursor !== null ? (
            <div className="p-3">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="btn-secondary btn-sm w-full"
              >
                {loadingMore ? 'Loading' : 'Show older changes'}
              </button>
            </div>
          ) : null}
        </aside>
        <section className={`split-main ${selected ? '' : 'max-lg:hidden'}`}>
          {selected ? (
            <HistoryDetailView
              key={selected}
              id={selected}
              revision={lastScanned}
              onSelect={select}
              onChanged={() => void load()}
            />
          ) : (
            <EmptyState icon={HistoryIcon} title="Select a change">
              See which files it touched, compare versions and take it back.
            </EmptyState>
          )}
        </section>
      </div>
    </Page>
  );
}

function Select({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="block min-w-0 text-xs text-fg-3">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="select input-sm mt-1 w-full"
      >
        {children}
      </select>
    </label>
  );
}

function Options({ labels }: { labels: Record<string, string> }) {
  return (
    <>
      <option value="">Any</option>
      {Object.entries(labels).map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </>
  );
}

function EntryList({
  entries,
  selected,
  onSelect,
}: {
  entries: HistoryEntry[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <ul>
      {entries.map((entry) => (
        <li key={entry.id}>
          <button
            type="button"
            onClick={() => onSelect(entry.id)}
            aria-current={entry.id === selected || undefined}
            className={`w-full border-b border-border px-3 py-2.5 text-left hover:bg-hover ${
              entry.id === selected ? 'bg-surface-2' : ''
            }`}
          >
            <span className="flex items-start justify-between gap-2">
              <span className="min-w-0 break-words text-sm font-medium text-fg">
                {entryTitle(entry)}
              </span>
              <time
                dateTime={entry.createdAt}
                title={new Date(entry.createdAt).toLocaleString()}
                className="flex-shrink-0 text-xs text-fg-3"
              >
                {relativeTime(entry.createdAt)}
              </time>
            </span>
            <span className="mt-0.5 block text-xs text-fg-2">{entrySummary(entry)}</span>
            <span className="mt-1 flex flex-wrap gap-1">
              {entry.scope !== 'project' ? (
                <span className="badge">
                  <Globe className="h-3 w-3" />
                  {entry.scope === 'mixed' ? 'global and project' : 'global'}
                </span>
              ) : null}
              {entry.scope !== 'global' && !entry.currentWorkspace ? (
                <span className="badge max-w-full truncate" title={entry.workspaceDir}>
                  {displayPath(entry.workspaceDir)}
                </span>
              ) : null}
              {entry.status !== 'completed' ? (
                <span className="badge">{STATUS_LABELS[entry.status]}</span>
              ) : null}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
