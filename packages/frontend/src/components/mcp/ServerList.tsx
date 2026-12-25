import { useState } from 'react';
import { Plug, Plus, Search } from 'lucide-react';
import type { ConfigResult, McpServer } from '../../api/client';
import { EmptyState } from '../Layout';
import { ServerRow } from './ServerRow';

interface ServerListProps {
  config: ConfigResult;
  togglingServer: string | null;
  onAdd: () => void;
  onEdit: (server: McpServer) => void;
  onToggle: (server: McpServer) => void;
  onDelete: (server: McpServer) => void;
}

/** The servers of one config file. */
export function ServerList({
  config,
  togglingServer,
  onAdd,
  onEdit,
  onToggle,
  onDelete,
}: ServerListProps) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const servers = config.mcpServers;

  if (servers.length === 0) {
    return (
      <div className="card">
        <EmptyState
          icon={Plug}
          title="No MCP servers yet"
          action={
            config.canAddServers ? (
              <button onClick={onAdd} className="btn-primary">
                <Plus className="w-3.5 h-3.5" />
                Add the first server
              </button>
            ) : null
          }
        >
          This file exists but doesn&apos;t define any servers.
        </EmptyState>
      </div>
    );
  }

  const normalized = query.trim().toLowerCase();
  const filtered = normalized
    ? servers.filter((server) =>
        [
          server.name,
          server.transport,
          server.command ?? '',
          server.url ?? '',
          config.absolutePath,
          config.scope,
        ]
          .join(' ')
          .toLowerCase()
          .includes(normalized),
      )
    : servers;

  return (
    <div className="card overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 h-11 border-b border-border bg-surface-2">
        <span className="text-xs text-fg-2">
          <span className="text-fg font-medium tabular-nums">{filtered.length}</span> of{' '}
          {servers.length} servers · {servers.filter((s) => s.enabled).length} enabled
        </span>
        {servers.length > 5 ? (
          <label className="relative block w-56">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter servers…"
              className="input h-7 pl-7 text-xs"
            />
          </label>
        ) : null}
      </div>
      {filtered.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-fg-2">No servers match “{query}”.</p>
      ) : (
        <div className="divide-y divide-border">
          {filtered.map((server) => (
            <ServerRow
              key={server.name}
              server={server}
              isSelected={selected === server.name}
              onSelect={() => setSelected(server.name)}
              hasParseError={!!config.parseError}
              onEdit={() => onEdit(server)}
              onToggleEnabled={() => onToggle(server)}
              onDelete={() => onDelete(server)}
              toggling={togglingServer === server.name}
            />
          ))}
        </div>
      )}
    </div>
  );
}
