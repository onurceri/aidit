import { FileText, FileWarning, Link2 } from 'lucide-react';
import type { InstructionFile } from '../../../../shared/instructions.js';
import {
  folderLabel,
  instructionFolders,
  instructionReaders,
  type InstructionFilter,
} from '../../lib/instructions';

interface InstructionListProps {
  files: InstructionFile[];
  filtered: InstructionFile[];
  filter: InstructionFilter;
  activeId: string | null;
  onFilter: (filter: InstructionFilter) => void;
  onSelect: (file: InstructionFile) => void;
}

export function InstructionList({
  files,
  filtered,
  filter,
  activeId,
  onFilter,
  onSelect,
}: InstructionListProps) {
  // Backend order is project first, then global, sorted by folder.
  const groups = new Map<string | null, InstructionFile[]>();
  for (const file of filtered) {
    const { folder } = file.locations[0];
    groups.set(folder, [...(groups.get(folder) ?? []), file]);
  }

  return (
    <>
      <div className="space-y-2 border-b border-border p-3">
        <div className="segmented w-full">
          {(['', 'project', 'global'] as const).map((scope) => (
            <button
              key={scope}
              type="button"
              onClick={() => onFilter({ ...filter, scope })}
              aria-pressed={filter.scope === scope}
              className={`segment flex-1 justify-center ${filter.scope === scope ? 'segment-active' : ''}`}
            >
              {scope === '' ? 'All' : scope === 'project' ? 'Project' : 'Global'}
            </button>
          ))}
        </div>
        <select
          aria-label="Filter by agent"
          className="select h-8 text-xs"
          value={filter.agentId}
          onChange={(e) =>
            onFilter({ ...filter, agentId: e.target.value as InstructionFilter['agentId'] })
          }
        >
          <option value="">Every tool</option>
          {instructionReaders(files).map((reader) => (
            <option key={reader.agentId} value={reader.agentId}>
              {reader.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by folder"
          className="select h-8 text-xs"
          value={filter.folder === null ? '*' : `/${filter.folder}`}
          onChange={(e) =>
            onFilter({
              ...filter,
              folder: e.target.value === '*' ? null : e.target.value.slice(1),
            })
          }
        >
          <option value="*">Every folder</option>
          {instructionFolders(files).map((folder) => (
            <option key={folder} value={`/${folder}`}>
              {folderLabel(folder)}
            </option>
          ))}
        </select>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {filtered.length === 0 ? (
          <p className="px-2.5 py-6 text-xs text-fg-3">
            {files.length === 0 ? 'No instruction files found.' : 'No files match these filters.'}
          </p>
        ) : null}
        {[...groups].map(([folder, items]) => (
          <div key={folder ?? '*'}>
            <div className="section-label section-label-sticky normal-case tracking-normal">
              <span className="truncate" title={folderLabel(folder)}>
                {folderLabel(folder)}
              </span>
            </div>
            {items.map((file) => {
              const active = file.id === activeId;
              const Icon = file.status === 'ok' ? FileText : FileWarning;
              return (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => onSelect(file)}
                  aria-current={active}
                  className={`list-row w-full text-left ${active ? 'list-row-active' : ''}`}
                >
                  <Icon className="h-3.5 w-3.5 flex-shrink-0 text-fg-3" />
                  <span className="min-w-0 flex-1 truncate text-sm text-fg">
                    {file.locations[0].fileName}
                  </span>
                  {file.locations.some((location) => location.isLink) ? (
                    <Link2 className="h-3 w-3 flex-shrink-0 text-fg-3" aria-label="Linked" />
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </>
  );
}
