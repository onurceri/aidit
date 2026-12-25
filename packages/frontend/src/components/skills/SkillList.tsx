import {
  BookOpen,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  FolderGit2,
  Globe,
  History,
  Loader,
  PenLine,
  Plus,
  Search,
} from 'lucide-react';
import type { SkillFile } from '../../api/client';
import { getAgentIcon } from '../../lib/icons';
import { displayPath } from '../../lib/paths';
import { groupTitle, type SkillGroup, type SkillScope } from '../../lib/skills';
import { useCollapsedGroups } from './useCollapsedGroups';

interface SkillListProps {
  scope: SkillScope;
  counts: Record<SkillScope, number>;
  query: string;
  /** All folders of the scope, used for the default collapse state. */
  groups: SkillGroup[];
  filtered: { group: SkillGroup; skills: SkillFile[] }[];
  activePath: string | null;
  openingPath: string | null;
  onScopeChange: (scope: SkillScope) => void;
  onQueryChange: (query: string) => void;
  onSelect: (skill: SkillFile) => void;
  onNew: (group: SkillGroup) => void;
  onCopy: (skill: SkillFile, group: SkillGroup) => void;
  onEdit: (skill: SkillFile, group: SkillGroup, backupsOpen: boolean) => void;
}

export function SkillList({
  scope,
  counts,
  query,
  groups,
  filtered,
  activePath,
  openingPath,
  onScopeChange,
  onQueryChange,
  onSelect,
  onNew,
  onCopy,
  onEdit,
}: SkillListProps) {
  const { isCollapsed, setCollapsed } = useCollapsedGroups(groups.map((g) => g.absolutePath));
  const searching = query.trim().length > 0;
  const allCollapsed =
    filtered.length > 0 && filtered.every((g) => isCollapsed(g.group.absolutePath));

  return (
    <>
      <div className="p-3 space-y-2 border-b border-border">
        <div className="segmented w-full">
          {(['global', 'project'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => onScopeChange(value)}
              aria-pressed={scope === value}
              className={`segment flex-1 justify-center ${scope === value ? 'segment-active' : ''}`}
            >
              {value === 'global' ? (
                <Globe className="w-3 h-3" />
              ) : (
                <FolderGit2 className="w-3 h-3" />
              )}
              {value === 'global' ? 'Global' : 'Project'}
              <span className="text-fg-3 tabular-nums">{counts[value]}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <label className="relative block flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
            <input
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="Filter skills…"
              aria-label="Filter skills"
              className="input h-8 pl-8"
            />
          </label>
          <button
            type="button"
            onClick={() =>
              setCollapsed(
                filtered.map((g) => g.group.absolutePath),
                !allCollapsed,
              )
            }
            disabled={filtered.length === 0 || searching}
            className="btn-icon flex-shrink-0"
            title={allCollapsed ? 'Expand all' : 'Collapse all'}
            aria-label={allCollapsed ? 'Expand all groups' : 'Collapse all groups'}
          >
            {allCollapsed ? (
              <ChevronsUpDown className="w-4 h-4" />
            ) : (
              <ChevronsDownUp className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3">
        {filtered.length === 0 ? (
          <p className="px-2.5 py-6 text-xs text-fg-3">
            {query
              ? `No skills match “${query}”.`
              : scope === 'project'
                ? 'No project skills in this directory.'
                : 'No global skills found.'}
          </p>
        ) : null}
        {filtered.map(({ group, skills }) => {
          const Icon = group.agentId ? getAgentIcon(group.agentId) : BookOpen;
          // While filtering, always show matches.
          const open = searching || !isCollapsed(group.absolutePath);
          return (
            <div key={group.absolutePath}>
              <div className="section-label section-label-sticky" title={group.absolutePath}>
                <button
                  type="button"
                  onClick={() => setCollapsed([group.absolutePath], open)}
                  disabled={searching}
                  aria-expanded={open}
                  className="flex flex-1 items-center gap-1.5 normal-case tracking-normal text-xs font-medium text-fg-2 hover:text-fg min-w-0 text-left disabled:opacity-100 disabled:cursor-default"
                >
                  <ChevronRight
                    className={`w-3 h-3 flex-shrink-0 text-fg-3 transition-transform ${open ? 'rotate-90' : ''}`}
                  />
                  <Icon className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={1.75} />
                  <span className="truncate">{groupTitle(group)}</span>
                </button>
                <span className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onNew(group)}
                    className="btn-icon w-5 h-5"
                    title={`New skill in ${displayPath(group.absolutePath)}`}
                    aria-label="New skill"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  {skills.length}
                </span>
              </div>
              {open
                ? skills.map((skill) => {
                    const active = skill.absolutePath === activePath;
                    const opening = openingPath === skill.absolutePath;
                    return (
                      <div
                        key={skill.absolutePath}
                        className={`list-row !items-start pr-1 ${active ? 'list-row-active' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelect(skill)}
                          className="flex-1 min-w-0 text-left !gap-0 flex flex-col"
                        >
                          <span
                            className={`w-full truncate text-sm ${active ? 'text-fg font-medium' : 'text-fg'}`}
                          >
                            {skill.name}
                          </span>
                          {skill.description ? (
                            <span className="w-full truncate text-xs text-fg-3">
                              {skill.description}
                            </span>
                          ) : null}
                        </button>
                        <span className="flex items-center gap-0.5 flex-shrink-0">
                          <button
                            type="button"
                            onClick={() => onCopy(skill, group)}
                            className="btn-icon w-5 h-5"
                            title="Copy to…"
                            aria-label="Copy skill"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onEdit(skill, group, false)}
                            disabled={opening}
                            className="btn-icon w-5 h-5"
                            title="Edit skill"
                            aria-label="Edit skill"
                          >
                            {opening ? (
                              <Loader className="w-3 h-3 animate-spin" />
                            ) : (
                              <PenLine className="w-3 h-3" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onEdit(skill, group, true)}
                            disabled={opening}
                            className="btn-icon w-5 h-5"
                            title="Backups and restore"
                            aria-label="Skill backups"
                          >
                            <History className="w-3 h-3" />
                          </button>
                        </span>
                      </div>
                    );
                  })
                : null}
            </div>
          );
        })}
      </div>
    </>
  );
}
