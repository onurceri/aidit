import { AlertTriangle, ArrowRight, Loader, PackageOpen } from 'lucide-react';
import type { FileOption } from '../../lib/compare';
import { displayPath } from '../../lib/paths';

interface SyncNoticesProps {
  sourceOption: FileOption;
  targetOption: FileOption;
  copyableCount: number;
  blockedCount: number;
  lossyCount: number;
  syncing: boolean;
  onSyncAll: () => void;
}

/** File paths and the summary cards above the comparison table. */
export function SyncNotices({
  sourceOption,
  targetOption,
  copyableCount,
  blockedCount,
  lossyCount,
  syncing,
  onSyncAll,
}: SyncNoticesProps) {
  const sourceConfig = sourceOption.config;
  const targetConfig = targetOption.config;
  const sourceServers = sourceConfig.mcpServers;
  const targetServers = targetConfig.mcpServers;

  return (
    <>
      {sourceConfig.parseError || targetConfig.parseError ? (
        <div className="card p-3 flex items-start gap-2 border-border-strong">
          <AlertTriangle className="w-4 h-4 text-fg flex-shrink-0 mt-0.5" />
          <p className="text-sm text-fg">
            One of the selected files does not parse cleanly. Fix the parse error before syncing.
          </p>
        </div>
      ) : null}

      <div className="grid md:grid-cols-2 gap-3">
        <div className="card p-3 min-w-0">
          <p className="text-xs uppercase tracking-wide text-fg-3">Source</p>
          <p className="mt-1 text-sm font-medium text-fg truncate">{sourceOption.label}</p>
          <p className="text-xs text-fg-2 font-mono truncate" title={sourceConfig.absolutePath}>
            {displayPath(sourceConfig.absolutePath)}
          </p>
        </div>
        <div className="card p-3 min-w-0">
          <p className="text-xs uppercase tracking-wide text-fg-3">Target</p>
          <p className="mt-1 text-sm font-medium text-fg truncate">{targetOption.label}</p>
          <p className="text-xs text-fg-2 font-mono truncate" title={targetConfig.absolutePath}>
            {displayPath(targetConfig.absolutePath)}
          </p>
        </div>
      </div>

      {copyableCount > 0 ? (
        <div className="card p-4 flex items-center justify-between gap-3 border-border-strong">
          <p className="text-sm text-fg">
            <span className="font-medium">{copyableCount}</span> lossless server
            {copyableCount === 1 ? '' : 's'} detected only in {sourceOption.label}
          </p>
          <button onClick={onSyncAll} disabled={syncing} className="btn-primary">
            {syncing ? (
              <Loader className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ArrowRight className="w-3.5 h-3.5" />
            )}
            Sync all
          </button>
        </div>
      ) : null}

      {blockedCount > 0 ? (
        <div className="card p-3">
          <p className="text-xs text-fg-2">
            {blockedCount} source-only entr
            {blockedCount === 1 ? 'y' : 'ies'} can&apos;t be synced because the target config format
            doesn&apos;t support the MCP entry structure.
          </p>
        </div>
      ) : null}

      {lossyCount > 0 ? (
        <div className="card p-3">
          <p className="text-xs text-fg-2">
            {lossyCount} source-only entr
            {lossyCount === 1 ? 'y' : 'ies'} would lose fields or state when copied and{' '}
            {lossyCount === 1 ? 'is' : 'are'} excluded from Sync all. Review the preview before
            copying individually.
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
    </>
  );
}
