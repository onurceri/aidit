import { useId, useState } from 'react';
import { ChevronDown, ChevronRight, Loader } from 'lucide-react';
import {
  copyBlockReason,
  differingFields,
  getCopyLosses,
  type ComparedServer,
  type FileOption,
} from '../../lib/compare';
import { DiffView } from '../DiffView';
import { ServerSummary } from './ServerSummary';

interface DifferentRowProps {
  row: ComparedServer;
  left: FileOption;
  right: FileOption;
  leftName: string;
  rightName: string;
  busy: boolean;
  copying: boolean;
  error: string | undefined;
  onCopy: (from: 'left' | 'right') => void;
}

/** A server both files define differently; expands to the diff and both overwrites. */
export function DifferentRow({
  row,
  left,
  right,
  leftName,
  rightName,
  busy,
  copying,
  error,
  onCopy,
}: DifferentRowProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (!row.left || !row.right) return null;

  const Chevron = open ? ChevronDown : ChevronRight;
  const directions = [
    { from: 'left' as const, server: row.left, to: right, toName: rightName, fromName: leftName },
    { from: 'right' as const, server: row.right, to: left, toName: leftName, fromName: rightName },
  ].map((item) => ({
    ...item,
    blocked: copyBlockReason(item.to.config, item.server),
    losses: getCopyLosses(item.server, item.to.config),
  }));
  const overwrites = directions.filter((item) => !item.blocked);
  const blocked = directions.filter((item) => item.blocked);
  const lossy = overwrites.filter((item) => item.losses.length > 0);

  return (
    <div>
      <ServerSummary
        server={row.left}
        detail={`Different ${differingFields(row.left, row.right).join(', ')}`}
        error={error}
      >
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={`${open ? 'Hide' : 'Show'} differences in ${row.name}`}
          className="btn-secondary btn-sm"
        >
          {copying ? (
            <Loader className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Chevron className="h-3.5 w-3.5" />
          )}
          {open ? 'Hide' : 'Show'} differences
        </button>
      </ServerSummary>

      {open ? (
        <div id={panelId} className="border-t border-border bg-surface-2 p-4">
          <div className="card overflow-hidden">
            <DiffView
              oldJson={row.left.raw as Record<string, unknown>}
              newJson={row.right.raw as Record<string, unknown>}
              oldLabel={leftName}
              newLabel={rightName}
            />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            {blocked.length > 0 ? (
              <p className="mr-auto text-xs text-fg-2">
                {blocked.map((item) => `Can't copy to ${item.toName}: ${item.blocked}`).join('. ')}
              </p>
            ) : null}
            {lossy.length > 0 ? (
              <p className="mr-auto text-xs text-fg-2">
                {lossy
                  .map((item) => `${item.toName} can't keep: ${item.losses.join(', ')}`)
                  .join('. ')}
              </p>
            ) : null}
            {overwrites.map(({ from, fromName }) => (
              <button
                key={from}
                type="button"
                onClick={() => onCopy(from)}
                disabled={busy}
                className="btn-secondary btn-sm"
              >
                Use {fromName} version…
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
