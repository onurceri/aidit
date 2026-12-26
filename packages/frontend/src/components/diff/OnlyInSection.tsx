import { ArrowRight, Loader } from 'lucide-react';
import {
  canCopyServerToConfig,
  copyBlockReason,
  getCopyLosses,
  type ComparedServer,
  type FileOption,
} from '../../lib/compare';
import { CompareSection } from './CompareSection';
import { ServerSummary } from './ServerSummary';

interface OnlyInSectionProps {
  rows: ComparedServer[];
  side: 'left' | 'right';
  fromName: string;
  toName: string;
  to: FileOption;
  busy: boolean;
  copyingServer: string | null;
  errors: Map<string, string>;
  onCopy: (row: ComparedServer) => void;
  /** Gets the names that copy without losing anything. */
  onCopyAll: (names: string[]) => void;
}

/** Servers that exist in one file and can be copied to the other. */
export function OnlyInSection({
  rows,
  side,
  fromName,
  toName,
  to,
  busy,
  copyingServer,
  errors,
  onCopy,
  onCopyAll,
}: OnlyInSectionProps) {
  if (rows.length === 0) return null;

  const items = rows.map((row) => {
    const server = row[side]!;
    return {
      row,
      server,
      canCopy: canCopyServerToConfig(to.config, server),
      losses: getCopyLosses(server, to.config),
    };
  });
  const lossless = items.filter((item) => item.canCopy && item.losses.length === 0);

  return (
    <CompareSection
      title={`Only in ${fromName}`}
      count={rows.length}
      action={
        lossless.length > 1 ? (
          <button
            type="button"
            onClick={() => onCopyAll(lossless.map((item) => item.row.name))}
            disabled={busy}
            className="btn-primary btn-sm"
          >
            {lossless.length === rows.length
              ? `Copy all to ${toName}`
              : `Copy ${lossless.length} of ${rows.length} to ${toName}`}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        ) : null
      }
    >
      {items.map(({ row, server, canCopy, losses }) => (
        <ServerSummary
          key={row.name}
          server={server}
          error={errors.get(row.name)}
          note={
            !canCopy
              ? `Can't be copied: ${copyBlockReason(to.config, server) ?? 'unsupported'}.`
              : losses.length > 0
                ? `Copying loses: ${losses.join(', ')}`
                : undefined
          }
        >
          {canCopy ? (
            <button
              type="button"
              onClick={() => onCopy(row)}
              disabled={busy}
              className="btn-secondary btn-sm"
              aria-label={`Copy ${row.name} to ${toName}`}
            >
              {copyingServer === row.name ? <Loader className="h-3.5 w-3.5 animate-spin" /> : null}
              Copy to {toName}
            </button>
          ) : null}
        </ServerSummary>
      ))}
    </CompareSection>
  );
}
