import { Copy, FileJson, History, Plus, type LucideIcon } from 'lucide-react';
import type { ConfigResult } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { formatBytes } from '../../lib/format';
import { displayPath } from '../../lib/paths';
import { relativeTime } from '../../lib/time';

interface TargetHeaderProps {
  icon: LucideIcon;
  label: string;
  config: ConfigResult;
  /** All files of the selected target, shown as tabs when there are several. */
  configs: ConfigResult[];
  workingDirectory: string;
  dirty: boolean;
  rawOpen: boolean;
  onAdd: () => void;
  onToggleRaw: () => void;
  onShowHistory: () => void;
  onSelectConfig: (absolutePath: string) => void;
}

export function TargetHeader({
  icon: Icon,
  label,
  config,
  configs,
  workingDirectory,
  dirty,
  rawOpen,
  onAdd,
  onToggleRaw,
  onShowHistory,
  onSelectConfig,
}: TargetHeaderProps) {
  const { addToast } = useToast();

  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(config.absolutePath);
      addToast('success', 'Path copied to clipboard');
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to copy path to clipboard');
    }
  };

  return (
    <div className="sticky top-0 z-10 border-b border-border bg-bg/95 backdrop-blur-sm">
      <div className="px-6 pt-5 pb-4 flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-md border border-border bg-surface-2 flex items-center justify-center flex-shrink-0">
            <Icon className="w-4 h-4 text-fg" strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-fg truncate">{label}</h2>
            <button
              onClick={copyPath}
              className="group mt-0.5 flex items-center gap-1.5 max-w-full text-xs text-fg-2 hover:text-fg font-mono"
              title="Copy path"
            >
              <span className="truncate">{displayPath(config.absolutePath)}</span>
              <Copy className="w-3 h-3 flex-shrink-0 opacity-0 group-hover:opacity-100" />
            </button>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-3">
              <span className="badge">{config.format.toUpperCase()}</span>
              <span className="badge">{config.scope}</span>
              <span>{formatBytes(config.sizeBytes)}</span>
              <span>·</span>
              <span>updated {relativeTime(config.lastModified)}</span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
          {dirty ? <span className="badge">Unsaved changes</span> : null}
          <button
            onClick={onAdd}
            disabled={!config.canAddServers}
            className="btn-primary"
            title={
              config.canAddServers
                ? 'Add server'
                : 'aidit cannot add servers to this file; use the raw editor'
            }
          >
            <Plus className="w-3.5 h-3.5" />
            Add server
          </button>
          <button
            onClick={onToggleRaw}
            className={rawOpen ? 'btn-secondary bg-surface-3' : 'btn-secondary'}
          >
            <FileJson className="w-3.5 h-3.5" />
            {rawOpen ? 'Close editor' : `Raw ${config.format.toUpperCase()}`}
          </button>
          <button
            onClick={onShowHistory}
            className="btn-icon"
            title="Change history"
            aria-label="Change history"
          >
            <History className="w-4 h-4" />
          </button>
        </div>
      </div>

      {configs.length > 1 ? (
        <div className="px-6 flex items-center gap-1 overflow-x-auto">
          {configs.map((item) => (
            <button
              key={item.absolutePath}
              onClick={() => onSelectConfig(item.absolutePath)}
              className={`tab whitespace-nowrap ${
                item.absolutePath === config.absolutePath ? 'tab-active' : ''
              }`}
              title={item.absolutePath}
            >
              {item.scope === 'project' ? 'Project' : 'Global'} ·{' '}
              {item.scope === 'project' && item.absolutePath.startsWith(`${workingDirectory}/`)
                ? item.absolutePath.slice(workingDirectory.length + 1)
                : displayPath(item.absolutePath)}
              <span className="ml-1.5 text-fg-3 text-[11px]">{item.mcpServers.length}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
