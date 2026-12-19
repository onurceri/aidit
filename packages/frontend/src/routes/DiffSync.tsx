import { useState, useMemo, useEffect, useCallback } from 'react';
import {
  ArrowRight,
  ArrowLeft,
  Check,
  Loader,
  PackageOpen,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ArrowRightLeft,
} from 'lucide-react';
import { useScan } from '../hooks/useScan';
import { ConfirmModal } from '../components/ConfirmModal';
import { DiffView } from '../components/DiffView';
import { changeServer, toServerInput, ApiError } from '../api/client';
import type { ConfigResult, McpServer, ScanResult } from '../api/client';
import {
  getServerBadgeClass,
  getServerBadgeLabel,
  getServerPreviewText,
} from '../lib/mcpPresentation';
import { Page } from '../components/Layout';
import { displayPath } from '../lib/paths';
import { useToast } from '../context/ToastContext';

interface ComparedServer {
  name: string;
  source: McpServer | null;
  target: McpServer | null;
}

interface FileOption {
  key: string;
  config: ConfigResult;
  label: string;
}

interface PendingCopy {
  serverName: string;
  server: McpServer;
  existing: McpServer | null;
  fromConfig: ConfigResult;
  toConfig: ConfigResult;
  fromLabel: string;
  toLabel: string;
  losses: string[];
}

type CopyDirection = 'to-target' | 'to-source';

const REMOTE_ENV_DIALECTS = new Set(['mcp-servers', 'amp']);
const HTTP_ONLY_REMOTE_DIALECTS = new Set(['opencode', 'codex', 'vibe', 'pi', 'hermes']);

function configKey(config: ConfigResult): string {
  return `${config.pathEntryId}::${config.absolutePath}`;
}

function buildFileOptions(scanResult: ScanResult): FileOption[] {
  const map = new Map<string, FileOption>();
  const add = (config: ConfigResult, owner: string) => {
    const key = configKey(config);
    if (map.has(key)) return;
    const scopeLabel = config.scope === 'project' ? 'Project' : 'Global';
    map.set(key, {
      key,
      config,
      label: `${owner} · ${scopeLabel} · ${displayPath(config.absolutePath)}`,
    });
  };

  const agents = [...scanResult.agents].sort((a, b) => a.label.localeCompare(b.label));
  for (const agent of agents) {
    for (const config of agent.configs) {
      add(config, agent.label);
    }
  }
  for (const config of scanResult.projectConfigs) {
    add(config, config.scope === 'project' ? 'Project config' : 'Global config');
  }
  return [...map.values()];
}

function canonicalRecord(record?: Record<string, string>): Record<string, string> {
  if (!record) return {};
  const out: Record<string, string> = {};
  for (const key of Object.keys(record).sort()) {
    out[key] = record[key];
  }
  return out;
}

function comparableServer(server: McpServer): Record<string, unknown> {
  return {
    transport: server.transport,
    command: server.command ?? null,
    args: server.args ?? [],
    env: canonicalRecord(server.env),
    url: server.url ?? null,
    headers: canonicalRecord(server.headers),
    enabled: server.enabled,
  };
}

function serversEqual(a: McpServer, b: McpServer): boolean {
  return JSON.stringify(comparableServer(a)) === JSON.stringify(comparableServer(b));
}

function commandPreview(server: McpServer): string {
  const cmd = getServerPreviewText(server);
  return cmd.length > 50 ? cmd.slice(0, 50) + '...' : cmd;
}

function isConflictError(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 409) return false;
  const message = err.message.toLowerCase();
  if (message.includes('already exists')) return false;
  const code = err.code.toLowerCase();
  if (code.includes('conflict') || code.includes('stale')) return true;
  return /(modified|changed|stale|conflict|expected path)/.test(message);
}

function dialectSupportsEnv(dialect: string | null, transport: McpServer['transport']): boolean {
  if (transport === 'stdio') return true;
  if (transport === 'unknown') return false;
  return dialect === null ? true : REMOTE_ENV_DIALECTS.has(dialect);
}

function dialectSupportsHeaders(
  dialect: string | null,
  transport: McpServer['transport'],
): boolean {
  if (transport === 'stdio' || transport === 'unknown') return false;
  return dialect !== 'continue';
}

function getCopyLosses(server: McpServer, targetConfig: ConfigResult): string[] {
  const losses: string[] = [];
  if (
    server.env &&
    Object.keys(server.env).length > 0 &&
    !dialectSupportsEnv(targetConfig.dialect, server.transport)
  ) {
    losses.push('environment variables');
  }
  if (
    server.headers &&
    Object.keys(server.headers).length > 0 &&
    !dialectSupportsHeaders(targetConfig.dialect, server.transport)
  ) {
    losses.push('HTTP headers');
  }
  if (!server.enabled && !targetConfig.canToggleServers) {
    losses.push('disabled state');
  }
  if (server.transport === 'sse' && targetConfig.dialect) {
    if (HTTP_ONLY_REMOTE_DIALECTS.has(targetConfig.dialect)) {
      losses.push('SSE transport (destination only supports HTTP)');
    } else if (targetConfig.dialect === 'zed' && !/\/sse\/?(\?.*)?$/.test(server.url ?? '')) {
      losses.push('SSE transport (destination infers transport from URL)');
    }
  }
  return losses;
}

function ServerInfo({ server }: { server: McpServer }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-sm font-medium text-fg">{server.name}</span>
        <span className={getServerBadgeClass(server)}>{getServerBadgeLabel(server)}</span>
        {!server.enabled ? <span className="badge">disabled</span> : null}
      </div>
      <p className="text-xs text-fg-2 font-mono truncate">{commandPreview(server)}</p>
      {server.args && server.args.length > 0 ? (
        <p className="text-[11px] text-fg-3">
          {server.args.length} arg{server.args.length !== 1 ? 's' : ''}
        </p>
      ) : null}
      {server.env && Object.keys(server.env).length > 0 ? (
        <p className="text-[11px] text-fg-3">
          {Object.keys(server.env).length} env var
          {Object.keys(server.env).length !== 1 ? 's' : ''}
        </p>
      ) : null}
      {server.headers && Object.keys(server.headers).length > 0 ? (
        <p className="text-[11px] text-fg-3">
          {Object.keys(server.headers).length} header
          {Object.keys(server.headers).length !== 1 ? 's' : ''}
        </p>
      ) : null}
    </div>
  );
}

interface SyncChange {
  serverName: string;
  targetLabel: string;
}

function canCopyServerToConfig(config: ConfigResult | null, server: McpServer | null): boolean {
  if (!config?.canAddServers || !server) return false;
  return toServerInput(server) !== null;
}

export function DiffSync() {
  const { scanResult, loading, error, refresh } = useScan();
  const { addToast } = useToast();

  const [sourceFileKey, setSourceFileKey] = useState<string>('');
  const [targetFileKey, setTargetFileKey] = useState<string>('');
  const [expandedDiff, setExpandedDiff] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [copyingServer, setCopyingServer] = useState<string | null>(null);
  const [syncErrors, setSyncErrors] = useState<Map<string, string>>(new Map());
  const [showSyncConfirm, setShowSyncConfirm] = useState(false);
  const [pendingCopy, setPendingCopy] = useState<PendingCopy | null>(null);

  const fileOptions = useMemo(() => {
    if (!scanResult) return [];
    return buildFileOptions(scanResult);
  }, [scanResult]);

  const sourceOption = useMemo(
    () => fileOptions.find((option) => option.key === sourceFileKey) ?? null,
    [fileOptions, sourceFileKey],
  );
  const targetOption = useMemo(
    () => fileOptions.find((option) => option.key === targetFileKey) ?? null,
    [fileOptions, targetFileKey],
  );
  const sourceConfig = sourceOption?.config ?? null;
  const targetConfig = targetOption?.config ?? null;

  const sourceServers = useMemo(() => sourceConfig?.mcpServers ?? [], [sourceConfig]);
  const targetServers = useMemo(() => targetConfig?.mcpServers ?? [], [targetConfig]);

  const compared = useMemo((): ComparedServer[] => {
    if (!sourceConfig || !targetConfig) return [];
    const allNames = new Set<string>();
    sourceServers.forEach((s) => allNames.add(s.name));
    targetServers.forEach((s) => allNames.add(s.name));

    const sourceMap = new Map<string, McpServer>();
    sourceServers.forEach((s) => sourceMap.set(s.name, s));
    const targetMap = new Map<string, McpServer>();
    targetServers.forEach((s) => targetMap.set(s.name, s));

    return [...allNames]
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({
        name,
        source: sourceMap.get(name) ?? null,
        target: targetMap.get(name) ?? null,
      }));
  }, [sourceConfig, targetConfig, sourceServers, targetServers]);

  const onlyInSource = useMemo(() => compared.filter((c) => c.source && !c.target), [compared]);
  const onlyInTarget = useMemo(() => compared.filter((c) => c.target && !c.source), [compared]);
  const inBoth = useMemo(() => compared.filter((c) => c.source && c.target), [compared]);

  const copyableOnlyInSource = useMemo(
    () =>
      onlyInSource.filter(
        (row) =>
          row.source &&
          canCopyServerToConfig(targetConfig, row.source) &&
          targetConfig !== null &&
          getCopyLosses(row.source, targetConfig).length === 0,
      ),
    [onlyInSource, targetConfig],
  );

  const lossyOnlyInSource = useMemo(
    () =>
      onlyInSource.filter(
        (row) =>
          row.source &&
          canCopyServerToConfig(targetConfig, row.source) &&
          targetConfig !== null &&
          getCopyLosses(row.source, targetConfig).length > 0,
      ),
    [onlyInSource, targetConfig],
  );

  const blockedOnlyInSource = useMemo(
    () => onlyInSource.filter((row) => !canCopyServerToConfig(targetConfig, row.source)),
    [onlyInSource, targetConfig],
  );

  useEffect(() => {
    setExpandedDiff(null);
    setSyncErrors(new Map());
    setPendingCopy(null);
  }, [sourceFileKey, targetFileKey]);

  const openCopy = useCallback(
    (row: ComparedServer, direction: CopyDirection) => {
      const fromConfig = direction === 'to-target' ? sourceConfig : targetConfig;
      const toConfig = direction === 'to-target' ? targetConfig : sourceConfig;
      const fromOption = direction === 'to-target' ? sourceOption : targetOption;
      const toOption = direction === 'to-target' ? targetOption : sourceOption;
      const server = direction === 'to-target' ? row.source : row.target;
      const existing = direction === 'to-target' ? row.target : row.source;

      if (!fromConfig || !toConfig || !server) return;

      setPendingCopy({
        serverName: row.name,
        server,
        existing,
        fromConfig,
        toConfig,
        fromLabel: fromOption?.label ?? fromConfig.absolutePath,
        toLabel: toOption?.label ?? toConfig.absolutePath,
        losses: getCopyLosses(server, toConfig),
      });
    },
    [sourceConfig, targetConfig, sourceOption, targetOption],
  );

  const performCopy = useCallback(
    async (pending: PendingCopy) => {
      const input = toServerInput(pending.server);
      if (!input) {
        setSyncErrors((prev) =>
          new Map(prev).set(
            pending.serverName,
            `"${pending.serverName}" cannot be copied to another config`,
          ),
        );
        return;
      }

      setCopyingServer(pending.serverName);
      try {
        await changeServer(
          pending.toConfig.pathEntryId,
          { op: 'upsert', server: input, trigger: 'sync' },
          pending.toConfig.lastModified,
          pending.toConfig.absolutePath,
        );
        setSyncErrors((prev) => {
          const next = new Map(prev);
          next.delete(pending.serverName);
          return next;
        });
        addToast('success', `Copied "${pending.serverName}" to ${pending.toLabel}`);
        await refresh();
      } catch (err) {
        const message =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Failed to copy';
        setSyncErrors((prev) => new Map(prev).set(pending.serverName, message));
        if (isConflictError(err)) {
          addToast(
            'warning',
            'The destination config changed on disk. Refreshed the latest version — review and retry.',
          );
          await refresh();
        }
      } finally {
        setCopyingServer(null);
      }
    },
    [refresh, addToast],
  );

  const confirmCopy = useCallback(async () => {
    if (!pendingCopy) return;
    const pending = pendingCopy;
    setPendingCopy(null);
    await performCopy(pending);
  }, [pendingCopy, performCopy]);

  const handleSyncAll = useCallback(async () => {
    if (!sourceConfig || !targetConfig) return;
    setShowSyncConfirm(false);
    setSyncing(true);
    setSyncErrors(new Map());

    let successCount = 0;
    let failCount = 0;
    let stoppedOnConflict = false;
    let expectedLastModified = targetConfig.lastModified;

    for (const { name } of copyableOnlyInSource) {
      const server = sourceConfig.mcpServers.find((s) => s.name === name);
      if (!server) continue;

      try {
        const input = toServerInput(server);
        if (!input) throw new Error('Server cannot be copied');
        const result = await changeServer(
          targetConfig.pathEntryId,
          {
            op: 'upsert',
            server: input,
            trigger: 'sync',
          },
          expectedLastModified,
          targetConfig.absolutePath,
        );
        expectedLastModified = result.lastModified;
        successCount++;
      } catch (err) {
        const message =
          err instanceof ApiError ? err.message : err instanceof Error ? err.message : 'Failed';
        setSyncErrors((prev) => new Map(prev).set(name, message));
        failCount++;
        if (isConflictError(err)) {
          stoppedOnConflict = true;
          break;
        }
      }
    }

    setSyncing(false);
    await refresh();

    if (stoppedOnConflict) {
      addToast(
        'warning',
        `Synced ${successCount} server${successCount !== 1 ? 's' : ''} before the destination config changed on disk. Review the latest version and retry.`,
      );
    } else if (failCount === 0) {
      addToast(
        'success',
        `Synced ${successCount} server${successCount !== 1 ? 's' : ''} to ${targetOption?.label ?? 'target'}`,
      );
    } else {
      addToast(
        'warning',
        `${successCount}/${successCount + failCount} servers synced. ${failCount} failed.`,
      );
    }
  }, [copyableOnlyInSource, sourceConfig, targetConfig, targetOption, refresh, addToast]);

  if (loading && !scanResult) {
    return (
      <Page title="Compare & sync">
        <div className="flex items-center justify-center py-20">
          <Loader className="w-5 h-5 text-fg-2 animate-spin" />
        </div>
      </Page>
    );
  }

  if (error) {
    return (
      <Page title="Compare & sync">
        <div className="card p-4">
          <p className="text-sm text-fg">{error}</p>
        </div>
      </Page>
    );
  }

  if (!scanResult || (scanResult.agents.length === 0 && scanResult.projectConfigs.length === 0)) {
    return (
      <Page title="Compare & sync">
        <div className="card flex flex-col items-center justify-center py-20">
          <PackageOpen className="w-12 h-12 mb-4 text-fg-3" />
          <h3 className="text-sm font-semibold text-fg">No agents found</h3>
          <p className="mt-1 text-sm text-fg-2">Run a scan to discover agents.</p>
        </div>
      </Page>
    );
  }

  const syncChanges: SyncChange[] = copyableOnlyInSource.map((c) => ({
    serverName: c.name,
    targetLabel: targetOption?.label ?? 'target',
  }));

  const bothIdentical =
    compared.length > 0 &&
    inBoth.every((c) => serversEqual(c.source!, c.target!)) &&
    onlyInSource.length === 0 &&
    onlyInTarget.length === 0;

  return (
    <Page
      title="Compare & sync"
      description="Diff MCP servers between two config files and copy them across formats"
    >
      <div className="flex flex-col gap-6">
        <div className="card p-5 flex flex-col md:flex-row items-stretch md:items-end gap-3">
          <div className="flex-1 min-w-0">
            <label className="label">Source file</label>
            <select
              className="select"
              value={sourceFileKey}
              onChange={(e) => {
                const next = e.target.value;
                setSourceFileKey(next);
                if (next === targetFileKey) setTargetFileKey('');
              }}
            >
              <option value="">Select a source config file…</option>
              {fileOptions.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label} ({option.config.mcpServers.length} servers)
                </option>
              ))}
            </select>
          </div>

          <div className="hidden md:flex items-center justify-center w-10 h-10 text-fg-2 self-end mb-0.5">
            <ArrowRightLeft className="w-4 h-4" />
          </div>

          <div className="flex-1 min-w-0">
            <label className="label">Target file</label>
            <select
              className="select"
              value={targetFileKey}
              onChange={(e) => setTargetFileKey(e.target.value)}
            >
              <option value="">Select a target config file…</option>
              {fileOptions
                .filter((option) => option.key !== sourceFileKey)
                .map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.label} ({option.config.mcpServers.length} servers)
                  </option>
                ))}
            </select>
          </div>
        </div>

        {!sourceFileKey || !targetFileKey ? (
          <div className="card flex flex-col items-center justify-center py-20 text-center">
            <ArrowRightLeft className="w-10 h-10 mb-3 text-fg-3" />
            <h3 className="text-sm font-semibold text-fg">Choose source and target files</h3>
            <p className="mt-1 text-sm text-fg-2 max-w-sm">
              Pick two config files to compare their MCP servers. Global and project configs are
              listed separately so duplicate files are never merged.
            </p>
          </div>
        ) : null}

        {sourceFileKey &&
        targetFileKey &&
        sourceConfig &&
        targetConfig &&
        sourceOption &&
        targetOption ? (
          <>
            {sourceConfig.parseError || targetConfig.parseError ? (
              <div className="card p-3 flex items-start gap-2 border-border-strong">
                <AlertTriangle className="w-4 h-4 text-fg flex-shrink-0 mt-0.5" />
                <p className="text-sm text-fg">
                  One of the selected files does not parse cleanly. Fix the parse error before
                  syncing.
                </p>
              </div>
            ) : null}

            <div className="grid md:grid-cols-2 gap-3">
              <div className="card p-3 min-w-0">
                <p className="text-xs uppercase tracking-wide text-fg-3">Source</p>
                <p className="mt-1 text-sm font-medium text-fg truncate">{sourceOption.label}</p>
                <p
                  className="text-xs text-fg-2 font-mono truncate"
                  title={sourceConfig.absolutePath}
                >
                  {sourceConfig.absolutePath}
                </p>
              </div>
              <div className="card p-3 min-w-0">
                <p className="text-xs uppercase tracking-wide text-fg-3">Target</p>
                <p className="mt-1 text-sm font-medium text-fg truncate">{targetOption.label}</p>
                <p
                  className="text-xs text-fg-2 font-mono truncate"
                  title={targetConfig.absolutePath}
                >
                  {targetConfig.absolutePath}
                </p>
              </div>
            </div>

            {copyableOnlyInSource.length > 0 ? (
              <div className="card p-4 flex items-center justify-between gap-3 border-border-strong">
                <p className="text-sm text-fg">
                  <span className="font-medium">{copyableOnlyInSource.length}</span> lossless server
                  {copyableOnlyInSource.length === 1 ? '' : 's'} detected only in{' '}
                  {sourceOption.label}
                </p>
                <button
                  onClick={() => setShowSyncConfirm(true)}
                  disabled={syncing}
                  className="btn-primary"
                >
                  {syncing ? (
                    <Loader className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ArrowRight className="w-3.5 h-3.5" />
                  )}
                  Sync all
                </button>
              </div>
            ) : null}

            {blockedOnlyInSource.length > 0 ? (
              <div className="card p-3">
                <p className="text-xs text-fg-2">
                  {blockedOnlyInSource.length} source-only entr
                  {blockedOnlyInSource.length === 1 ? 'y' : 'ies'} can&apos;t be synced because the
                  target config format doesn&apos;t support the MCP entry structure.
                </p>
              </div>
            ) : null}

            {lossyOnlyInSource.length > 0 ? (
              <div className="card p-3">
                <p className="text-xs text-fg-2">
                  {lossyOnlyInSource.length} source-only entr
                  {lossyOnlyInSource.length === 1 ? 'y' : 'ies'} would lose fields or state when
                  copied and {lossyOnlyInSource.length === 1 ? 'is' : 'are'} excluded from Sync all.
                  Review the preview before copying individually.
                </p>
              </div>
            ) : null}

            {sourceServers.length === 0 || targetServers.length === 0 ? (
              <div className="card p-3 flex items-center gap-3">
                <PackageOpen className="w-4 h-4 text-fg-2 flex-shrink-0" />
                {sourceServers.length === 0 && targetServers.length === 0 ? (
                  <p className="text-sm text-fg-2">Both configurations have zero servers.</p>
                ) : sourceServers.length === 0 ? (
                  <p className="text-sm text-fg-2">
                    Source has zero servers. Target-only entries can be cloned left.
                  </p>
                ) : (
                  <p className="text-sm text-fg-2">
                    Target has zero servers. Source-only entries can be cloned right.
                  </p>
                )}
              </div>
            ) : null}

            {bothIdentical ? (
              <div className="card p-8 flex flex-col items-center justify-center text-center">
                <Check className="w-8 h-8 mb-3 text-fg" />
                <p className="text-sm font-semibold text-fg">Configurations are identical</p>
                <p className="mt-1 text-xs text-fg-2">No sync changes registered.</p>
              </div>
            ) : null}

            {compared.length > 0 && !bothIdentical ? (
              <div className="space-y-2">
                <div className="grid grid-cols-[1fr_auto_1fr] gap-4 px-4 py-2 text-xs text-fg-2">
                  <div className="truncate" title={sourceConfig.absolutePath}>
                    Source: {sourceOption.label}
                  </div>
                  <div className="w-28 text-center">Status</div>
                  <div className="truncate" title={targetConfig.absolutePath}>
                    Target: {targetOption.label}
                  </div>
                </div>

                {compared.map((row) => {
                  const isOnlySource = row.source && !row.target;
                  const isOnlyTarget = row.target && !row.source;
                  const isBoth = row.source && row.target;
                  const isDifferent = isBoth && !serversEqual(row.source!, row.target!);
                  const isExpanded = expandedDiff === row.name;
                  const copyError = syncErrors.get(row.name);
                  const isCopying = copyingServer === row.name;
                  const canCopyToTarget = canCopyServerToConfig(targetConfig, row.source);
                  const canCopyToSource = canCopyServerToConfig(sourceConfig, row.target);
                  const lossesToTarget = row.source ? getCopyLosses(row.source, targetConfig) : [];
                  const lossesToSource = row.target ? getCopyLosses(row.target, sourceConfig) : [];

                  const status = isOnlySource
                    ? 'Source only'
                    : isOnlyTarget
                      ? 'Target only'
                      : isDifferent
                        ? 'Mismatch'
                        : 'In sync';

                  return (
                    <div key={row.name} className="space-y-1">
                      <div className="grid grid-cols-[1fr_auto_1fr] gap-4 px-4 py-3 rounded-md border border-border bg-surface items-start">
                        <div className="min-w-0">
                          {row.source ? (
                            <ServerInfo server={row.source} />
                          ) : (
                            <span className="text-sm text-fg-3">—</span>
                          )}
                        </div>

                        <div className="w-32 flex flex-col items-center gap-2">
                          <span className="badge">{status}</span>
                          {isOnlySource && targetConfig && canCopyToTarget ? (
                            <button
                              onClick={() => openCopy(row, 'to-target')}
                              disabled={isCopying}
                              className="btn-secondary btn-sm w-full"
                            >
                              {isCopying ? (
                                <Loader className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <ArrowRight className="w-3.5 h-3.5" />
                              )}
                              Clone right
                            </button>
                          ) : null}
                          {isOnlyTarget && sourceConfig && canCopyToSource ? (
                            <button
                              onClick={() => openCopy(row, 'to-source')}
                              disabled={isCopying}
                              className="btn-secondary btn-sm w-full"
                            >
                              {isCopying ? (
                                <Loader className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <ArrowLeft className="w-3.5 h-3.5" />
                              )}
                              Clone left
                            </button>
                          ) : null}
                          {isOnlySource && lossesToTarget.length > 0 && canCopyToTarget ? (
                            <span className="text-[11px] text-fg-2 text-center">
                              Drops: {lossesToTarget.join(', ')}
                            </span>
                          ) : null}
                          {isOnlyTarget && lossesToSource.length > 0 && canCopyToSource ? (
                            <span className="text-[11px] text-fg-2 text-center">
                              Drops: {lossesToSource.join(', ')}
                            </span>
                          ) : null}
                          {(isOnlySource && targetConfig && !canCopyToTarget) ||
                          (isOnlyTarget && sourceConfig && !canCopyToSource) ? (
                            <span
                              className="flex items-center gap-1 text-[11px] text-fg-3"
                              title="The destination config does not support this MCP entry structure"
                            >
                              <AlertTriangle className="w-3 h-3 flex-shrink-0" />
                              Unsupported
                            </span>
                          ) : null}
                          {isDifferent ? (
                            <button
                              onClick={() => setExpandedDiff(isExpanded ? null : row.name)}
                              className="btn-ghost btn-sm w-full"
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                              Compare
                            </button>
                          ) : null}
                          {copyError ? (
                            <div className="flex items-center gap-1 text-[11px] text-fg truncate max-w-full">
                              <AlertTriangle className="w-3 h-3 flex-shrink-0" />
                              <span className="truncate">{copyError}</span>
                            </div>
                          ) : null}
                        </div>

                        <div className="min-w-0">
                          {row.target ? (
                            <ServerInfo server={row.target} />
                          ) : (
                            <span className="text-sm text-fg-3">—</span>
                          )}
                        </div>
                      </div>

                      {isExpanded && isDifferent && row.source && row.target ? (
                        <div className="ml-4 mr-4 card overflow-hidden">
                          <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-border bg-surface-2">
                            <span className="text-xs font-medium text-fg-2">
                              Differences in {row.name}
                            </span>
                            <div className="flex items-center gap-2">
                              {canCopyToTarget ? (
                                <button
                                  onClick={() => openCopy(row, 'to-target')}
                                  disabled={isCopying}
                                  className="btn-ghost btn-sm"
                                  title={
                                    lossesToTarget.length > 0
                                      ? `Will not preserve: ${lossesToTarget.join(', ')}`
                                      : undefined
                                  }
                                >
                                  {isCopying ? (
                                    <Loader className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <ArrowRight className="w-3 h-3" />
                                  )}
                                  Overwrite target
                                </button>
                              ) : null}
                              {canCopyToSource ? (
                                <button
                                  onClick={() => openCopy(row, 'to-source')}
                                  disabled={isCopying}
                                  className="btn-ghost btn-sm"
                                  title={
                                    lossesToSource.length > 0
                                      ? `Will not preserve: ${lossesToSource.join(', ')}`
                                      : undefined
                                  }
                                >
                                  {isCopying ? (
                                    <Loader className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <ArrowLeft className="w-3 h-3" />
                                  )}
                                  Overwrite source
                                </button>
                              ) : null}
                            </div>
                          </div>
                          {(lossesToTarget.length > 0 && canCopyToTarget) ||
                          (lossesToSource.length > 0 && canCopyToSource) ? (
                            <div className="px-4 py-2 border-b border-border text-[11px] text-fg-2">
                              {canCopyToTarget && lossesToTarget.length > 0
                                ? `Overwriting target will not preserve: ${lossesToTarget.join(', ')}. `
                                : ''}
                              {canCopyToSource && lossesToSource.length > 0
                                ? `Overwriting source will not preserve: ${lossesToSource.join(', ')}.`
                                : ''}
                            </div>
                          ) : null}
                          <DiffView
                            oldJson={row.source.raw as Record<string, unknown>}
                            newJson={row.target.raw as Record<string, unknown>}
                            oldLabel={sourceOption.label}
                            newLabel={targetOption.label}
                          />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}

            {compared.length === 0 && sourceServers.length === 0 && targetServers.length === 0 ? (
              <div className="card flex flex-col items-center justify-center py-16 text-center">
                <PackageOpen className="w-8 h-8 mb-3 text-fg-3" />
                <p className="text-sm text-fg-2">No MCP servers to compare</p>
              </div>
            ) : null}

            {syncErrors.size > 0 && !syncing ? (
              <div className="card p-4 border-border-strong">
                <p className="text-sm font-medium text-fg mb-2">Sync errors</p>
                <ul className="space-y-1 text-sm text-fg-2">
                  {[...syncErrors.entries()].map(([name, err]) => (
                    <li key={name} className="flex items-center gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 text-fg flex-shrink-0" />
                      <span className="font-medium text-fg">{name}:</span>
                      <span>{err}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}

        {showSyncConfirm && sourceConfig && targetConfig && targetOption ? (
          <ConfirmModal
            open={true}
            title={`Sync ${syncChanges.length} server${syncChanges.length !== 1 ? 's' : ''} to ${targetOption.label}`}
            description={`This will copy ${syncChanges.length} lossless server${syncChanges.length !== 1 ? 's' : ''} (${syncChanges.map((c) => c.serverName).join(', ')}) from ${sourceConfig.absolutePath} to ${targetConfig.absolutePath}.`}
            confirmLabel={`Sync ${syncChanges.length} server${syncChanges.length !== 1 ? 's' : ''}`}
            variant="default"
            onConfirm={() => void handleSyncAll()}
            onCancel={() => setShowSyncConfirm(false)}
          />
        ) : null}

        {pendingCopy ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center">
            <div
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
              onClick={() => setPendingCopy(null)}
              aria-hidden
            />
            <div className="relative mx-4 w-full max-w-3xl max-h-[90vh] overflow-auto rounded-md border border-border bg-surface p-6 shadow-md">
              <div className="flex items-start gap-3">
                {pendingCopy.existing ? (
                  <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-border-strong bg-surface-3">
                    <AlertTriangle className="w-4 h-4 text-fg" />
                  </div>
                ) : null}
                <div className="flex-1 min-w-0">
                  <h3 className="text-base font-semibold text-fg">
                    {pendingCopy.existing
                      ? `Overwrite "${pendingCopy.serverName}"?`
                      : `Copy "${pendingCopy.serverName}"?`}
                  </h3>
                  <div className="mt-1.5 space-y-1 text-xs text-fg-2">
                    <p className="break-all">
                      <span className="text-fg-3">From:</span>{' '}
                      <span className="font-mono">{pendingCopy.fromConfig.absolutePath}</span>
                    </p>
                    <p className="break-all">
                      <span className="text-fg-3">To:</span>{' '}
                      <span className="font-mono">{pendingCopy.toConfig.absolutePath}</span>
                    </p>
                  </div>
                  {pendingCopy.losses.length > 0 ? (
                    <div className="mt-3 p-2.5 rounded-md border border-border-strong bg-surface-2 flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 text-fg flex-shrink-0 mt-0.5" />
                      <p className="text-xs text-fg">
                        This copy cannot preserve: {pendingCopy.losses.join(', ')}. The destination
                        config will not contain that field or state.
                      </p>
                    </div>
                  ) : null}
                  <div className="mt-4">
                    <div className="flex items-center justify-between mb-1.5">
                      <p className="text-xs font-medium text-fg-2">Preview (secrets masked)</p>
                      <p className="text-[11px] text-fg-3">
                        Current destination vs incoming source
                      </p>
                    </div>
                    <div className="card overflow-auto max-h-72">
                      <DiffView
                        oldJson={(pendingCopy.existing?.raw ?? {}) as Record<string, unknown>}
                        newJson={pendingCopy.server.raw as Record<string, unknown>}
                        oldLabel="Current destination"
                        newLabel="Incoming source"
                      />
                    </div>
                  </div>
                </div>
              </div>
              <div className="mt-6 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingCopy(null)}
                  className="btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void confirmCopy()}
                  disabled={copyingServer !== null}
                  className={pendingCopy.existing ? 'btn-danger' : 'btn-primary'}
                >
                  {pendingCopy.existing ? 'Overwrite' : 'Copy'}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </Page>
  );
}
