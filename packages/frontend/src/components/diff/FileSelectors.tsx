import { ArrowRightLeft } from 'lucide-react';
import type { FileOption } from '../../lib/compare';

interface FileSelectorsProps {
  fileOptions: FileOption[];
  sourceFileKey: string;
  targetFileKey: string;
  onSourceChange: (key: string) => void;
  onTargetChange: (key: string) => void;
}

export function FileSelectors({
  fileOptions,
  sourceFileKey,
  targetFileKey,
  onSourceChange,
  onTargetChange,
}: FileSelectorsProps) {
  return (
    <div className="card p-5 flex flex-col md:flex-row items-stretch md:items-end gap-3">
      <div className="flex-1 min-w-0">
        <label className="label">Source file</label>
        <select
          className="select"
          value={sourceFileKey}
          onChange={(e) => onSourceChange(e.target.value)}
        >
          <option value="">Select a source config file…</option>
          {fileOptions.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label} ({option.config.mcpServers.length} servers)
            </option>
          ))}
        </select>
      </div>

      <div className="hidden md:flex items-center justify-center w-10 h-10 text-fg-2 self-end mb-0.5">
        <ArrowRightLeft className="w-4 h-4" />
      </div>

      <div className="flex-1 min-w-0">
        <label className="label">Target file</label>
        <select
          className="select"
          value={targetFileKey}
          onChange={(e) => onTargetChange(e.target.value)}
        >
          <option value="">Select a target config file…</option>
          {fileOptions
            .filter((option) => option.key !== sourceFileKey)
            .map((option) => (
              <option key={option.key} value={option.key}>
                {option.label} ({option.config.mcpServers.length} servers)
              </option>
            ))}
        </select>
      </div>
    </div>
  );
}
