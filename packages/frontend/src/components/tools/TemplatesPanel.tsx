import { useMemo, useState } from 'react';
import { Copy, Layers, Loader, Plus, X } from 'lucide-react';
import type { ServerInput } from '../../api/client';
import { useScan } from '../../hooks/useScan';
import { useToast } from '../../context/ToastContext';
import type { TargetConfig } from '../../lib/targetConfigs';
import { getPortableServers } from '../../lib/targetConfigs';
import { MCP_TEMPLATES, getTemplate } from '../../lib/templates';
import type { McpTemplate } from '../../lib/templates';
import {
  applyBulkPlan,
  pendingCount,
  planBulkApply,
  type BulkApplyResult,
  type ConflictMode,
  type ConfirmedPlan,
} from '../../lib/bulkApply';
import { displayPath } from '../../lib/paths';
import { ConfigFilePicker } from './ConfigFilePicker';
import { SourceServerPicker } from './SourceServerPicker';
import { ApplyResultList, BulkPlanPreview, ConflictModeControl } from './BulkPlanPreview';
import { ExposureNotice } from '../ExposureNotice';
import { ConfirmApplyModal } from './ConfirmApplyModal';

interface TemplatesPanelProps {
  configs: TargetConfig[];
}

interface Row {
  key: string;
  value: string;
}

interface DraftState {
  name: string;
  transport: 'stdio' | 'sse' | 'http';
  command: string;
  argsText: string;
  url: string;
  envRows: Row[];
  headerRows: Row[];
  enabled: boolean;
}

type Mode = 'template' | 'copy';

function inputToDraft(input: ServerInput): DraftState {
  return {
    name: input.name,
    transport: input.transport,
    command: input.command ?? '',
    argsText: (input.args ?? []).join('\n'),
    url: input.url ?? '',
    envRows: Object.entries(input.env ?? {}).map(([key, value]) => ({ key, value })),
    headerRows: Object.entries(input.headers ?? {}).map(([key, value]) => ({ key, value })),
    enabled: input.enabled,
  };
}

function draftToInput(draft: DraftState): { input: ServerInput | null; errors: string[] } {
  const errors: string[] = [];
  const name = draft.name.trim();
  if (!name) errors.push('Server name is required.');

  const rowsToRecord = (rows: Row[]): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const row of rows) {
      const key = row.key.trim();
      if (key) out[key] = row.value;
    }
    return out;
  };

  const env = rowsToRecord(draft.envRows);
  if (draft.transport === 'stdio') {
    const command = draft.command.trim();
    if (!command) errors.push('Command is required for stdio servers.');
    if (errors.length > 0) return { input: null, errors };
    const args = draft.argsText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    return {
      input: {
        name,
        transport: 'stdio',
        command,
        args,
        env,
        enabled: draft.enabled,
      },
      errors,
    };
  }

  const url = draft.url.trim();
  if (!url) {
    errors.push(`URL is required for ${draft.transport} servers.`);
  } else if (!/^https?:\/\//i.test(url)) {
    errors.push('URL must start with http:// or https://.');
  }
  if (errors.length > 0) return { input: null, errors };
  return {
    input: {
      name,
      transport: draft.transport,
      url,
      headers: rowsToRecord(draft.headerRows),
      env,
      enabled: draft.enabled,
    },
    errors,
  };
}

function RowEditor({
  label,
  rows,
  emptyKey,
  emptyValue,
  onChange,
}: {
  label: string;
  rows: Row[];
  emptyKey: string;
  emptyValue: string;
  onChange: (rows: Row[]) => void;
}) {
  return (
    <div>
      <label className="label">{label}</label>
      <div className="space-y-2">
        {rows.map((row, index) => (
          <div key={index} className="flex items-center gap-2">
            <input
              type="text"
              className="input w-40 font-mono"
              value={row.key}
              placeholder={emptyKey}
              onChange={(e) =>
                onChange(rows.map((r, i) => (i === index ? { ...r, key: e.target.value } : r)))
              }
            />
            <span className="text-sm text-fg-2">=</span>
            <input
              type="text"
              className="input flex-1 font-mono"
              value={row.value}
              placeholder={emptyValue}
              onChange={(e) =>
                onChange(rows.map((r, i) => (i === index ? { ...r, value: e.target.value } : r)))
              }
            />
            <button
              type="button"
              className="btn-icon"
              aria-label={`Remove ${label} row`}
              onClick={() => onChange(rows.filter((_, i) => i !== index))}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={() => onChange([...rows, { key: '', value: '' }])}
        className="mt-2 flex items-center gap-1 text-xs text-fg-2 hover:text-fg"
      >
        <Plus className="h-3 w-3" />
        Add {emptyKey.toLowerCase()}
      </button>
    </div>
  );
}

function TemplateCard({
  template,
  active,
  onSelect,
}: {
  template: McpTemplate;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`card card-hover flex flex-col justify-start p-3.5 text-left transition-colors ${
        active ? 'border-fg bg-surface-2' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-fg">{template.name}</span>
        <span className="badge-outline">{template.category}</span>
      </div>
      <p className="mt-1 text-xs text-fg-2 leading-relaxed">{template.description}</p>
      <div className="mt-2 flex flex-wrap gap-1">
        <span className="badge">{template.server.transport}</span>
        {Object.keys(template.server.env ?? {}).map((key) => (
          <span key={key} className="badge-outline">
            {key}
          </span>
        ))}
      </div>
    </button>
  );
}

export function TemplatesPanel({ configs }: TemplatesPanelProps) {
  const { refresh } = useScan();
  const { addToast } = useToast();

  const firstTemplate = MCP_TEMPLATES[0];
  const [mode, setMode] = useState<Mode>('template');
  const [templateId, setTemplateId] = useState(firstTemplate.id);
  const [draft, setDraft] = useState<DraftState>(() => inputToDraft(firstTemplate.server));
  const [selectedSources, setSelectedSources] = useState<Set<string>>(new Set());
  const [selectedTargets, setSelectedTargets] = useState<Set<string>>(new Set());
  const [conflictMode, setConflictMode] = useState<ConflictMode>('skip');
  // Snapshot taken when the dialog opens: a background rescan must not change what
  // gets written, nor the versions the stale-write check compares against.
  const [confirmed, setConfirmed] = useState<ConfirmedPlan | null>(null);
  const [applying, setApplying] = useState(false);
  const [lastResult, setLastResult] = useState<BulkApplyResult | null>(null);

  const selectedTemplate = getTemplate(templateId);
  const sources = useMemo(() => getPortableServers(configs), [configs]);

  const draftResult = useMemo(() => draftToInput(draft), [draft]);

  const serversToApply: ServerInput[] = useMemo(() => {
    if (mode === 'template') return draftResult.input ? [draftResult.input] : [];
    return sources
      .filter((source) => selectedSources.has(source.key))
      .map((source) => source.input);
  }, [mode, draftResult, sources, selectedSources]);

  const targetConfigs = useMemo(
    () => configs.filter((config) => config.canAddServers && selectedTargets.has(config.key)),
    [configs, selectedTargets],
  );

  const plan = useMemo(
    () => planBulkApply(serversToApply, targetConfigs, conflictMode),
    [serversToApply, targetConfigs, conflictMode],
  );

  const pending = pendingCount(plan);
  const conflictCount = plan.conflicts.length;

  function selectTemplate(template: McpTemplate) {
    setTemplateId(template.id);
    setDraft(inputToDraft(template.server));
    setLastResult(null);
  }

  function resetDraft() {
    if (selectedTemplate) {
      setDraft(inputToDraft(selectedTemplate.server));
      setLastResult(null);
    }
  }

  function updateDraft<K extends keyof DraftState>(key: K, value: DraftState[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setLastResult(null);
  }

  async function handleConfirmApply() {
    if (!confirmed) return;
    setApplying(true);
    try {
      const result = await applyBulkPlan(confirmed.plan);
      setLastResult(result);
      await refresh();
      if (result.failed === 0) {
        addToast(
          'success',
          `Applied ${result.succeeded} server change${result.succeeded === 1 ? '' : 's'}.`,
        );
      } else {
        addToast(
          'warning',
          `${result.succeeded} applied, ${result.failed} failed. Check the result list.`,
        );
      }
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Bulk update failed');
    } finally {
      setApplying(false);
      setConfirmed(null);
    }
  }

  const pendingOps = confirmed?.plan.operations.filter(
    (op) => op.action === 'add' || op.action === 'overwrite',
  );

  return (
    <div className="space-y-4">
      <div className="card p-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-border bg-surface-2">
            <Layers className="h-4 w-4 text-fg" strokeWidth={1.75} />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-fg">Add or copy servers to multiple files</h2>
            <p className="mt-0.5 text-xs text-fg-2 max-w-2xl">
              Start from an MCP template or copy existing servers into specific config files. Every
              change is previewed first and written through the existing safe-write API.
            </p>
          </div>
        </div>
        <div className="segmented flex-shrink-0" role="group" aria-label="Bulk action">
          <button
            type="button"
            onClick={() => {
              setMode('template');
              setLastResult(null);
            }}
            className={`segment ${mode === 'template' ? 'segment-active' : ''}`}
          >
            <Layers className="h-3.5 w-3.5" />
            From template
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('copy');
              setLastResult(null);
            }}
            className={`segment ${mode === 'copy' ? 'segment-active' : ''}`}
          >
            <Copy className="h-3.5 w-3.5" />
            Copy existing
          </button>
        </div>
      </div>

      {mode === 'template' ? (
        <>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {MCP_TEMPLATES.map((template) => (
              <TemplateCard
                key={template.id}
                template={template}
                active={templateId === template.id}
                onSelect={() => selectTemplate(template)}
              />
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
            <div className="card p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="heading-section">
                  Server draft{selectedTemplate ? ` · ${selectedTemplate.name}` : ''}
                </h3>
                {selectedTemplate ? (
                  <button type="button" onClick={resetDraft} className="btn-ghost btn-sm">
                    Reset to template
                  </button>
                ) : null}
              </div>
              {selectedTemplate?.notes?.length ? (
                <ul className="rounded-md border border-border bg-surface-2 px-3 py-2 text-xs text-fg-2 space-y-0.5">
                  {selectedTemplate.notes.map((note, index) => (
                    <li key={index}>• {note}</li>
                  ))}
                </ul>
              ) : null}

              <div>
                <label className="label">Server name</label>
                <input
                  type="text"
                  className="input font-mono"
                  value={draft.name}
                  onChange={(e) => updateDraft('name', e.target.value)}
                  placeholder="my-mcp-server"
                />
              </div>

              <div>
                <label className="label">Transport</label>
                <div className="flex gap-1 p-0.5 rounded-md border border-border bg-surface-2 w-fit">
                  {(['stdio', 'sse', 'http'] as const).map((transport) => (
                    <button
                      key={transport}
                      type="button"
                      onClick={() => updateDraft('transport', transport)}
                      className={`h-7 px-3 rounded text-xs font-medium transition-colors ${
                        draft.transport === transport
                          ? 'bg-surface text-fg'
                          : 'text-fg-2 hover:text-fg'
                      }`}
                    >
                      {transport}
                    </button>
                  ))}
                </div>
              </div>

              {draft.transport === 'stdio' ? (
                <>
                  <div>
                    <label className="label">Command</label>
                    <input
                      type="text"
                      className="input font-mono"
                      value={draft.command}
                      onChange={(e) => updateDraft('command', e.target.value)}
                      placeholder="npx"
                    />
                  </div>
                  <div>
                    <label className="label">Arguments (one per line)</label>
                    <textarea
                      className="textarea font-mono min-h-24"
                      value={draft.argsText}
                      onChange={(e) => updateDraft('argsText', e.target.value)}
                      placeholder={'-y\n@modelcontextprotocol/server-memory'}
                    />
                  </div>
                </>
              ) : (
                <div>
                  <label className="label">URL</label>
                  <input
                    type="text"
                    className="input font-mono"
                    value={draft.url}
                    onChange={(e) => updateDraft('url', e.target.value)}
                    placeholder="https://mcp.example.com/mcp"
                  />
                </div>
              )}

              <RowEditor
                label="Environment variables"
                rows={draft.envRows}
                emptyKey="KEY"
                emptyValue="value or ${PLACEHOLDER}"
                onChange={(rows) => updateDraft('envRows', rows)}
              />

              {draft.transport !== 'stdio' ? (
                <RowEditor
                  label="Headers"
                  rows={draft.headerRows}
                  emptyKey="Header"
                  emptyValue="value or Bearer ${TOKEN}"
                  onChange={(rows) => updateDraft('headerRows', rows)}
                />
              ) : null}

              {draftResult.errors.length > 0 ? (
                <div className="rounded-md border border-border-strong bg-surface-2 px-3 py-2">
                  {draftResult.errors.map((error, index) => (
                    <p key={index} className="text-xs text-fg">
                      {error}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>

            <ConfigFilePicker
              configs={configs}
              selected={selectedTargets}
              onChange={(next) => {
                setSelectedTargets(next);
                setLastResult(null);
              }}
              title="Add to these files"
            />
          </div>
        </>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <SourceServerPicker
            sources={sources}
            selected={selectedSources}
            onChange={(next) => {
              setSelectedSources(next);
              setLastResult(null);
            }}
            title="Copy these servers"
            emptyMessage="No portable servers found. Built-in or uneditable servers cannot be copied."
          />
          <ConfigFilePicker
            configs={configs}
            selected={selectedTargets}
            onChange={(next) => {
              setSelectedTargets(next);
              setLastResult(null);
            }}
            title="Copy to these files"
          />
        </div>
      )}

      <ConflictModeControl
        mode={conflictMode}
        onChange={setConflictMode}
        conflictCount={conflictCount}
        disabled={pending === 0 && conflictCount === 0}
      />

      <BulkPlanPreview plan={plan} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-fg-2">
          {mode === 'template'
            ? 'One server will be added to every checked target file.'
            : `${serversToApply.length} source server${serversToApply.length === 1 ? '' : 's'} selected for ${targetConfigs.length} target file${targetConfigs.length === 1 ? '' : 's'}.`}
        </p>
        <button
          type="button"
          onClick={() =>
            setConfirmed({
              plan,
              description:
                mode === 'template'
                  ? `Add "${draftResult.input?.name ?? draft.name}" to ${targetConfigs.length} selected file${targetConfigs.length === 1 ? '' : 's'}?`
                  : `Copy ${serversToApply.length} server${serversToApply.length === 1 ? '' : 's'} into ${targetConfigs.length} selected file${targetConfigs.length === 1 ? '' : 's'}?`,
              confirmLabel: `Apply ${pending} change${pending === 1 ? '' : 's'}`,
            })
          }
          disabled={
            pending === 0 || applying || (mode === 'template' && draftResult.errors.length > 0)
          }
          className="btn-primary"
        >
          {applying ? <Loader className="h-3.5 w-3.5 animate-spin" /> : null}
          Review & apply{pending > 0 ? ` (${pending})` : ''}
        </button>
      </div>

      <ApplyResultList result={lastResult} />

      <ConfirmApplyModal
        open={confirmed !== null}
        title="Confirm bulk server update"
        description={confirmed?.description}
        confirmLabel={confirmed?.confirmLabel}
        busy={applying}
        onConfirm={handleConfirmApply}
        onCancel={() => setConfirmed(null)}
      >
        <p className="text-xs text-fg-2">
          {confirmed?.plan.add.length ?? 0} new server{confirmed?.plan.add.length === 1 ? '' : 's'}{' '}
          will be added
          {(confirmed?.plan.overwrite.length ?? 0) > 0
            ? ` and ${confirmed?.plan.overwrite.length ?? 0} existing server${confirmed?.plan.overwrite.length === 1 ? '' : 's'} will be overwritten.`
            : '.'}
          {(confirmed?.plan.skipConflict.length ?? 0) > 0
            ? ` ${confirmed?.plan.skipConflict.length ?? 0} name conflict${confirmed?.plan.skipConflict.length === 1 ? '' : 's'} will be skipped.`
            : ''}{' '}
          A backup is created before each file write.
        </p>
        <ExposureNotice
          copies={[...(confirmed?.plan.add ?? []), ...(confirmed?.plan.overwrite ?? [])].map(
            (op) => ({ server: op.server, target: displayPath(op.target.absolutePath) }),
          )}
        />
        <div className="rounded-md border border-border divide-y divide-border max-h-56 overflow-y-auto">
          {pendingOps?.map((op, index) => (
            <div
              key={`${op.target.key}:${op.server.name}:${index}`}
              className="px-3 py-1.5 text-xs"
            >
              <span className="font-medium text-fg">{op.target.label}</span>{' '}
              <span className="text-fg-2">· {displayPath(op.target.absolutePath)}</span>
              <div className="mt-0.5 flex items-center gap-1.5">
                <span className="badge">{op.action}</span>
                <span className="font-mono text-fg-2">{op.server.name}</span>
              </div>
            </div>
          ))}
        </div>
      </ConfirmApplyModal>
    </div>
  );
}
