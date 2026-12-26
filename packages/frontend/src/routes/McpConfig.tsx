import { useState, useMemo, useEffect, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { Plug, AlertTriangle, ChevronRight, FolderGit2, Loader, SearchX } from 'lucide-react';
import { useScan } from '../hooks/useScan';
import { useWatcher } from '../hooks/useWatcher';
import { useEditSession } from '../hooks/useEditSession';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { JsonEditor } from '../components/JsonEditor';
import { ConfirmModal } from '../components/ConfirmModal';
import { ConfigHistory } from '../components/ConfigHistory';
import { McpServerForm, formToServerInput, type FormData } from '../components/McpServerForm';
import { ServerList } from '../components/mcp/ServerList';
import { TargetHeader } from '../components/mcp/TargetHeader';
import { TargetList } from '../components/mcp/TargetList';
import { Page, SplitView, EmptyState } from '../components/Layout';
import { useToast } from '../context/ToastContext';
import type { ConfigResult, McpServer } from '../api/client';
import { getAgentIcon } from '../lib/icons';
import {
  getDefaultTargetId,
  getPickerTargets,
  getPrimaryConfig,
  PROJECT_TARGET,
} from '../lib/mcpTargets';
import { displayPath } from '../lib/paths';

const EDITOR_LANGUAGE = { json: 'json', jsonc: 'jsonc', yaml: 'yaml', toml: 'ini' } as const;

export function McpConfig() {
  const { agentId } = useParams<{ agentId: string }>();
  const { scanResult, loading, error, refresh } = useScan();
  const { addToast } = useToast();
  const { status: wsStatus } = useWatcher();

  const [selectedConfigPath, setSelectedConfigPath] = useState<string | null>(null);
  const [togglingServer, setTogglingServer] = useState<string | null>(null);
  // Holds the file as it was when the dialog opened.
  const [deleteTarget, setDeleteTarget] = useState<{ name: string; base: ConfigResult } | null>(
    null,
  );
  const [showHistory, setShowHistory] = useState(false);
  const editor = useEditSession(scanResult, refresh);

  const pickerTargets = useMemo(
    () => (scanResult ? getPickerTargets(scanResult) : []),
    [scanResult],
  );

  // Without a route the first choice sticks, so a rescan can't switch targets.
  const defaultRef = useRef<string | undefined>(undefined);
  if (scanResult && !pickerTargets.some((t) => t.id === defaultRef.current)) {
    defaultRef.current = getDefaultTargetId(scanResult);
  }
  const targetId = agentId ?? editor.session?.agentId ?? defaultRef.current;
  const session = editor.session?.agentId === targetId ? editor.session : null;
  const dirty = session ? editor.dirty : false;
  const guard = useUnsavedGuard(dirty, editor.close);

  const isProject = targetId === PROJECT_TARGET;
  const selectedAgent = isProject ? undefined : scanResult?.agents.find((a) => a.id === targetId);
  const configs = isProject ? (scanResult?.projectConfigs ?? []) : (selectedAgent?.configs ?? []);
  // Edits always target one file; an open editor pins it even if it disappears.
  const config = session
    ? (editor.live ?? session.config)
    : (configs.find((c) => c.absolutePath === selectedConfigPath) ?? getPrimaryConfig(configs));

  const { close, session: openSession, clearConflict } = editor;
  useEffect(() => {
    setSelectedConfigPath(null);
  }, [targetId]);
  useEffect(() => {
    setShowHistory(false);
    setDeleteTarget(null);
    clearConflict();
  }, [targetId, config?.pathEntryId, config?.absolutePath, clearConflict]);
  useEffect(() => {
    if (openSession && openSession.agentId !== targetId) close();
  }, [openSession, targetId, close]);

  const pageDescription = 'Configure, inspect and sync Model Context Protocol servers';

  if (!scanResult) {
    return (
      <Page title="MCP servers" description={pageDescription} bare={loading}>
        {loading ? (
          <div className="flex-1 flex items-center justify-center">
            <Loader className="w-5 h-5 text-fg-2 animate-spin" />
          </div>
        ) : (
          <div className="card">
            <EmptyState icon={AlertTriangle} title="Couldn't load agents">
              {error ?? 'No scan result available.'}
            </EmptyState>
          </div>
        )}
      </Page>
    );
  }

  const label = selectedAgent?.label ?? (isProject ? 'Project config' : 'No target');

  const startAdd = () => {
    if (!config || !targetId) return;
    if (!config.canAddServers) {
      addToast('error', 'aidit cannot add servers to this file. Use the raw editor instead.');
      return;
    }
    guard.requestDiscard('Opening the add-server form will discard your unsaved changes.', () =>
      editor.open('add', targetId, config),
    );
  };

  const toggleRaw = () => {
    if (!config || !targetId) return;
    if (session?.kind === 'json') {
      guard.requestDiscard('Closing the raw editor will discard your unsaved edits.', editor.close);
    } else {
      guard.requestDiscard('Opening the raw editor will discard your unsaved changes.', () =>
        editor.open('json', targetId, config),
      );
    }
  };

  const backToList = () =>
    guard.requestDiscard('Leaving this editor will discard your unsaved changes.', editor.close);

  const selectConfig = (absolutePath: string) =>
    guard.requestDiscard('Switching config files will discard your unsaved edits.', () => {
      editor.close();
      setSelectedConfigPath(absolutePath);
    });

  const toggleServer = async (server: McpServer) => {
    if (!config) return;
    setTogglingServer(server.name);
    try {
      await editor.applyChange(
        { op: 'toggle', name: server.name, enabled: !server.enabled },
        config,
      );
      await refresh();
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to toggle server');
    } finally {
      setTogglingServer(null);
    }
  };

  const deleteServer = async ({ name, base }: { name: string; base: ConfigResult }) => {
    setDeleteTarget(null);
    try {
      await editor.applyChange({ op: 'delete', name }, base);
      await refresh();
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to delete server');
      await refresh();
    }
  };

  const saveForm = (data: FormData) => void editor.saveServer(formToServerInput(data, targetId));

  const renderForm = () => {
    if (!session || session.kind === 'json') return null;
    const { server } = session;
    return (
      <div className="max-w-2xl">
        <button onClick={backToList} className="btn-ghost btn-sm -ml-2 mb-3">
          <ChevronRight className="w-3.5 h-3.5 rotate-180" />
          All servers
        </button>
        <McpServerForm
          key={`${session.config.pathEntryId}:${server?.name ?? ''}`}
          server={server}
          agentId={targetId}
          canToggle={server ? server.control.canToggle : session.config.canToggleServers}
          saving={editor.saving}
          apiErrors={editor.apiErrors}
          onSave={saveForm}
          onCancel={backToList}
          onDirtyChange={editor.setDirty}
        />
      </div>
    );
  };

  return (
    <Page title="MCP servers" description={pageDescription} bare>
      <SplitView aside={<TargetList targets={pickerTargets} />}>
        {!session && targetId && !isProject && !selectedAgent ? (
          <EmptyState icon={SearchX} title="Agent not found">
            This route does not match any known agent.
          </EmptyState>
        ) : !session && selectedAgent && !selectedAgent.found ? (
          <EmptyState icon={SearchX} title={`${selectedAgent.label} isn't installed`}>
            aidit found no config file at this agent&apos;s known paths. Add a custom path in
            Settings → Paths if it lives somewhere else.
          </EmptyState>
        ) : !config ? (
          <EmptyState icon={Plug} title="No config file">
            {label} has skills but no MCP config file on disk.
          </EmptyState>
        ) : (
          <div className="flex flex-col min-h-full">
            <TargetHeader
              icon={isProject ? FolderGit2 : selectedAgent ? getAgentIcon(selectedAgent.id) : Plug}
              label={label}
              config={config}
              configs={configs}
              workingDirectory={scanResult.workingDirectory}
              dirty={dirty}
              rawOpen={session?.kind === 'json'}
              onAdd={startAdd}
              onToggleRaw={toggleRaw}
              onShowHistory={() => setShowHistory(true)}
              onSelectConfig={selectConfig}
            />

            <div className="flex-1 px-6 py-5 space-y-4">
              {config.parseError ? (
                <div className="card p-3 flex items-start gap-2 border-border-strong">
                  <span className="status-dot status-err mt-1.5" />
                  <p className="text-sm text-fg">
                    This file doesn&apos;t parse: {config.parseError}
                  </p>
                </div>
              ) : null}

              {editor.warning ? (
                <div
                  role="alert"
                  className="card p-3 flex items-center justify-between gap-3 border-border-strong"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-fg flex-shrink-0" />
                    <p className="text-sm text-fg">{editor.warning}</p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button onClick={() => void editor.reload()} className="btn-primary btn-sm">
                      Reload
                    </button>
                    <button onClick={editor.dismissWarning} className="btn-ghost btn-sm">
                      Keep editing
                    </button>
                  </div>
                </div>
              ) : null}

              {wsStatus === 'disconnected' && session ? (
                <div className="card p-3 flex items-center gap-2 border-border-strong">
                  <AlertTriangle className="w-4 h-4 text-fg flex-shrink-0" />
                  <p className="text-sm text-fg">
                    Live connection lost. Changes on disk won&apos;t show up until it reconnects.
                  </p>
                </div>
              ) : null}

              {session?.kind === 'json' ? (
                <div className="card p-4">
                  <JsonEditor
                    key={`${session.config.pathEntryId}:${session.config.absolutePath}:${session.revision}`}
                    content={session.config.raw}
                    language={EDITOR_LANGUAGE[session.config.format]}
                    onSave={editor.saveRaw}
                    onDirtyChange={editor.setDirty}
                  />
                </div>
              ) : session ? (
                renderForm()
              ) : (
                <ServerList
                  key={`${config.pathEntryId}:${config.absolutePath}`}
                  config={config}
                  togglingServer={togglingServer}
                  onAdd={startAdd}
                  onEdit={(server) => targetId && editor.open('form', targetId, config, server)}
                  onToggle={(server) => void toggleServer(server)}
                  onDelete={(server) => setDeleteTarget({ name: server.name, base: config })}
                />
              )}
            </div>
          </div>
        )}
      </SplitView>

      {deleteTarget ? (
        <ConfirmModal
          open
          title={`Delete ${deleteTarget.name}?`}
          description={`This removes "${deleteTarget.name}" from ${displayPath(deleteTarget.base.absolutePath)}. A backup is kept.`}
          confirmLabel="Delete"
          onConfirm={() => void deleteServer(deleteTarget)}
          onCancel={() => setDeleteTarget(null)}
        />
      ) : null}

      {showHistory && config ? (
        <ConfigHistory
          pathEntryId={config.pathEntryId}
          configLabel={label}
          configPath={config.absolutePath.split('#projects[')[0]}
          language={EDITOR_LANGUAGE[config.format]}
          lastModified={config.lastModified}
          onClose={() => setShowHistory(false)}
          onRestoreComplete={() => {
            editor.clearConflict();
            void refresh();
          }}
        />
      ) : null}

      {guard.prompt ? (
        <ConfirmModal
          open
          title={guard.prompt.title}
          description={guard.prompt.description}
          confirmLabel="Discard changes"
          onConfirm={guard.confirm}
          onCancel={guard.cancel}
        />
      ) : null}
    </Page>
  );
}
