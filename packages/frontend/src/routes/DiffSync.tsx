import { useState, useMemo, useEffect } from 'react';
import { Check, Loader, PackageOpen, AlertTriangle, ArrowRightLeft } from 'lucide-react';
import { useScan } from '../hooks/useScan';
import { useServerCopy, type PendingCopy, type PendingSync } from '../hooks/useServerCopy';
import { ConfirmModal } from '../components/ConfirmModal';
import { ComparisonRow, type CopyDirection } from '../components/diff/ComparisonRow';
import { CopyDialog } from '../components/diff/CopyDialog';
import { FileSelectors } from '../components/diff/FileSelectors';
import { SyncNotices } from '../components/diff/SyncNotices';
import { Page } from '../components/Layout';
import {
  buildFileOptions,
  canCopyServerToConfig,
  compareServers,
  getCopyLosses,
  serversEqual,
  type ComparedServer,
} from '../lib/compare';
import { displayPath } from '../lib/paths';

export function DiffSync() {
  const { scanResult, loading, error, refresh } = useScan();
  const { syncing, copyingServer, errors, resetErrors, copy, syncAll } = useServerCopy(refresh);

  const [sourceFileKey, setSourceFileKey] = useState<string>('');
  const [targetFileKey, setTargetFileKey] = useState<string>('');
  const [expandedDiff, setExpandedDiff] = useState<string | null>(null);
  const [pendingSync, setPendingSync] = useState<PendingSync | null>(null);
  const [pendingCopy, setPendingCopy] = useState<PendingCopy | null>(null);

  const fileOptions = useMemo(() => (scanResult ? buildFileOptions(scanResult) : []), [scanResult]);
  const sourceOption = fileOptions.find((option) => option.key === sourceFileKey) ?? null;
  const targetOption = fileOptions.find((option) => option.key === targetFileKey) ?? null;
  const sourceConfig = sourceOption?.config ?? null;
  const targetConfig = targetOption?.config ?? null;

  const compared = useMemo(
    () =>
      sourceConfig && targetConfig
        ? compareServers(sourceConfig.mcpServers, targetConfig.mcpServers)
        : [],
    [sourceConfig, targetConfig],
  );
  const onlyInSource = compared.filter((c) => c.source && !c.target);
  const copyable = onlyInSource.filter((c) => canCopyServerToConfig(targetConfig, c.source));
  const lossless = copyable.filter((c) => getCopyLosses(c.source!, targetConfig!).length === 0);

  useEffect(() => {
    setExpandedDiff(null);
    setPendingCopy(null);
    setPendingSync(null);
    resetErrors();
  }, [sourceFileKey, targetFileKey, resetErrors]);

  const openCopy = (row: ComparedServer, direction: CopyDirection) => {
    const toTarget = direction === 'to-target';
    const fromConfig = toTarget ? sourceConfig : targetConfig;
    const toOption = toTarget ? targetOption : sourceOption;
    const server = toTarget ? row.source : row.target;
    if (!fromConfig || !toOption || !server) return;

    setPendingCopy({
      serverName: row.name,
      server,
      existing: toTarget ? row.target : row.source,
      fromConfig,
      toConfig: toOption.config,
      toLabel: toOption.label,
      losses: getCopyLosses(server, toOption.config),
    });
  };

  if (!scanResult) {
    return (
      <Page title="Compare & sync">
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader className="w-5 h-5 text-fg-2 animate-spin" />
          </div>
        ) : (
          <div className="card p-4">
            <p className="text-sm text-fg">{error ?? 'No scan result available.'}</p>
          </div>
        )}
      </Page>
    );
  }

  if (scanResult.agents.length === 0 && scanResult.projectConfigs.length === 0) {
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

  const bothIdentical =
    compared.length > 0 &&
    compared.every((c) => c.source && c.target && serversEqual(c.source, c.target));
  const count = pendingSync?.names.length ?? 0;
  const servers = `${count} server${count !== 1 ? 's' : ''}`;

  return (
    <Page
      title="Compare & sync"
      description="Diff MCP servers between two config files and copy them across formats"
    >
      <div className="flex flex-col gap-6">
        <FileSelectors
          fileOptions={fileOptions}
          sourceFileKey={sourceFileKey}
          targetFileKey={targetFileKey}
          onSourceChange={(next) => {
            setSourceFileKey(next);
            if (next === targetFileKey) setTargetFileKey('');
          }}
          onTargetChange={setTargetFileKey}
        />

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

        {sourceOption && targetOption ? (
          <>
            <SyncNotices
              sourceOption={sourceOption}
              targetOption={targetOption}
              copyableCount={lossless.length}
              blockedCount={onlyInSource.length - copyable.length}
              lossyCount={copyable.length - lossless.length}
              syncing={syncing}
              onSyncAll={() =>
                setPendingSync({
                  fromConfig: sourceOption.config,
                  toConfig: targetOption.config,
                  toLabel: targetOption.label,
                  names: lossless.map((c) => c.name),
                })
              }
            />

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
                  <div className="truncate" title={sourceOption.config.absolutePath}>
                    Source: {sourceOption.label}
                  </div>
                  <div className="w-28 text-center">Status</div>
                  <div className="truncate" title={targetOption.config.absolutePath}>
                    Target: {targetOption.label}
                  </div>
                </div>

                {compared.map((row) => (
                  <ComparisonRow
                    key={row.name}
                    row={row}
                    sourceOption={sourceOption}
                    targetOption={targetOption}
                    isExpanded={expandedDiff === row.name}
                    isCopying={copyingServer === row.name}
                    copyError={errors.get(row.name)}
                    onToggleExpanded={() =>
                      setExpandedDiff(expandedDiff === row.name ? null : row.name)
                    }
                    onCopy={(direction) => openCopy(row, direction)}
                  />
                ))}
              </div>
            ) : null}

            {compared.length === 0 ? (
              <div className="card flex flex-col items-center justify-center py-16 text-center">
                <PackageOpen className="w-8 h-8 mb-3 text-fg-3" />
                <p className="text-sm text-fg-2">No MCP servers to compare</p>
              </div>
            ) : null}

            {errors.size > 0 && !syncing ? (
              <div className="card p-4 border-border-strong">
                <p className="text-sm font-medium text-fg mb-2">Sync errors</p>
                <ul className="space-y-1 text-sm text-fg-2">
                  {[...errors.entries()].map(([name, message]) => (
                    <li key={name} className="flex items-center gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 text-fg flex-shrink-0" />
                      <span className="font-medium text-fg">{name}:</span>
                      <span>{message}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}

        {pendingSync ? (
          <ConfirmModal
            open
            title={`Sync ${servers} to ${pendingSync.toLabel}`}
            description={`This will copy ${count} lossless server${count !== 1 ? 's' : ''} (${pendingSync.names.join(', ')}) from ${displayPath(pendingSync.fromConfig.absolutePath)} to ${displayPath(pendingSync.toConfig.absolutePath)}.`}
            confirmLabel={`Sync ${servers}`}
            variant="default"
            onConfirm={() => {
              setPendingSync(null);
              void syncAll(pendingSync);
            }}
            onCancel={() => setPendingSync(null)}
          />
        ) : null}

        {pendingCopy ? (
          <CopyDialog
            pendingCopy={pendingCopy}
            busy={copyingServer !== null}
            onConfirm={() => {
              setPendingCopy(null);
              void copy(pendingCopy);
            }}
            onCancel={() => setPendingCopy(null)}
          />
        ) : null}
      </div>
    </Page>
  );
}
