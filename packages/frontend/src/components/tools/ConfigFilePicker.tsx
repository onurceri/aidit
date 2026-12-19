import { useMemo, useState } from 'react';
import { FileJson, Search, Check, X } from 'lucide-react';
import type { TargetConfig } from '../../lib/targetConfigs';
import { displayPath } from '../../lib/paths';

interface ConfigFilePickerProps {
  configs: TargetConfig[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  disabled?: boolean;
  title?: string;
}

export function ConfigFilePicker({
  configs,
  selected,
  onChange,
  disabled = false,
  title = 'Target files',
}: ConfigFilePickerProps) {
  const [query, setQuery] = useState('');
  const addable = useMemo(() => configs.filter((config) => config.canAddServers), [configs]);
  const addableKeys = useMemo(() => new Set(addable.map((config) => config.key)), [addable]);
  const selectedCount = addable.filter((config) => selected.has(config.key)).length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return configs;
    return configs.filter((config) =>
      [config.label, config.absolutePath, config.scope, config.format]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [configs, query]);

  function toggle(key: string) {
    if (disabled || !addableKeys.has(key)) return;
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onChange(next);
  }

  function selectAll() {
    if (disabled) return;
    const next = new Set(selected);
    for (const key of addableKeys) next.add(key);
    onChange(next);
  }

  function clear() {
    if (disabled) return;
    onChange(new Set());
  }

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-border bg-surface-2">
        <div>
          <h3 className="heading-section">{title}</h3>
          <p className="text-xs text-fg-2">
            {selectedCount} of {addable.length} writable file{addable.length === 1 ? '' : 's'}{' '}
            selected
            {configs.length > addable.length
              ? ` · ${configs.length - addable.length} raw-only`
              : ''}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={selectAll}
            disabled={disabled || addable.length === 0}
            className="btn-secondary btn-sm"
          >
            <Check className="w-3 h-3" />
            Select all
          </button>
          <button
            type="button"
            onClick={clear}
            disabled={disabled || selectedCount === 0}
            className="btn-ghost btn-sm"
          >
            <X className="w-3 h-3" />
            Clear
          </button>
        </div>
      </div>

      {configs.length > 5 ? (
        <div className="p-3 border-b border-border">
          <label className="relative block">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter files by agent or path…"
              className="input h-8 pl-8"
            />
          </label>
        </div>
      ) : null}

      {configs.length === 0 ? (
        <p className="px-4 py-6 text-sm text-fg-2">
          No config files found yet. Add an agent or a custom path in Settings → Paths first.
        </p>
      ) : filtered.length === 0 ? (
        <p className="px-4 py-6 text-sm text-fg-2">No files match “{query}”.</p>
      ) : (
        <div className="max-h-72 overflow-y-auto divide-y divide-border">
          {filtered.map((config) => {
            const addableRow = config.canAddServers;
            const checked = selected.has(config.key);
            return (
              <label
                key={config.key}
                className={`flex items-start gap-3 px-4 py-2.5 transition-colors ${
                  addableRow && !disabled ? 'cursor-pointer hover:bg-hover' : 'opacity-60'
                }`}
                title={
                  addableRow
                    ? config.absolutePath
                    : 'aidit cannot edit this file structurally; use the raw editor'
                }
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled || !addableRow}
                  onChange={() => toggle(config.key)}
                  className="mt-0.5 h-3.5 w-3.5 accent-[var(--fg)]"
                />
                <FileJson className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-fg-3" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm text-fg truncate">{config.label}</span>
                    <span className="badge">{config.scope}</span>
                    <span className="badge">{config.format.toUpperCase()}</span>
                    {!addableRow ? <span className="badge-outline">raw only</span> : null}
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-fg-3 truncate">
                    {displayPath(config.absolutePath)}
                  </p>
                </div>
                <span className="text-[11px] tabular-nums text-fg-3 flex-shrink-0">
                  {config.servers.length} srv
                </span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
