import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, FilePlus, FileText, FileX, Loader, PenLine, RefreshCw } from 'lucide-react';
import type { InstructionFile } from '../../../shared/instructions.js';
import { InstructionDetail } from '../components/instructions/InstructionDetail';
import { InstructionList } from '../components/instructions/InstructionList';
import { CopyTextButton } from '../components/text/CopyTextButton';
import { CopyTextDialog } from '../components/text/CopyTextDialog';
import { TextFileEditor, type TextEditSession } from '../components/text/TextFileEditor';
import { EmptyState, Page, SplitView } from '../components/Layout';
import { useScannedList } from '../hooks/useScannedList';
import {
  NO_FILTER,
  filterInstructions,
  instructionCopyOptions,
  limitText,
  locationLabel,
} from '../lib/instructions';
import { displayPath } from '../lib/paths';
import { instructionsApi, type TextSnapshot } from '../lib/textApi';

const TITLE = 'Instructions';

export function Instructions() {
  const { data, error, loading, reload } = useScannedList(instructionsApi.list);
  const [filter, setFilter] = useState(NO_FILTER);
  /** The record as last seen, so a deleted file can still be named. */
  const [selected, setSelected] = useState<InstructionFile | null>(null);
  const [editor, setEditor] = useState<TextEditSession | null>(null);
  const [copySource, setCopySource] = useState<{
    file: InstructionFile;
    snapshot: TextSnapshot;
  } | null>(null);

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

  const selectById = (id: string) => {
    const file = files.find((item) => item.locations.some((location) => location.id === id));
    if (file) setSelected(file);
  };

  const newFile =
    data.available.length > 0 ? (
      <label className="flex items-center gap-1.5 text-xs text-fg-2">
        <FilePlus className="h-3.5 w-3.5" />
        <span className="sr-only">New file</span>
        <select
          className="select h-8 text-xs"
          value=""
          onChange={(e) => {
            const location = data.available.find((item) => item.id === e.target.value);
            if (!location) return;
            setEditor({
              id: location.id,
              label: displayPath(location.absolutePath),
              path: location.absolutePath,
              global: location.scope === 'global',
              content: '',
              contentHash: null,
              lastModified: null,
            });
          }}
        >
          <option value="" hidden>
            New file…
          </option>
          {data.available.map((location) => (
            <option key={location.id} value={location.id}>
              {displayPath(location.absolutePath)}
            </option>
          ))}
        </select>
      </label>
    ) : null;

  const renderActions = (file: InstructionFile, snapshot: TextSnapshot) => (
    <>
      <CopyTextButton text={snapshot.content} />
      <button
        type="button"
        className="btn-secondary btn-sm"
        onClick={() => setCopySource({ file, snapshot })}
      >
        Compare &amp; copy…
      </button>
      {snapshot.readOnlyReason ? (
        <span className="text-xs text-fg-2">{snapshot.readOnlyReason}</span>
      ) : (
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={() =>
            setEditor({
              ...snapshot,
              label: locationLabel(file.locations[0]),
              global: snapshot.requiresGlobalConfirm,
            })
          }
        >
          <PenLine className="h-3.5 w-3.5" />
          Edit
        </button>
      )}
    </>
  );

  return (
    <Page
      title={TITLE}
      description={`Project: ${displayPath(data.workspaceDir)}`}
      bare
      actions={newFile}
    >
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
          <InstructionDetail
            key={current.id}
            file={current}
            actions={(snapshot) => renderActions(current, snapshot)}
          />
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

      {editor ? (
        <TextFileEditor
          key={editor.id}
          api={instructionsApi}
          session={editor}
          noun="file"
          deletedOnDisk={
            editor.contentHash !== null &&
            !files.some((file) => file.locations.some((location) => location.id === editor.id))
          }
          onSaved={(result) => {
            // From here on the file exists, so its removal is worth a notice.
            setEditor((open) => open && { ...open, ...result });
            void reload();
          }}
          onClose={() => {
            selectById(editor.id);
            setEditor(null);
          }}
        />
      ) : null}

      {copySource ? (
        <CopyTextDialog
          title="Compare and copy"
          source={{
            id: copySource.file.id,
            api: instructionsApi,
            label: `${locationLabel(copySource.file.locations[0])}, read by ${copySource.file.locations[0].readers.map((reader) => reader.label).join(', ')}`,
            path: copySource.snapshot.realPath,
          }}
          options={() =>
            instructionCopyOptions(
              copySource.file,
              copySource.snapshot.content,
              files,
              data.available,
            )
          }
          onClose={() => setCopySource(null)}
          onCopied={() => {
            setCopySource(null);
            void reload();
          }}
        />
      ) : null}
    </Page>
  );
}
