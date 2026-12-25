import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Loader,
} from 'lucide-react';
import type { ConfigResult, McpServer } from '../../api/client';
import {
  canCopyServerToConfig,
  getCopyLosses,
  serversEqual,
  type ComparedServer,
  type FileOption,
} from '../../lib/compare';
import { commandPreview } from '../../lib/format';
import { getServerBadgeClass, getServerBadgeLabel } from '../../lib/mcpPresentation';
import { DiffView } from '../DiffView';

export type CopyDirection = 'to-target' | 'to-source';

function ServerInfo({ server }: { server: McpServer }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-sm font-medium text-fg">{server.name}</span>
        <span className={getServerBadgeClass(server)}>{getServerBadgeLabel(server)}</span>
        {!server.enabled ? <span className="badge">disabled</span> : null}
      </div>
      <p className="text-xs text-fg-2 font-mono truncate">{commandPreview(server, 50)}</p>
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

interface ComparisonRowProps {
  row: ComparedServer;
  sourceOption: FileOption;
  targetOption: FileOption;
  isExpanded: boolean;
  isCopying: boolean;
  copyError: string | undefined;
  onToggleExpanded: () => void;
  onCopy: (direction: CopyDirection) => void;
}

/** One server name compared across the two selected files. */
export function ComparisonRow({
  row,
  sourceOption,
  targetOption,
  isExpanded,
  isCopying,
  copyError,
  onToggleExpanded,
  onCopy,
}: ComparisonRowProps) {
  const sourceConfig: ConfigResult = sourceOption.config;
  const targetConfig: ConfigResult = targetOption.config;
  const isOnlySource = row.source && !row.target;
  const isOnlyTarget = row.target && !row.source;
  const isBoth = row.source && row.target;
  const isDifferent = isBoth && !serversEqual(row.source!, row.target!);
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
    <div className="space-y-1">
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
          {isOnlySource && canCopyToTarget ? (
            <button
              onClick={() => onCopy('to-target')}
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
          {isOnlyTarget && canCopyToSource ? (
            <button
              onClick={() => onCopy('to-source')}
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
          {(isOnlySource && !canCopyToTarget) || (isOnlyTarget && !canCopyToSource) ? (
            <span
              className="flex items-center gap-1 text-[11px] text-fg-3"
              title="The destination config does not support this MCP entry structure"
            >
              <AlertTriangle className="w-3 h-3 flex-shrink-0" />
              Unsupported
            </span>
          ) : null}
          {isDifferent ? (
            <button onClick={onToggleExpanded} className="btn-ghost btn-sm w-full">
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
            <span className="text-xs font-medium text-fg-2">Differences in {row.name}</span>
            <div className="flex items-center gap-2">
              {canCopyToTarget ? (
                <button
                  onClick={() => onCopy('to-target')}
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
                  onClick={() => onCopy('to-source')}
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
}
