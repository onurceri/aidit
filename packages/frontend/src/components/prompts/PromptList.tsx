import { BookOpen, FileText, FileWarning, Globe, Link2, Terminal } from 'lucide-react';
import type { CommandEntry, LibraryPrompt } from '../../../../shared/prompts.js';
import { TOOL_LABELS, type ScopeFilter } from '../../lib/prompts';

export type PromptView = 'library' | 'commands';
export type PromptItem = LibraryPrompt | CommandEntry;

export const isCommand = (item: PromptItem): item is CommandEntry => 'invocation' in item;

interface PromptListProps {
  view: PromptView;
  items: PromptItem[];
  counts: Record<PromptView, number>;
  query: string;
  scope: ScopeFilter;
  activeId: string | null;
  onView: (view: PromptView) => void;
  onQuery: (query: string) => void;
  onScope: (scope: ScopeFilter) => void;
  onSelect: (item: PromptItem) => void;
}

export function PromptList(props: PromptListProps) {
  const { view, items, counts, query, scope, activeId } = props;
  return (
    <>
      <div className="space-y-2 border-b border-border p-3">
        <div className="segmented w-full">
          {(['library', 'commands'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => props.onView(value)}
              aria-pressed={view === value}
              className={`segment flex-1 justify-center ${view === value ? 'segment-active' : ''}`}
            >
              {value === 'library' ? 'Library' : 'Commands'}
              <span className="text-fg-3 tabular-nums">{counts[value]}</span>
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label={view === 'library' ? 'Search prompts' : 'Search commands'}
          placeholder="Search…"
          value={query}
          onChange={(e) => props.onQuery(e.target.value)}
          className="input h-8 w-full text-xs"
        />
        <select
          aria-label="Filter by scope"
          className="select h-8 text-xs"
          value={scope}
          onChange={(e) => props.onScope(e.target.value as ScopeFilter)}
        >
          <option value="">Global and project</option>
          <option value="global">Global</option>
          <option value="project">Project</option>
        </select>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {items.length === 0 ? (
          <p className="px-2.5 py-6 text-xs text-fg-3">
            {counts[view] > 0
              ? 'Nothing matches this search.'
              : view === 'library'
                ? 'No prompts yet.'
                : 'No commands found.'}
          </p>
        ) : null}
        {items.map((item) => {
          const active = item.id === activeId;
          const command = isCommand(item);
          const Icon = item.problem
            ? FileWarning
            : !command
              ? FileText
              : item.source === 'skill'
                ? BookOpen
                : Terminal;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => props.onSelect(item)}
              aria-current={active}
              className={`list-row w-full text-left ${active ? 'list-row-active' : ''}`}
            >
              <Icon className="h-3.5 w-3.5 flex-shrink-0 text-fg-3" />
              <span className="min-w-0 flex-1">
                <span
                  className={`block truncate text-fg ${command ? 'font-mono text-xs' : 'text-sm'}`}
                >
                  {command ? item.invocation : item.title}
                </span>
                <span className="block truncate text-xs text-fg-3">
                  {command
                    ? `${TOOL_LABELS[item.tool]} ${item.source}, ${item.scope}`
                    : `${item.fileName}, ${item.scope}`}
                </span>
              </span>
              {command && item.isLink ? (
                <Link2 className="h-3 w-3 flex-shrink-0 text-fg-3" aria-label="Linked" />
              ) : null}
              {item.scope === 'global' ? (
                <Globe className="h-3 w-3 flex-shrink-0 text-fg-3" aria-label="Global" />
              ) : null}
            </button>
          );
        })}
      </div>
    </>
  );
}
