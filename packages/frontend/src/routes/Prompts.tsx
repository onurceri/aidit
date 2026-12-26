import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  FileX,
  Loader,
  MessageSquareText,
  PenLine,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { PromptDetails } from '../../../shared/prompts.js';
import { ConfirmModal } from '../components/ConfirmModal';
import { EmptyState, Page, SplitView } from '../components/Layout';
import { NewPromptDialog } from '../components/prompts/NewPromptDialog';
import { PromptDetail } from '../components/prompts/PromptDetail';
import {
  PromptList,
  isCommand,
  type PromptItem,
  type PromptView,
} from '../components/prompts/PromptList';
import { CopyTextDialog } from '../components/text/CopyTextDialog';
import { TextFileEditor, type TextEditSession } from '../components/text/TextFileEditor';
import { useToast } from '../context/ToastContext';
import { useScan } from '../hooks/useScan';
import { useScannedList } from '../hooks/useScannedList';
import { displayPath } from '../lib/paths';
import {
  filterCommands,
  filterLibrary,
  nameFromId,
  newPromptText,
  promptCopyOptions,
  type ScopeFilter,
} from '../lib/prompts';
import { describeSkillError } from '../lib/skills';
import { revertChange } from '../lib/historyApi';
import { promptsApi, type TextSnapshot } from '../lib/textApi';

const TITLE = 'Prompts';
const itemLabel = (item: PromptItem) => (isCommand(item) ? item.invocation : item.title);

export function Prompts() {
  const { data, error, loading, reload } = useScannedList(promptsApi.list);
  const { scanResult } = useScan();
  const { addToast } = useToast();
  const [view, setView] = useState<PromptView>('library');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<ScopeFilter>('');
  /** Per view, the entry as last seen, so a deleted file can still be named. */
  const [selection, setSelection] = useState<Partial<Record<PromptView, PromptItem>>>({});
  const [creating, setCreating] = useState(false);
  const [editor, setEditor] = useState<TextEditSession | null>(null);
  const [deleting, setDeleting] = useState<TextSnapshot | null>(null);
  const [copySource, setCopySource] = useState<{
    item: PromptItem;
    snapshot: TextSnapshot;
    details: PromptDetails;
  } | null>(null);

  const all: PromptItem[] = useMemo(
    () => [...(data?.library ?? []), ...(data?.commands ?? [])],
    [data],
  );
  const items: PromptItem[] = useMemo(
    () =>
      view === 'library'
        ? filterLibrary(data?.library ?? [], query, scope)
        : filterCommands(data?.commands ?? [], query, scope),
    [data, view, query, scope],
  );
  const selected = selection[view];
  const current = selected && all.find((item) => item.id === selected.id);
  const select = (item: PromptItem | undefined) => {
    const target = item && isCommand(item) ? 'commands' : 'library';
    setSelection((known) => ({ ...known, [item ? target : view]: item }));
    if (item) setView(target);
  };

  useEffect(() => {
    if (!selected && items[0]) setSelection((known) => ({ ...known, [view]: items[0] }));
  }, [selected, items, view]);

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
            title="Couldn't load prompts"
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

  /** Selects a file that was just written, once it is in the list. */
  const showSaved = async (id: string) => {
    const next = await promptsApi.list().catch(() => null);
    await reload();
    const item = next && [...next.library, ...next.commands].find((entry) => entry.id === id);
    if (item) select(item);
  };

  const remove = async () => {
    if (!deleting) return;
    const target = deleting;
    setDeleting(null);
    try {
      const { operationId } = await promptsApi.remove(target);
      select(undefined);
      await reload();
      addToast('success', `Deleted ${displayPath(target.path)}`, {
        label: 'Undo',
        onClick: () => {
          revertChange(operationId)
            .then(() => showSaved(target.id))
            .then(
              () => addToast('success', 'Prompt restored'),
              (err: unknown) => addToast('error', describeSkillError(err, 'Undo failed')),
            );
        },
      });
    } catch (err) {
      addToast('error', describeSkillError(err, 'Failed to delete'));
      void reload();
    }
  };

  const servers = [
    ...new Set(
      (scanResult?.agents ?? [])
        .filter((agent) => agent.id === 'claude-code' || agent.id === 'gemini-cli')
        .flatMap((agent) => agent.configs.flatMap((c) => c.mcpServers.map((s) => s.name))),
    ),
  ];
  const notices = [
    ...(error ? [`Couldn't refresh the list: ${error}`] : []),
    ...(view === 'library'
      ? data.libraryFolders.flatMap((folder) =>
          folder.problem ? [`${displayPath(folder.path)}: ${folder.problem}`] : [],
        )
      : []),
    ...(view === 'commands' && data.truncated ? ['There are more command files than shown.'] : []),
  ];

  return (
    <Page
      title={TITLE}
      description={
        view === 'library'
          ? 'Texts you reuse. Copy them, or install one as a command.'
          : 'What you can type after / in Claude Code and Gemini CLI.'
      }
      bare
      actions={
        <button type="button" onClick={() => setCreating(true)} className="btn-primary btn-sm">
          <Plus className="h-3.5 w-3.5" />
          New prompt
        </button>
      }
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
          <>
            <PromptList
              view={view}
              items={items}
              counts={{ library: data.library.length, commands: data.commands.length }}
              query={query}
              scope={scope}
              activeId={current?.id ?? null}
              onView={setView}
              onQuery={setQuery}
              onScope={setScope}
              onSelect={select}
            />
            {view === 'commands' ? (
              <div className="space-y-1.5 border-t border-border p-3 text-xs text-fg-3">
                <p>
                  Only files in the commands and skills folders are listed. Built-in commands and
                  commands from plugins exist while the tool runs, so aidit can&apos;t see them.
                </p>
                {servers.length > 0 ? (
                  <p>
                    MCP servers can add commands too ({servers.slice(0, 5).join(', ')}
                    {servers.length > 5 ? '…' : ''}). aidit does not start servers to find out.
                  </p>
                ) : null}
                {data.hiddenCommands.length > 0 ? (
                  <p title={data.hiddenCommands.map(displayPath).join('\n')}>
                    Not listed, because users can&apos;t start them: {data.hiddenCommands.length}
                  </p>
                ) : null}
              </div>
            ) : null}
          </>
        }
      >
        {current ? (
          <PromptDetail
            key={current.id}
            item={current}
            actions={(snapshot) => (
              <>
                {snapshot.details ? (
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() =>
                      snapshot.details &&
                      setCopySource({ item: current, snapshot, details: snapshot.details })
                    }
                  >
                    {isCommand(current) ? 'Copy to…' : 'Install as command…'}
                  </button>
                ) : null}
                {snapshot.readOnlyReason ? (
                  <span className="text-xs text-fg-2">{snapshot.readOnlyReason}</span>
                ) : (
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() =>
                      setEditor({
                        ...snapshot,
                        label: itemLabel(current),
                        global: snapshot.requiresGlobalConfirm,
                      })
                    }
                  >
                    <PenLine className="h-3.5 w-3.5" />
                    Edit
                  </button>
                )}
                {isCommand(current) ? null : (
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label="Delete prompt"
                    onClick={() => setDeleting(snapshot)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </>
            )}
          />
        ) : selected ? (
          <EmptyState icon={FileX} title={`${itemLabel(selected)} is gone`}>
            The file was deleted or moved outside aidit. Choose another one from the list.
          </EmptyState>
        ) : view === 'library' ? (
          <EmptyState icon={MessageSquareText} title="Keep the prompts you reuse">
            Each prompt is a Markdown file on your disk that any editor can open. Write{' '}
            <code className="code">{'{{branch}}'}</code> for a part you fill in each time.
          </EmptyState>
        ) : (
          <EmptyState icon={MessageSquareText} title="No commands yet">
            aidit looks in {data.commandFolders.map((f) => displayPath(f.path)).join(', ')} and in
            Claude Code&apos;s skills folders.
          </EmptyState>
        )}
      </SplitView>

      {creating ? (
        <NewPromptDialog
          folders={data.libraryFolders}
          prompts={data.library}
          onClose={() => setCreating(false)}
          onContinue={({ id, path, title }) => {
            setCreating(false);
            setEditor({
              id,
              path,
              label: title,
              global: false,
              content: newPromptText(title),
              contentHash: null,
              lastModified: null,
            });
          }}
        />
      ) : null}

      {editor ? (
        <TextFileEditor
          key={editor.id}
          api={promptsApi}
          session={editor}
          noun={editor.id.startsWith('library:') ? 'prompt' : 'command'}
          language={editor.id.endsWith('.toml') ? 'ini' : 'markdown'}
          deletedOnDisk={editor.contentHash !== null && !all.some((item) => item.id === editor.id)}
          onSaved={(result) => {
            setEditor((open) => open && { ...open, ...result });
            void showSaved(result.id);
          }}
          onClose={() => setEditor(null)}
        />
      ) : null}

      {copySource ? (
        <CopyTextDialog
          title={isCommand(copySource.item) ? 'Copy this command' : 'Install or copy this prompt'}
          source={{
            id: copySource.item.id,
            api: promptsApi,
            label: isCommand(copySource.item)
              ? `${copySource.item.tool === 'claude-code' ? 'Claude Code' : 'Gemini CLI'} ${copySource.item.invocation}`
              : `the prompt library, “${copySource.item.title}”`,
            path: copySource.snapshot.realPath,
          }}
          initialName={nameFromId(copySource.item.id)}
          options={(name) => promptCopyOptions(copySource.item.id, copySource.details, name, data)}
          onClose={() => setCopySource(null)}
          onCopied={(result) => {
            setCopySource(null);
            void showSaved(result.id);
          }}
        />
      ) : null}

      <ConfirmModal
        open={deleting !== null}
        title="Delete this prompt?"
        description={`${displayPath(deleting?.path ?? '')} will be deleted. aidit keeps a backup, and you can undo it right after.`}
        confirmLabel="Delete"
        onConfirm={() => void remove()}
        onCancel={() => setDeleting(null)}
      />
    </Page>
  );
}
