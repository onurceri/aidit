import { useEffect, useId, useState } from 'react';
import { History, Loader, Save, X } from 'lucide-react';
import { MonacoEditor } from './MonacoEditor';
import { ConfirmModal } from './ConfirmModal';
import { Dialog } from './skills/Dialog';
import { BackupsPanel } from './skills/BackupsPanel';
import { ConflictPanel, type ConflictState } from './skills/ConflictPanel';
import { skillBackupsApi, type BackupsApi, type SkillWriteTokens } from '../lib/skillsApi';
import {
  describeSkillError,
  errorCode,
  globalWriteMessage,
  isConflictError,
  newSkillSlug,
  renameSkillTemplate,
  sanitizeSlugInput,
} from '../lib/skills';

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
    filename: string | undefined,
    tokens: SkillWriteTokens,
  ) => Promise<SkillSaveResult | void>;
  onClose: () => void;
  isNew?: boolean;
  skillsDir?: string;
  /** Absolute file path or file id. When present, backups/restore are available. */
  filePath?: string;
  backupsApi?: BackupsApi;
  /** What the file is called in messages. */
  noun?: string;
  language?: string;
  expectedLastModified?: string | null;
  expectedContentHash?: string | null;
  readOnly?: boolean;
  initialBackupsOpen?: boolean;
  onRestored?: (result: SkillSaveResult) => void;
  onDirtyChange?: (dirty: boolean) => void;
  /** Real file a write would change. */
  targetPath: (filename: string) => string;
  /** Whether every write must be confirmed as a change to a global skill. */
  global?: boolean;
  /** The skill disappeared from disk while open. */
  deletedOnDisk?: boolean;
  /** Render as a modal dialog. */
  modal?: boolean;
  returnFocus?: Element | null;
}

type PendingWrite = { kind: 'save'; force: boolean } | { kind: 'restore'; filename: string };

export function SkillEditor({
  filename: initialFilename,
  initialContent,
  onSave,
  onClose,
  isNew = false,
  skillsDir,
  filePath,
  backupsApi = skillBackupsApi,
  noun = 'skill',
  language = 'markdown',
  expectedLastModified,
  expectedContentHash,
  readOnly = false,
  initialBackupsOpen = false,
  onRestored,
  onDirtyChange,
  targetPath,
  global = false,
  deletedOnDisk = false,
  modal = false,
  returnFocus,
}: SkillEditorProps) {
  const titleId = useId();
  const [content, setContent] = useState(initialContent);
  const [baselineContent, setBaselineContent] = useState(initialContent);
  const [filename, setFilename] = useState(initialFilename);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [pendingWrite, setPendingWrite] = useState<PendingWrite | null>(null);
  /** Set when the server says a write needs confirmation that the list did not. */
  const [serverRequiresConfirm, setServerRequiresConfirm] = useState(false);
  const [baseLastModified, setBaseLastModified] = useState(expectedLastModified);
  const [baseContentHash, setBaseContentHash] = useState(expectedContentHash);

  const [showBackups, setShowBackups] = useState(initialBackupsOpen && Boolean(filePath));
  const [restoring, setRestoring] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [backupsRevision, setBackupsRevision] = useState(0);

  const editorTheme = document.documentElement.dataset.theme === 'light' ? 'vs' : 'vs-dark';
  const dirty = content !== baselineContent || (isNew && filename !== initialFilename);
  const needsConfirm = global || serverRequiresConfirm;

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

  const applyDisk = (result: SkillSaveResult) => {
    if (typeof result.content === 'string') {
      setContent(result.content);
      setBaselineContent(result.content);
    }
    if (typeof result.lastModified === 'string') setBaseLastModified(result.lastModified);
    if (typeof result.contentHash === 'string') setBaseContentHash(result.contentHash);
  };

  const conflictExists = conflict !== null && conflict.current.exists !== false;
  const tokens = (force: boolean, confirmed: boolean): SkillWriteTokens => ({
    ...(force
      ? // Replaces exactly the version the conflict showed, not a still newer one.
        {
          expectedLastModified: conflictExists ? conflict?.current.lastModified : null,
          expectedContentHash: conflictExists ? conflict?.current.contentHash : null,
        }
      : { expectedLastModified: baseLastModified, expectedContentHash: baseContentHash }),
    ...(confirmed ? { confirmGlobal: true as const } : {}),
  });

  /** Turns a failed write into a conflict, a confirmation prompt or a message. */
  const handleWriteError = (
    err: unknown,
    write: PendingWrite,
    confirmed: boolean,
    report: (message: string) => void,
    fallback: string,
  ) => {
    if (isConflictError(err)) {
      setConflict({ message: err.message, current: err.current });
    } else if (errorCode(err) === 'readonly' && !confirmed) {
      setServerRequiresConfirm(true);
      setPendingWrite(write);
    } else {
      report(describeSkillError(err, fallback));
    }
  };

  const performSave = async (force: boolean, confirmed: boolean) => {
    if (!filename.trim()) {
      setError('Name is required');
      return;
    }
    if (needsConfirm && !confirmed) {
      setPendingWrite({ kind: 'save', force });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await onSave(content, isNew ? filename : undefined, tokens(force, confirmed));
      setBaselineContent(content);
      if (result) applyDisk(result);
      setConflict(null);
    } catch (err) {
      handleWriteError(err, { kind: 'save', force }, confirmed, setError, 'Failed to save file');
    } finally {
      setSaving(false);
    }
  };

  const performRestore = async (backup: string, confirmed: boolean) => {
    if (!filePath) return;
    if (needsConfirm && !confirmed) {
      setPendingWrite({ kind: 'restore', filename: backup });
      return;
    }
    setRestoring(backup);
    setRestoreError(null);
    try {
      const result = await backupsApi.restore(filePath, backup, tokens(false, confirmed));
      applyDisk(result);
      setConflict(null);
      setError(null);
      onRestored?.(result);
      setBackupsRevision((n) => n + 1);
    } catch (err) {
      handleWriteError(
        err,
        { kind: 'restore', filename: backup },
        confirmed,
        setRestoreError,
        'Failed to restore backup',
      );
    } finally {
      setRestoring(null);
    }
  };

  const confirmWrite = () => {
    const write = pendingWrite;
    setPendingWrite(null);
    if (write?.kind === 'save') void performSave(write.force, true);
    else if (write) void performRestore(write.filename, true);
  };

  const handleUseDisk = () => {
    if (!conflict) return;
    applyDisk({
      content: conflict.current.content,
      lastModified: conflict.current.lastModified ?? undefined,
      contentHash: conflict.current.contentHash ?? undefined,
    });
    setConflict(null);
    setError(null);
  };

  const body = (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-2 pb-3 border-b border-border">
        <h2 id={titleId} className="flex min-w-0 items-center gap-2 text-sm">
          <span className="font-medium text-fg flex-shrink-0">
            {isNew ? `New ${noun}` : 'Editing'}
          </span>
          {!isNew ? <span className="text-fg-2 truncate">{filename}</span> : null}
        </h2>
        {global ? <span className="badge">global</span> : null}
        <div className="ml-auto flex items-center gap-1">
          {filePath && !isNew ? (
            <button
              type="button"
              onClick={() => setShowBackups((open) => !open)}
              aria-expanded={showBackups}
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
              onClick={() => performSave(false, false)}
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

      {deletedOnDisk ? (
        <div className="mt-2 card p-3 border-border-strong" role="status">
          <p className="text-xs text-fg">
            This {noun} was removed from disk. Your text is still here; saving can recreate it.
          </p>
        </div>
      ) : null}

      {showBackups && filePath ? (
        <BackupsPanel
          api={backupsApi}
          filePath={filePath}
          readOnly={readOnly}
          restoring={restoring}
          restoreError={restoreError}
          revision={backupsRevision}
          onRestore={(backup) => void performRestore(backup, false)}
        />
      ) : null}

      {isNew ? (
        <div className="py-3 border-b border-border space-y-1.5">
          <label className="flex items-center gap-2">
            <span className="text-xs text-fg-2 flex-shrink-0">Name</span>
            <input
              type="text"
              value={filename}
              onChange={(e) => {
                const next = e.target.value;
                setFilename(next);
                if (noun !== 'skill') return;
                setContent((prev) =>
                  renameSkillTemplate(prev, newSkillSlug(filename), newSkillSlug(next)),
                );
              }}
              placeholder="my-skill"
              className="input flex-1 text-xs"
              autoFocus
            />
          </label>
          {filename.trim() && sanitizeSlugInput(filename) !== filename.trim() ? (
            <p className="text-xs text-fg-2" role="status">
              The folder will be named {sanitizeSlugInput(filename) || 'my-skill'}.
            </p>
          ) : null}
          {skillsDir ? (
            <p className="font-mono text-xs text-fg-3 truncate" title={skillsDir}>
              {targetPath(filename)}
            </p>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div className="mt-2 card p-3 border-border-strong" role="alert">
          <p className="text-xs text-fg">{error}</p>
        </div>
      ) : null}

      {conflict ? (
        <ConflictPanel
          conflict={conflict}
          mine={content}
          readOnly={readOnly}
          saving={saving}
          onUseDisk={handleUseDisk}
          onOverwrite={() => void performSave(true, false)}
        />
      ) : null}

      <div className="flex-1 min-h-[60vh] mt-3 rounded-md border border-border overflow-hidden">
        <MonacoEditor
          height="100%"
          language={language}
          value={content}
          theme={editorTheme}
          onChange={(value) => setContent(value ?? '')}
          onMount={(instance) => {
            // A file that does not exist yet may start with a title. Typing goes below it.
            if (expectedContentHash !== null) return;
            const end = instance.getModel()?.getFullModelRange().getEndPosition();
            if (end) instance.setPosition(end);
            instance.focus();
          }}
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

      <ConfirmModal
        open={pendingWrite !== null}
        title={`Write to a global ${noun}?`}
        description={`${globalWriteMessage(targetPath(filename), noun)}${
          pendingWrite?.kind === 'restore' && dirty ? ' Your unsaved edits will be replaced.' : ''
        }`}
        confirmLabel={pendingWrite?.kind === 'restore' ? 'Restore' : 'Save'}
        onConfirm={confirmWrite}
        onCancel={() => setPendingWrite(null)}
      />
    </div>
  );

  if (!modal) return body;

  return (
    <Dialog
      labelledBy={titleId}
      onClose={requestClose}
      suspended={confirmClose || pendingWrite !== null}
      returnFocus={returnFocus}
      className="max-w-4xl h-[85vh] p-5"
    >
      {body}
    </Dialog>
  );
}
