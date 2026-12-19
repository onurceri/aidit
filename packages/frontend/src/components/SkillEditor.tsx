import { useCallback, useEffect, useState } from 'react';
import { MonacoEditor } from './MonacoEditor';
import {
  X,
  Save,
  Loader,
  History,
  RotateCcw,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { getAuthToken } from '../api/client';
import { relativeTime } from '../lib/time';
import { ConfirmModal } from './ConfirmModal';

export interface SkillSaveOptions {
  expectedLastModified?: string | null;
  expectedContentHash?: string | null;
  force?: boolean;
}

export interface SkillSaveResult {
  content?: string;
  lastModified?: string;
  contentHash?: string;
}

interface SkillEditorProps {
  filename: string;
  initialContent: string;
  onSave: (
    content: string,
    filename?: string,
    options?: SkillSaveOptions,
  ) => Promise<SkillSaveResult | void>;
  onClose: () => void;
  isNew?: boolean;
  skillsDir?: string;
  /** Absolute file path. When present, backups/restore are available. */
  filePath?: string;
  expectedLastModified?: string | null;
  expectedContentHash?: string | null;
  readOnly?: boolean;
  initialBackupsOpen?: boolean;
  onRestored?: (result: SkillSaveResult) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

interface SkillBackup {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

interface ConflictCurrent {
  path?: string;
  content: string;
  lastModified?: string | null;
  contentHash?: string | null;
}

interface ConflictState {
  message: string;
  current: ConflictCurrent;
}

class SkillApiError extends Error {
  status: number;
  current?: ConflictCurrent;

  constructor(status: number, message: string, current?: ConflictCurrent) {
    super(message);
    this.name = 'SkillApiError';
    this.status = status;
    this.current = current;
  }
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function isConflictError(
  err: unknown,
): err is { status: number; message: string; current: ConflictCurrent } {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { status?: unknown; current?: unknown };
  if (candidate.status !== 409 || !candidate.current || typeof candidate.current !== 'object') {
    return false;
  }
  return typeof (candidate.current as { content?: unknown }).content === 'string';
}

async function authFetch(url: string, options?: RequestInit): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(options?.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return fetch(url, { ...options, headers });
}

async function parseApiError(res: Response): Promise<SkillApiError> {
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const currentRaw = body.current;
  let current: ConflictCurrent | undefined;
  if (currentRaw && typeof currentRaw === 'object') {
    const cur = currentRaw as Record<string, unknown>;
    if (typeof cur.content === 'string') {
      current = {
        path: typeof cur.path === 'string' ? cur.path : undefined,
        content: cur.content,
        lastModified: typeof cur.lastModified === 'string' ? cur.lastModified : null,
        contentHash: typeof cur.contentHash === 'string' ? cur.contentHash : null,
      };
    }
  }
  return new SkillApiError(
    res.status,
    typeof body.message === 'string' ? body.message : res.statusText || 'Request failed',
    current,
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function SkillEditor({
  filename: initialFilename,
  initialContent,
  onSave,
  onClose,
  isNew = false,
  skillsDir,
  filePath,
  expectedLastModified,
  expectedContentHash,
  readOnly = false,
  initialBackupsOpen = false,
  onRestored,
  onDirtyChange,
}: SkillEditorProps) {
  const [content, setContent] = useState(initialContent);
  const [baselineContent, setBaselineContent] = useState(initialContent);
  const [filename, setFilename] = useState(initialFilename);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [baseLastModified, setBaseLastModified] = useState<string | null | undefined>(
    expectedLastModified,
  );
  const [baseContentHash, setBaseContentHash] = useState<string | null | undefined>(
    expectedContentHash,
  );

  const [showBackups, setShowBackups] = useState(initialBackupsOpen && Boolean(filePath));
  const [backups, setBackups] = useState<SkillBackup[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [backupsError, setBackupsError] = useState<string | null>(null);
  const [backupPreview, setBackupPreview] = useState<{ filename: string; content: string } | null>(
    null,
  );
  const [restoring, setRestoring] = useState<string | null>(null);

  const editorTheme = document.documentElement.dataset.theme === 'light' ? 'vs' : 'vs-dark';

  const dirty = content !== baselineContent || (isNew && filename !== initialFilename);

  useEffect(() => {
    setBaseLastModified(expectedLastModified);
    setBaseContentHash(expectedContentHash);
  }, [expectedLastModified, expectedContentHash]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    return () => onDirtyChange?.(false);
  }, [onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const requestClose = () => {
    if (saving) return;
    if (dirty) setConfirmClose(true);
    else onClose();
  };

  const loadBackups = useCallback(async () => {
    if (!filePath) return;
    setBackupsLoading(true);
    setBackupsError(null);
    try {
      const res = await authFetch(`/api/skills/backups?path=${encodeURIComponent(filePath)}`);
      if (!res.ok) throw await parseApiError(res);
      const data = (await res.json()) as { backups?: SkillBackup[] };
      setBackups(Array.isArray(data.backups) ? data.backups : []);
    } catch (err) {
      setBackupsError(errorMessage(err, 'Failed to load backups'));
    } finally {
      setBackupsLoading(false);
    }
  }, [filePath]);

  useEffect(() => {
    if (showBackups && filePath) loadBackups();
  }, [showBackups, filePath, loadBackups]);

  const performSave = async (force = false) => {
    if (!filename.trim()) {
      setError('Name is required');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const options: SkillSaveOptions = {};
      if (force) {
        options.force = true;
      } else {
        if (baseLastModified !== undefined) options.expectedLastModified = baseLastModified;
        if (baseContentHash !== undefined) options.expectedContentHash = baseContentHash;
      }
      const result = await onSave(content, isNew ? filename : undefined, options);
      if (result) {
        if (typeof result.lastModified === 'string') setBaseLastModified(result.lastModified);
        if (typeof result.contentHash === 'string') setBaseContentHash(result.contentHash);
        if (typeof result.content === 'string') {
          setContent(result.content);
          setBaselineContent(result.content);
        } else {
          setBaselineContent(content);
        }
      } else {
        setBaselineContent(content);
      }
      setConflict(null);
    } catch (err) {
      if (isConflictError(err)) {
        setConflict({ message: err.message, current: err.current });
      } else {
        setError(errorMessage(err, 'Failed to save file'));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSave = () => performSave(false);

  const handleUseDisk = () => {
    if (!conflict) return;
    setContent(conflict.current.content);
    setBaselineContent(conflict.current.content);
    if (conflict.current.lastModified !== undefined) {
      setBaseLastModified(conflict.current.lastModified);
    }
    if (conflict.current.contentHash !== undefined) {
      setBaseContentHash(conflict.current.contentHash);
    }
    setConflict(null);
    setError(null);
  };

  const handlePreviewBackup = async (backupFilename: string) => {
    if (!filePath) return;
    if (backupPreview?.filename === backupFilename) {
      setBackupPreview(null);
      return;
    }
    try {
      const res = await authFetch(
        `/api/skills/backups/content?path=${encodeURIComponent(filePath)}&filename=${encodeURIComponent(backupFilename)}`,
      );
      if (!res.ok) throw await parseApiError(res);
      const data = (await res.json()) as { content?: string };
      setBackupPreview({ filename: backupFilename, content: data.content ?? '' });
    } catch (err) {
      setBackupsError(errorMessage(err, 'Failed to load backup'));
    }
  };

  const handleRestore = async (backupFilename: string) => {
    if (!filePath) return;
    setRestoring(backupFilename);
    setBackupsError(null);
    try {
      const body: Record<string, unknown> = { path: filePath, filename: backupFilename };
      if (baseLastModified !== undefined) body.expectedLastModified = baseLastModified;
      if (baseContentHash !== undefined) body.expectedContentHash = baseContentHash;
      const res = await authFetch('/api/skills/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw await parseApiError(res);
      const result = (await res.json()) as SkillSaveResult;
      if (typeof result.content === 'string') {
        setContent(result.content);
        setBaselineContent(result.content);
      }
      if (typeof result.lastModified === 'string') setBaseLastModified(result.lastModified);
      if (typeof result.contentHash === 'string') setBaseContentHash(result.contentHash);
      setConflict(null);
      setError(null);
      onRestored?.(result);
      await loadBackups();
    } catch (err) {
      if (isConflictError(err)) {
        setConflict({ message: err.message, current: err.current });
      } else {
        setBackupsError(errorMessage(err, 'Failed to restore backup'));
      }
    } finally {
      setRestoring(null);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 pb-3 border-b border-border">
        <span className="text-sm font-medium text-fg">{isNew ? 'New skill' : 'Editing'}</span>
        {!isNew ? <span className="text-sm text-fg-2 truncate">{filename}</span> : null}
        <div className="ml-auto flex items-center gap-1">
          {filePath && !isNew ? (
            <button
              type="button"
              onClick={() => setShowBackups((open) => !open)}
              className="btn-secondary btn-sm"
              title="Backups and restore"
            >
              <History className="w-3.5 h-3.5" />
              History
            </button>
          ) : null}
          {!readOnly ? (
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="btn-primary btn-sm"
            >
              {saving ? (
                <Loader className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {saving ? 'Saving' : 'Save'}
            </button>
          ) : null}
          <button
            type="button"
            onClick={requestClose}
            disabled={saving}
            className="btn-icon"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {showBackups && filePath ? (
        <div className="mt-3 card p-3 border-border-strong space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-fg">Backups</span>
            <button
              type="button"
              onClick={loadBackups}
              className="btn-ghost btn-sm"
              disabled={backupsLoading}
            >
              {backupsLoading ? <Loader className="w-3 h-3 animate-spin" /> : 'Refresh'}
            </button>
          </div>
          {backupsError ? <p className="text-xs text-fg-2">{backupsError}</p> : null}
          {!backupsLoading && backups.length === 0 && !backupsError ? (
            <p className="text-xs text-fg-3">No backups yet for this file.</p>
          ) : null}
          <div className="max-h-48 overflow-y-auto space-y-1">
            {backups.map((backup) => {
              const previewOpen = backupPreview?.filename === backup.filename;
              return (
                <div key={backup.filename} className="rounded border border-border bg-surface-2">
                  <div className="flex items-center gap-2 px-2 py-1.5">
                    <button
                      type="button"
                      onClick={() => handlePreviewBackup(backup.filename)}
                      className="flex flex-1 items-center gap-1.5 text-left text-xs text-fg-2 hover:text-fg min-w-0"
                    >
                      {previewOpen ? (
                        <ChevronDown className="w-3 h-3 flex-shrink-0" />
                      ) : (
                        <ChevronRight className="w-3 h-3 flex-shrink-0" />
                      )}
                      <span className="truncate">{relativeTime(backup.createdAt)}</span>
                      <span className="text-fg-3 flex-shrink-0">
                        {formatSize(backup.sizeBytes)}
                      </span>
                    </button>
                    {!readOnly ? (
                      <button
                        type="button"
                        onClick={() => handleRestore(backup.filename)}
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
                  {previewOpen && backupPreview ? (
                    <pre className="max-h-32 overflow-auto border-t border-border px-2 py-1.5 font-mono text-[11px] text-fg whitespace-pre-wrap">
                      {backupPreview.content}
                    </pre>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {isNew ? (
        <div className="py-3 border-b border-border space-y-1.5">
          <div className="flex items-center gap-2">
            <label className="text-xs text-fg-2 flex-shrink-0">Name</label>
            <input
              type="text"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              placeholder="my-skill"
              className="input flex-1 text-xs"
              autoFocus
            />
          </div>
          {skillsDir ? (
            <p className="font-mono text-xs text-fg-3 truncate" title={skillsDir}>
              {skillsDir}/{filename.trim() || 'my-skill'}/SKILL.md
            </p>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div className="mt-2 card p-3 border-border-strong">
          <p className="text-xs text-fg">{error}</p>
        </div>
      ) : null}

      {conflict ? (
        <div className="mt-2 card p-3 border-border-strong space-y-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 text-fg-2 mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-fg">This file changed on disk</p>
              <p className="text-xs text-fg-2 mt-0.5">{conflict.message}</p>
            </div>
          </div>
          <pre className="max-h-32 overflow-auto rounded border border-border bg-surface-2 p-2 font-mono text-[11px] text-fg whitespace-pre-wrap">
            {conflict.current.content}
          </pre>
          <div className="flex items-center gap-1.5 justify-end">
            <button type="button" onClick={handleUseDisk} className="btn-secondary btn-sm">
              Load disk version
            </button>
            {!readOnly ? (
              <button
                type="button"
                onClick={() => performSave(true)}
                disabled={saving}
                className="btn-primary btn-sm"
              >
                {saving ? <Loader className="w-3 h-3 animate-spin" /> : null}
                Overwrite with mine
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex-1 min-h-[60vh] mt-3 rounded-md border border-border overflow-hidden">
        <MonacoEditor
          height="100%"
          language="markdown"
          value={content}
          theme={editorTheme}
          onChange={(value) => setContent(value ?? '')}
          options={{
            fontSize: 13,
            lineNumbers: 'off',
            wordWrap: 'on',
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            padding: { top: 16, bottom: 16 },
            renderLineHighlight: 'none',
            overviewRulerLanes: 0,
            hideCursorInOverviewRuler: true,
            guides: { indentation: false },
            folding: false,
            lineDecorationsWidth: 12,
            readOnly,
          }}
        />
      </div>

      <ConfirmModal
        open={confirmClose}
        title="Discard unsaved changes?"
        description="Your changes have not been saved. Closing the editor will discard them."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onConfirm={() => {
          setConfirmClose(false);
          onClose();
        }}
        onCancel={() => setConfirmClose(false)}
      />
    </div>
  );
}
