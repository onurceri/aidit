import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Download,
  FileJson,
  Loader,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { useScan } from '../../hooks/useScan';
import { useToast } from '../../context/ToastContext';
import type { TargetConfig } from '../../lib/targetConfigs';
import { getPortableServers } from '../../lib/targetConfigs';
import type { McpProfile, StoredProfile } from '../../lib/profile';
import {
  createProfile,
  deleteStoredProfile,
  loadStoredProfiles,
  parseProfileJson,
  profileJson,
  profileServerFromInput,
  profileToServerInput,
  redactProfile,
  uniqueEnvRefsInProfile,
  upsertStoredProfile,
} from '../../lib/profile';
import {
  applyBulkPlan,
  pendingCount,
  planBulkApply,
  type BulkApplyResult,
  type ConflictMode,
  type ConfirmedPlan,
} from '../../lib/bulkApply';
import { displayPath } from '../../lib/paths';
import { relativeTime } from '../../lib/time';
import { ConfigFilePicker } from './ConfigFilePicker';
import { SourceServerPicker } from './SourceServerPicker';
import { ApplyResultList, BulkPlanPreview, ConflictModeControl } from './BulkPlanPreview';
import { SecretReferenceNote } from '../SecretReferenceNote';
import { ExposureNotice } from '../ExposureNotice';
import { ConfirmApplyModal } from './ConfirmApplyModal';

interface ProfilesPanelProps {
  configs: TargetConfig[];
}

interface ActiveProfile {
  profile: McpProfile;
  redactedFields: string[];
  warnings: string[];
  origin: 'created' | 'imported' | 'saved';
}

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'profile'
  );
}

function downloadProfile(profile: McpProfile): void {
  const safe = redactProfile(profile).profile;
  const blob = new Blob([JSON.stringify(safe, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `aidit-${slugify(safe.name)}.profile.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function originLabel(origin: ActiveProfile['origin']): string {
  if (origin === 'created') return 'new profile';
  if (origin === 'imported') return 'imported';
  return 'saved profile';
}

export function ProfilesPanel({ configs }: ProfilesPanelProps) {
  const { refresh } = useScan();
  const { addToast } = useToast();

  const [profiles, setProfiles] = useState<StoredProfile[]>(() => loadStoredProfiles());
  const [profileName, setProfileName] = useState('');
  const [profileDescription, setProfileDescription] = useState('');
  const [selectedSources, setSelectedSources] = useState<Set<string>>(new Set());
  const [createError, setCreateError] = useState<string | null>(null);

  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [active, setActive] = useState<ActiveProfile | null>(null);
  const [selectedTargets, setSelectedTargets] = useState<Set<string>>(new Set());
  const [conflictMode, setConflictMode] = useState<ConflictMode>('skip');
  // Snapshot taken when the dialog opens: a background rescan must not change what
  // gets written, nor the versions the stale-write check compares against.
  const [confirmed, setConfirmed] = useState<ConfirmedPlan | null>(null);
  const [applying, setApplying] = useState(false);
  const [lastResult, setLastResult] = useState<BulkApplyResult | null>(null);

  const sources = useMemo(() => getPortableServers(configs), [configs]);
  const selectedSourceList = useMemo(
    () => sources.filter((source) => selectedSources.has(source.key)),
    [sources, selectedSources],
  );

  const activeServers = useMemo(
    () => (active ? active.profile.servers.map(profileToServerInput) : []),
    [active],
  );
  const targetConfigs = useMemo(
    () => configs.filter((config) => config.canAddServers && selectedTargets.has(config.key)),
    [configs, selectedTargets],
  );
  const plan = useMemo(
    () => planBulkApply(activeServers, targetConfigs, conflictMode),
    [activeServers, targetConfigs, conflictMode],
  );
  const pending = pendingCount(plan);
  const conflictCount = plan.conflicts.length;

  const isActiveSaved = active
    ? profiles.some((stored) => stored.profile.name === active.profile.name)
    : false;
  const activeJson = useMemo(() => (active ? profileJson(active.profile) : ''), [active]);

  function setActiveProfile(
    profile: McpProfile,
    redactedFields: string[],
    warnings: string[],
    origin: ActiveProfile['origin'],
  ) {
    setActive({ profile: redactProfile(profile).profile, redactedFields, warnings, origin });
    setLastResult(null);
    setConfirmed(null);
  }

  function handleCreatePreview() {
    setCreateError(null);
    try {
      const result = createProfile({
        name: profileName,
        description: profileDescription,
        servers: selectedSourceList.map((source) => profileServerFromInput(source.input)),
      });
      const warnings =
        result.redactedFields.length > 0
          ? [
              `${result.redactedFields.length} sensitive value${result.redactedFields.length === 1 ? '' : 's'} were replaced with env placeholders.`,
            ]
          : [];
      setActiveProfile(result.profile, result.redactedFields, warnings, 'created');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Could not create profile');
    }
  }

  function handleParseImportText(text: string) {
    setImportError(null);
    const result = parseProfileJson(text);
    if (!result.ok) {
      setImportError(result.error);
      setActive(null);
      return;
    }
    setActiveProfile(result.profile, result.redactedFields, result.warnings, 'imported');
    addToast(
      'success',
      `Profile "${result.profile.name}" parsed — review the redacted preview before applying.`,
    );
  }

  async function handleImportFile(file: File | null) {
    if (!file) return;
    try {
      const text = await file.text();
      setImportText(text);
      handleParseImportText(text);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Could not read file');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function handleSaveActive() {
    if (!active) return;
    const redacted = redactProfile(active.profile).profile;
    setProfiles((prev) => upsertStoredProfile(prev, redacted));
    setActive((prev) => (prev ? { ...prev, profile: redacted, origin: 'saved' } : prev));
    addToast('success', `Saved profile "${redacted.name}" (redacted).`);
  }

  function handleExportActive() {
    if (!active) return;
    downloadProfile(active.profile);
    addToast('success', `Exported redacted profile "${active.profile.name}".`);
  }

  async function handleCopyActiveJson() {
    if (!active) return;
    try {
      await navigator.clipboard.writeText(activeJson);
      addToast('success', 'Redacted profile JSON copied');
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Could not copy to clipboard');
    }
  }

  function handleUseSaved(stored: StoredProfile) {
    setActiveProfile(stored.profile, [], [], 'saved');
  }

  function handleDeleteSaved(stored: StoredProfile) {
    setProfiles((prev) => deleteStoredProfile(prev, stored.id));
    addToast('success', `Deleted profile "${stored.profile.name}"`);
  }

  async function handleConfirmApply() {
    if (!active || !confirmed) return;
    setApplying(true);
    try {
      const result = await applyBulkPlan(confirmed.plan);
      setLastResult(result);
      await refresh();
      if (result.failed === 0) {
        addToast(
          'success',
          `Applied ${result.succeeded} change${result.succeeded === 1 ? '' : 's'} from "${active.profile.name}".`,
        );
      } else {
        addToast(
          'warning',
          `${result.succeeded} applied, ${result.failed} failed. Check the result list.`,
        );
      }
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Profile apply failed');
    } finally {
      setApplying(false);
      setConfirmed(null);
    }
  }

  const pendingOps = confirmed?.plan.operations.filter(
    (op) => op.action === 'add' || op.action === 'overwrite',
  );
  const placeholders = active ? uniqueEnvRefsInProfile(active.profile) : [];

  return (
    <div className="space-y-4">
      <div className="card p-5 flex items-start gap-3">
        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-border bg-surface-2">
          <FileJson className="h-4 w-4 text-fg" strokeWidth={1.75} />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-fg">Portable MCP profiles</h2>
          <p className="mt-0.5 text-xs text-fg-2 max-w-2xl">
            Group servers into named profiles you can export and import across machines. Tokens,
            keys, auth headers, sensitive URLs and secret-looking args are redacted to env
            placeholders before previewing, exporting or saving locally.
          </p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card p-4 space-y-4">
          <div>
            <h3 className="heading-section">Create a named profile</h3>
            <p className="mt-0.5 text-xs text-fg-2">
              Pick servers from your scanned config files and preview the redacted result.
            </p>
          </div>
          <div>
            <label className="label">Profile name</label>
            <input
              type="text"
              className="input"
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              placeholder="e.g. Work essentials"
            />
          </div>
          <div>
            <label className="label">Description (optional)</label>
            <input
              type="text"
              className="input"
              value={profileDescription}
              onChange={(e) => setProfileDescription(e.target.value)}
              placeholder="What this set of servers is for"
            />
          </div>
          <SourceServerPicker
            sources={sources}
            selected={selectedSources}
            onChange={(next) => {
              setSelectedSources(next);
              setCreateError(null);
            }}
            title="Servers to include"
            emptyMessage="No portable servers found in the scanned configs yet. Add a server first."
          />
          {createError ? (
            <p className="rounded-md border border-border-strong bg-surface-2 px-3 py-2 text-xs text-fg">
              {createError}
            </p>
          ) : null}
          <button
            type="button"
            onClick={handleCreatePreview}
            disabled={!profileName.trim() || selectedSourceList.length === 0}
            className="btn-primary"
          >
            Preview redacted profile
          </button>
        </div>

        <div className="card p-4 space-y-4">
          <div>
            <h3 className="heading-section">Import a profile</h3>
            <p className="mt-0.5 text-xs text-fg-2">
              Imported sensitive values are redacted before previewing or saving. Nothing is written
              to agent configs until you confirm.
            </p>
          </div>
          <div>
            <label className="label">Profile file</label>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleImportFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-fg-2 file:mr-3 file:rounded-md file:border file:border-border file:bg-surface file:px-3 file:py-1.5 file:text-xs file:text-fg hover:file:bg-hover"
            />
          </div>
          <div>
            <label className="label">Or paste profile JSON</label>
            <textarea
              className="textarea font-mono min-h-36"
              value={importText}
              onChange={(e) => {
                setImportText(e.target.value);
                setImportError(null);
              }}
              placeholder='{"format":"aidit-mcp-profile","version":1,"name":"…","servers":[…]}'
            />
          </div>
          {importError ? (
            <p className="rounded-md border border-border-strong bg-surface-2 px-3 py-2 text-xs text-fg">
              <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
              {importError}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => handleParseImportText(importText)}
            disabled={!importText.trim()}
            className="btn-secondary"
          >
            <Upload className="h-3.5 w-3.5" />
            Preview import
          </button>
        </div>
      </div>

      {active ? (
        <div className="card p-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="heading-section">{active.profile.name}</h3>
                <span className="badge">{originLabel(active.origin)}</span>
                <span className="badge-outline">
                  {active.profile.servers.length} server
                  {active.profile.servers.length === 1 ? '' : 's'}
                </span>
              </div>
              {active.profile.description ? (
                <p className="mt-0.5 text-xs text-fg-2">{active.profile.description}</p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={handleSaveActive} className="btn-secondary btn-sm">
                <Save className="h-3.5 w-3.5" />
                {isActiveSaved ? 'Update saved profile' : 'Save to my profiles'}
              </button>
              <button type="button" onClick={handleCopyActiveJson} className="btn-secondary btn-sm">
                <Copy className="h-3.5 w-3.5" />
                Copy JSON
              </button>
              <button type="button" onClick={handleExportActive} className="btn-secondary btn-sm">
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </button>
            </div>
          </div>

          {active.warnings.map((warning, index) => (
            <div
              key={index}
              className="flex items-start gap-2 rounded-md border border-border-strong bg-surface-2 px-3 py-2"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-fg-2" />
              <p className="text-xs text-fg">{warning}</p>
            </div>
          ))}

          {active.redactedFields.length > 0 ? (
            <div className="rounded-md border border-border bg-surface-2 px-3 py-2">
              <p className="text-xs font-medium text-fg">
                Redacted field{active.redactedFields.length === 1 ? '' : 's'} (never exported or
                saved)
              </p>
              <div className="mt-1 flex flex-wrap gap-1">
                {active.redactedFields.map((field) => (
                  <span key={field} className="badge-outline font-mono">
                    {field}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {placeholders.length > 0 ? (
            <div className="rounded-md border border-border bg-surface-2 px-3 py-2">
              <p className="text-xs font-medium text-fg">Environment placeholders to fill later</p>
              <p className="mt-1 font-mono text-[11px] text-fg-2 break-all">
                {placeholders.map((name) => `\${${name}}`).join('  ')}
              </p>
              <p className="mt-1 text-[11px] text-fg-3">
                Placeholders are written as-is; set these variables in your environment or replace
                them after applying.
              </p>
            </div>
          ) : null}

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="label mb-0">Redacted profile preview</label>
              <span className="text-[11px] text-fg-3">safe to share</span>
            </div>
            <pre className="max-h-60 overflow-auto rounded-md border border-border bg-surface-2 p-3 font-mono text-[11px] text-fg-2">
              {activeJson}
            </pre>
            <SecretReferenceNote servers={activeServers} />
          </div>

          <div className="border-t border-border pt-4 space-y-4">
            <div>
              <h4 className="heading-section">Apply this profile</h4>
              <p className="mt-0.5 text-xs text-fg-2">
                Select specific target files and review the plan. Overwrites and skipped conflicts
                are listed below before anything is written.
              </p>
            </div>
            <ConfigFilePicker
              configs={configs}
              selected={selectedTargets}
              onChange={(next) => {
                setSelectedTargets(next);
                setLastResult(null);
              }}
              title="Apply to these files"
            />
            <ConflictModeControl
              mode={conflictMode}
              onChange={setConflictMode}
              conflictCount={conflictCount}
              disabled={pending === 0 && conflictCount === 0}
            />
            <BulkPlanPreview plan={plan} />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-fg-2">
                {active.profile.servers.length} server
                {active.profile.servers.length === 1 ? '' : 's'} × {targetConfigs.length} selected
                file{targetConfigs.length === 1 ? '' : 's'}
              </p>
              <button
                type="button"
                onClick={() =>
                  setConfirmed({
                    plan,
                    description: `Write ${pending} server change${pending === 1 ? '' : 's'} to ${targetConfigs.length} selected file${targetConfigs.length === 1 ? '' : 's'}?`,
                    confirmLabel: `Apply ${pending} change${pending === 1 ? '' : 's'}`,
                  })
                }
                disabled={pending === 0 || applying}
                className="btn-primary"
              >
                {applying ? <Loader className="h-3.5 w-3.5 animate-spin" /> : null}
                Review & apply{pending > 0 ? ` (${pending})` : ''}
              </button>
            </div>
            <ApplyResultList result={lastResult} />
          </div>
        </div>
      ) : null}

      <div className="card p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="heading-section">My profiles</h3>
            <p className="mt-0.5 text-xs text-fg-2">
              Stored locally in this browser in redacted form only.
            </p>
          </div>
          <span className="badge-outline">{profiles.length} saved</span>
        </div>
        {profiles.length === 0 ? (
          <p className="rounded-md border border-dashed border-border px-4 py-6 text-center text-xs text-fg-2">
            No profiles saved yet. Create one above or import a profile file.
          </p>
        ) : (
          <div className="divide-y divide-border rounded-md border border-border">
            {profiles.map((stored) => (
              <div key={stored.id} className="flex flex-wrap items-start gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-medium text-fg">{stored.profile.name}</span>
                    <span className="badge-outline">
                      {stored.profile.servers.length} server
                      {stored.profile.servers.length === 1 ? '' : 's'}
                    </span>
                    <span className="text-[11px] text-fg-3">
                      updated {relativeTime(stored.updatedAt)}
                    </span>
                  </div>
                  {stored.profile.description ? (
                    <p className="mt-0.5 text-xs text-fg-2">{stored.profile.description}</p>
                  ) : null}
                  <div className="mt-1 flex flex-wrap gap-1">
                    {stored.profile.servers.map((server) => (
                      <span key={server.name} className="badge font-mono">
                        {server.name}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => handleUseSaved(stored)}
                    className="btn-secondary btn-sm"
                  >
                    Preview / apply
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      downloadProfile(stored.profile);
                      addToast('success', `Exported redacted profile "${stored.profile.name}".`);
                    }}
                    className="btn-icon"
                    title="Export redacted JSON"
                    aria-label="Export redacted JSON"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSaved(stored)}
                    className="btn-icon"
                    title="Delete saved profile"
                    aria-label="Delete saved profile"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmApplyModal
        open={confirmed !== null}
        title={`Apply profile "${active?.profile.name ?? ''}"`}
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
          A backup is kept for every file write.
        </p>
        <ExposureNotice
          copies={[...(confirmed?.plan.add ?? []), ...(confirmed?.plan.overwrite ?? [])].map(
            (op) => ({ server: op.server, target: displayPath(op.target.absolutePath) }),
          )}
        />
        {placeholders.length > 0 ? (
          <p className="rounded-md border border-border-strong bg-surface-2 px-3 py-2 text-xs text-fg">
            This profile writes placeholders such as{' '}
            {placeholders
              .slice(0, 3)
              .map((name) => `\${${name}}`)
              .join(', ')}
            . Values are not stored in the profile.
          </p>
        ) : null}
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
