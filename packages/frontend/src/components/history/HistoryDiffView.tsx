import type { HistoryContent } from '../../../../shared/history.js';
import { contentText, hiddenReason, versionText } from '../../lib/history';
import { TextDiff } from '../TextDiff';

interface HistoryDiffViewProps {
  before: HistoryContent;
  after: HistoryContent;
  beforeLabel: string;
  afterLabel: string;
  hiddenDifference: boolean;
}

/** Two versions, already redacted by the backend. Falls back to size and permissions. */
export function HistoryDiffView({
  before,
  after,
  beforeLabel,
  afterLabel,
  hiddenDifference,
}: HistoryDiffViewProps) {
  const [oldText, newText] = [contentText(before), contentText(after)];
  const reason = hiddenReason(before) ?? hiddenReason(after);
  const comparable = oldText !== null && newText !== null;
  return (
    <div className="space-y-2">
      <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
        {[
          { label: beforeLabel, version: before },
          { label: afterLabel, version: after },
        ].map(({ label, version }) => (
          <div key={label} className="flex gap-2">
            <dt className="text-fg-3">{label}:</dt>
            <dd className="text-fg-2">{versionText(version)}</dd>
          </div>
        ))}
      </dl>
      {comparable && oldText !== newText ? (
        <div className="card overflow-x-auto">
          <TextDiff
            oldText={oldText}
            newText={newText}
            oldLabel={beforeLabel}
            newLabel={afterLabel}
          />
        </div>
      ) : null}
      {reason ? <p className="helper">{reason}</p> : null}
      {hiddenDifference && comparable ? (
        <p className="helper">
          These versions differ in a part that is not shown here, such as settings outside the MCP
          servers.
        </p>
      ) : null}
    </div>
  );
}
