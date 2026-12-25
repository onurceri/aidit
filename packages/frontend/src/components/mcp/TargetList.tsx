import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { ChevronRight, FolderGit2, Search } from 'lucide-react';
import { getAgentIcon } from '../../lib/icons';
import type { PickerTarget } from '../../lib/mcpTargets';

function TargetRow({ target }: { target: PickerTarget }) {
  const Icon = target.isProject ? FolderGit2 : getAgentIcon(target.id);
  return (
    <NavLink
      to={`/mcp/${target.id}`}
      className={({ isActive }) => `list-row ${isActive ? 'list-row-active' : ''}`}
    >
      {({ isActive }) => (
        <>
          <Icon
            className={`h-4 w-4 flex-shrink-0 ${isActive ? 'text-fg' : 'text-fg-2'}`}
            strokeWidth={1.75}
          />
          <span
            className={`flex-1 truncate text-sm ${isActive ? 'text-fg font-medium' : 'text-fg-2'}`}
          >
            {target.label}
          </span>
          {target.status !== 'config-missing' ? (
            <span className="text-[11px] tabular-nums text-fg-3">{target.serverCount}</span>
          ) : null}
        </>
      )}
    </NavLink>
  );
}

export function TargetList({ targets }: { targets: PickerTarget[] }) {
  const [query, setQuery] = useState('');
  const [showMissing, setShowMissing] = useState(false);

  const q = query.trim().toLowerCase();
  const visible = q ? targets.filter((t) => t.label.toLowerCase().includes(q)) : targets;
  const configured = visible.filter((t) => t.status === 'has-servers');
  const empty = visible.filter((t) => t.status === 'empty-config');
  const missing = visible.filter((t) => t.status === 'config-missing');
  const missingOpen = showMissing || (q.length > 0 && missing.length > 0);

  return (
    <>
      <div className="p-3 border-b border-border">
        <label className="relative block">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter agents…"
            className="input h-8 pl-8"
          />
        </label>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3">
        {configured.length > 0 ? (
          <>
            <div className="section-label">
              <span>With servers</span>
              <span>{configured.length}</span>
            </div>
            {configured.map((t) => (
              <TargetRow key={t.id} target={t} />
            ))}
          </>
        ) : null}
        {empty.length > 0 ? (
          <>
            <div className="section-label">
              <span>No servers yet</span>
              <span>{empty.length}</span>
            </div>
            {empty.map((t) => (
              <TargetRow key={t.id} target={t} />
            ))}
          </>
        ) : null}
        {missing.length > 0 ? (
          <>
            <button
              type="button"
              onClick={() => setShowMissing((v) => !v)}
              className="section-label w-full hover:text-fg-2 transition-colors"
              aria-expanded={missingOpen}
            >
              <span className="flex items-center gap-1">
                <ChevronRight
                  className={`w-3 h-3 transition-transform ${missingOpen ? 'rotate-90' : ''}`}
                />
                No MCP config
              </span>
              <span>{missing.length}</span>
            </button>
            {missingOpen ? missing.map((t) => <TargetRow key={t.id} target={t} />) : null}
          </>
        ) : null}
        {visible.length === 0 ? (
          <p className="px-2.5 py-6 text-xs text-fg-3">No agents match “{query}”.</p>
        ) : null}
      </div>
    </>
  );
}
