import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Loader, RotateCcw } from 'lucide-react';
import type { BackupsApi, SkillBackup } from '../../lib/skillsApi';
import { describeSkillError, formatSize } from '../../lib/skills';
import { relativeTime } from '../../lib/time';

interface BackupsPanelProps {
  api: BackupsApi;
  filePath: string;
  readOnly: boolean;
  restoring: string | null;
  restoreError: string | null;
  /** Bumped after a restore, which creates a new backup. */
  revision: number;
  onRestore: (filename: string) => void;
}

export function BackupsPanel({
  api,
  filePath,
  readOnly,
  restoring,
  restoreError,
  revision,
  onRestore,
}: BackupsPanelProps) {
  const [backups, setBackups] = useState<SkillBackup[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ filename: string; content: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setBackups(await api.listBackups(filePath));
    } catch (err) {
      setError(describeSkillError(err, 'Failed to load backups'));
    } finally {
      setLoading(false);
    }
  }, [api, filePath]);

  useEffect(() => {
    void load();
  }, [load, revision]);

  const togglePreview = async (filename: string) => {
    if (preview?.filename === filename) {
      setPreview(null);
      return;
    }
    try {
      setPreview({ filename, content: await api.readBackup(filePath, filename) });
    } catch (err) {
      setError(describeSkillError(err, 'Failed to load backup'));
    }
  };

  const shownError = restoreError ?? error;

  return (
    <div className="mt-3 card p-3 border-border-strong space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-fg">Backups</span>
        <button type="button" onClick={load} className="btn-ghost btn-sm" disabled={loading}>
          {loading ? <Loader className="w-3 h-3 animate-spin" /> : 'Refresh'}
        </button>
      </div>
      {shownError ? <p className="text-xs text-fg-2">{shownError}</p> : null}
      {!loading && backups.length === 0 && !shownError ? (
        <p className="text-xs text-fg-3">No backups yet for this file.</p>
      ) : null}
      <div className="max-h-48 overflow-y-auto space-y-1">
        {backups.map((backup) => {
          const open = preview?.filename === backup.filename;
          return (
            <div key={backup.filename} className="rounded border border-border bg-surface-2">
              <div className="flex items-center gap-2 px-2 py-1.5">
                <button
                  type="button"
                  onClick={() => togglePreview(backup.filename)}
                  aria-expanded={open}
                  className="flex flex-1 items-center gap-1.5 text-left text-xs text-fg-2 hover:text-fg min-w-0"
                >
                  {open ? (
                    <ChevronDown className="w-3 h-3 flex-shrink-0" />
                  ) : (
                    <ChevronRight className="w-3 h-3 flex-shrink-0" />
                  )}
                  <span className="truncate">{relativeTime(backup.createdAt)}</span>
                  <span className="text-fg-3 flex-shrink-0">{formatSize(backup.sizeBytes)}</span>
                </button>
                {!readOnly ? (
                  <button
                    type="button"
                    onClick={() => onRestore(backup.filename)}
                    disabled={restoring !== null}
                    className="btn-secondary btn-sm"
                  >
                    {restoring === backup.filename ? (
                      <Loader className="w-3 h-3 animate-spin" />
                    ) : (
                      <RotateCcw className="w-3 h-3" />
                    )}
                    Restore
                  </button>
                ) : null}
              </div>
              {open && preview ? (
                <pre className="max-h-32 overflow-auto border-t border-border px-2 py-1.5 font-mono text-[11px] text-fg whitespace-pre-wrap">
                  {preview.content}
                </pre>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
