import { useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import type { PortableSourceServer } from '../../lib/targetConfigs';
import { getServerBadgeLabel, getServerPreviewText } from '../../lib/mcpPresentation';
import { displayPath } from '../../lib/paths';

interface SourceServerPickerProps {
  sources: PortableSourceServer[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  title?: string;
  emptyMessage?: string;
  disabled?: boolean;
}

export function SourceServerPicker({
  sources,
  selected,
  onChange,
  title = 'Source servers',
  emptyMessage = 'No portable servers were found in the scanned config files.',
  disabled = false,
}: SourceServerPickerProps) {
  const [query, setQuery] = useState('');

  const sourceKeys = useMemo(() => new Set(sources.map((source) => source.key)), [sources]);
  const selectedCount = sources.filter((source) => selected.has(source.key)).length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sources;
    return sources.filter((source) =>
      [
        source.server.name,
        source.server.transport,
        source.server.command ?? '',
        source.server.url ?? '',
        ...(source.server.args ?? []),
        source.config.label,
        source.config.absolutePath,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [sources, query]);

  function toggle(key: string) {
    if (disabled || !sourceKeys.has(key)) return;
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onChange(next);
  }

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-border bg-surface-2">
        <div>
          <h3 className="heading-section">{title}</h3>
          <p className="text-xs text-fg-2">
            {selectedCount} of {sources.length} server{sources.length === 1 ? '' : 's'} selected
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChange(new Set(sourceKeys))}
            disabled={disabled || sources.length === 0}
            className="btn-secondary btn-sm"
          >
            <Check className="w-3 h-3" />
            Select all
          </button>
          <button
            type="button"
            onClick={() => onChange(new Set())}
            disabled={disabled || selectedCount === 0}
            className="btn-ghost btn-sm"
          >
            <X className="w-3 h-3" />
            Clear
          </button>
        </div>
      </div>

      {sources.length > 5 ? (
        <div className="p-3 border-b border-border">
          <label className="relative block">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter servers…"
              className="input h-8 pl-8"
            />
          </label>
        </div>
      ) : null}

      {sources.length === 0 ? (
        <p className="px-4 py-6 text-sm text-fg-2">{emptyMessage}</p>
      ) : filtered.length === 0 ? (
        <p className="px-4 py-6 text-sm text-fg-2">No servers match “{query}”.</p>
      ) : (
        <div className="max-h-72 overflow-y-auto divide-y divide-border">
          {filtered.map((source) => {
            const checked = selected.has(source.key);
            return (
              <label
                key={source.key}
                className={`flex items-start gap-3 px-4 py-2.5 transition-colors ${
                  disabled ? 'opacity-60' : 'cursor-pointer hover:bg-hover'
                }`}
                title={`${source.config.absolutePath} — ${getServerPreviewText(source.server)}`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => toggle(source.key)}
                  className="mt-0.5 h-3.5 w-3.5 accent-[var(--fg)]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-medium text-fg truncate">
                      {source.server.name}
                    </span>
                    <span className="badge">{getServerBadgeLabel(source.server)}</span>
                    {!source.server.enabled ? (
                      <span className="badge-outline">disabled</span>
                    ) : null}
                    {source.server.env && Object.keys(source.server.env).length > 0 ? (
                      <span className="badge-outline">
                        {Object.keys(source.server.env).length} env
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 font-mono text-xs text-fg-2 truncate">
                    {getServerPreviewText(source.server)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-fg-3 truncate">
                    {source.config.label} · {displayPath(source.config.absolutePath)}
                  </p>
                </div>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
