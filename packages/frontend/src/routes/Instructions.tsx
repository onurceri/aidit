import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, FileText, FileX, Loader, RefreshCw } from 'lucide-react';
import type { InstructionFile } from '../../../shared/instructions.js';
import { InstructionDetail } from '../components/instructions/InstructionDetail';
import { InstructionList } from '../components/instructions/InstructionList';
import { EmptyState, Page, SplitView } from '../components/Layout';
import { useScannedList } from '../hooks/useScannedList';
import { NO_FILTER, filterInstructions, limitText, locationLabel } from '../lib/instructions';
import { displayPath } from '../lib/paths';
import { instructionsApi } from '../lib/textApi';

const TITLE = 'Instructions';

export function Instructions() {
  const { data, error, loading, reload } = useScannedList(instructionsApi.list);
  const [filter, setFilter] = useState(NO_FILTER);
  /** The record as last seen, so a deleted file can still be named. */
  const [selected, setSelected] = useState<InstructionFile | null>(null);

  const files = useMemo(() => data?.files ?? [], [data]);
  const filtered = useMemo(() => filterInstructions(files, filter), [files, filter]);
  // A file keeps its selection when another of its names comes first after a change.
  const current = selected
    ? (files.find((file) => file.id === selected.id) ??
      files.find((file) => file.realPath !== null && file.realPath === selected.realPath))
    : undefined;

  useEffect(() => {
    if (current) setSelected(current);
    else if (!selected && filtered[0]) setSelected(filtered[0]);
  }, [current, selected, filtered]);

  if (!data) {
    return (
      <Page title={TITLE}>
        {loading ? (
          <div role="status" aria-label="Loading" className="flex justify-center py-20">
            <Loader className="h-5 w-5 animate-spin text-fg-2" />
          </div>
        ) : (
          <EmptyState
            icon={AlertTriangle}
            title="Couldn't load instruction files"
            action={
              <button onClick={() => void reload()} className="btn-secondary btn-sm">
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </button>
            }
          >
            {error}
          </EmptyState>
        )}
      </Page>
    );
  }

  const notices = [
    ...(error ? [`Couldn't refresh the list: ${error}`] : []),
    ...data.limits.map(limitText),
    ...(data.unreadableFolders.length > 0
      ? [
          `These folders could not be opened: ${data.unreadableFolders.map((folder) => folder || 'project root').join(', ')}.`,
        ]
      : []),
  ];

  return (
    <Page title={TITLE} description={`Project: ${displayPath(data.workspaceDir)}`} bare>
      {notices.length > 0 ? (
        <div role="status" className="space-y-1 border-b border-border bg-surface-2 px-6 py-2">
          {notices.map((notice) => (
            <p key={notice} className="flex items-start gap-2 text-xs text-fg">
              <AlertTriangle className="mt-0.5 h-3 w-3 flex-shrink-0" />
              {notice}
            </p>
          ))}
        </div>
      ) : null}
      <SplitView
        aside={
          <InstructionList
            files={files}
            filtered={filtered}
            filter={filter}
            activeId={current?.id ?? null}
            onFilter={setFilter}
            onSelect={setSelected}
          />
        }
      >
        {current ? (
          <InstructionDetail key={current.id} file={current} />
        ) : selected ? (
          <EmptyState icon={FileX} title={`${locationLabel(selected.locations[0])} is gone`}>
            The file was deleted or moved outside aidit. Choose another one from the list.
          </EmptyState>
        ) : (
          <EmptyState icon={FileText} title="No instruction files yet">
            aidit looks for <code className="code">AGENTS.md</code> and{' '}
            <code className="code">CLAUDE.md</code> in this project, and for the global files of
            Claude Code and Codex.
          </EmptyState>
        )}
      </SplitView>
    </Page>
  );
}
