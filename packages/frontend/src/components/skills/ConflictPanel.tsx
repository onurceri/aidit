import { AlertTriangle, Loader } from 'lucide-react';
import { TextDiff } from '../TextDiff';
import type { ConflictCurrent } from '../../lib/skills';

export interface ConflictState {
  message: string;
  current: ConflictCurrent;
}

interface ConflictPanelProps {
  conflict: ConflictState;
  /** The unsaved text, compared with what is on disk now. */
  mine: string;
  readOnly: boolean;
  saving: boolean;
  onUseDisk: () => void;
  onOverwrite: () => void;
}

export function ConflictPanel({
  conflict,
  mine,
  readOnly,
  saving,
  onUseDisk,
  onOverwrite,
}: ConflictPanelProps) {
  const deleted = conflict.current.exists === false;
  return (
    <div className="mt-2 card p-3 border-border-strong space-y-2" role="alert">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 flex-shrink-0 text-fg-2 mt-0.5" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-fg">
            {deleted ? 'This file was deleted on disk' : 'This file changed on disk'}
          </p>
          <p className="text-xs text-fg-2 mt-0.5">{conflict.message}</p>
        </div>
      </div>
      {!deleted ? (
        <div className="card max-h-64 overflow-auto">
          <TextDiff
            oldText={conflict.current.content}
            newText={mine}
            oldLabel="On disk now"
            newLabel="Your text"
          />
        </div>
      ) : null}
      <div className="flex items-center gap-1.5 justify-end">
        {!deleted ? (
          <button type="button" onClick={onUseDisk} className="btn-secondary btn-sm">
            Load disk version
          </button>
        ) : null}
        {!readOnly ? (
          <button
            type="button"
            onClick={onOverwrite}
            disabled={saving}
            className="btn-primary btn-sm"
          >
            {saving ? <Loader className="w-3 h-3 animate-spin" /> : null}
            {deleted ? 'Recreate with mine' : 'Overwrite with mine'}
          </button>
        ) : null}
      </div>
    </div>
  );
}
