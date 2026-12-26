import { AlertTriangle } from 'lucide-react';
import type { HistoryBlocker } from '../../../../shared/history.js';
import { displayPath } from '../../lib/paths';

/** Why nothing will be written, file by file. */
export function BlockerList({ blockers }: { blockers: HistoryBlocker[] }) {
  if (blockers.length === 0) return null;
  return (
    <div role="alert" className="card flex items-start gap-2 border-border-strong p-3 text-xs">
      <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-fg" />
      <div className="min-w-0">
        <p className="font-medium text-fg">No file will be changed, because:</p>
        <ul className="mt-1 space-y-1 text-fg-2">
          {blockers.map((blocker, index) => (
            <li key={index}>
              {blocker.path ? (
                <span className="break-all font-mono">{displayPath(blocker.path)}: </span>
              ) : null}
              {blocker.message}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
