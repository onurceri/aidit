import { useId } from 'react';
import { ArrowRightLeft, ChevronDown, FileCode } from 'lucide-react';
import type { FileOption } from '../../lib/compare';
import { getAgentIcon } from '../../lib/icons';

type UnavailableAgent = { label: string; reason: string };

interface FileSelectProps {
  label: string;
  options: FileOption[];
  unavailable: UnavailableAgent[];
  value: string;
  onChange: (key: string) => void;
}

function FileSelect({ label, options, unavailable, value, onChange }: FileSelectProps) {
  const id = useId();
  const selected = options.find((option) => option.key === value);
  const Icon = selected?.agentId ? getAgentIcon(selected.agentId) : FileCode;

  return (
    <div className="flex-1 min-w-0">
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="relative">
        <Icon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-2" />
        <select
          id={id}
          className="select h-10 appearance-none truncate pl-9 pr-9"
          value={value}
          title={selected?.config.absolutePath}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Choose a config file…</option>
          {options.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label} ({option.config.mcpServers.length})
            </option>
          ))}
          {unavailable.length > 0 ? (
            <optgroup label="Not available">
              {unavailable.map((agent) => (
                <option key={agent.label} disabled>
                  {agent.label}: {agent.reason}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-2" />
      </div>
    </div>
  );
}

interface FileSelectorsProps {
  fileOptions: FileOption[];
  unavailable: UnavailableAgent[];
  leftKey: string;
  rightKey: string;
  onChange: (leftKey: string, rightKey: string) => void;
}

/** Picks the two files. Choosing the file already on the other side swaps them. */
export function FileSelectors({
  fileOptions,
  unavailable,
  leftKey,
  rightKey,
  onChange,
}: FileSelectorsProps) {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-end">
      <FileSelect
        label="Compare"
        options={fileOptions}
        unavailable={unavailable}
        value={leftKey}
        onChange={(key) => onChange(key, key && key === rightKey ? leftKey : rightKey)}
      />
      <button
        type="button"
        onClick={() => onChange(rightKey, leftKey)}
        disabled={!leftKey && !rightKey}
        className="btn-icon h-10 w-10 self-center md:self-auto"
        title="Swap files"
        aria-label="Swap files"
      >
        <ArrowRightLeft className="h-4 w-4" />
      </button>
      <FileSelect
        label="With"
        options={fileOptions}
        unavailable={unavailable}
        value={rightKey}
        onChange={(key) => onChange(key && key === leftKey ? rightKey : leftKey, key)}
      />
    </div>
  );
}
