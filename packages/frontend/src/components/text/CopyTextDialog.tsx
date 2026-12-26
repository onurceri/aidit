import { useEffect, useId, useState } from 'react';
import { ArrowRight, Loader, X } from 'lucide-react';
import { useOfferUndo } from '../../context/UndoContext';
import { useToast } from '../../context/ToastContext';
import { useScan } from '../../hooks/useScan';
import { displayPath } from '../../lib/paths';
import { describeSkillError, errorCode, isConflictError } from '../../lib/skills';
import type { TextApi, TextSnapshot, TextWriteResult } from '../../lib/textApi';
import { ConfirmModal } from '../ConfirmModal';
import { Dialog } from '../skills/Dialog';
import { TextDiff } from '../TextDiff';

export interface CopyOption {
  id: string;
  label: string;
  group: string;
  path: string;
  api: TextApi;
  global: boolean;
  /** What is written; null together with `blocked`. */
  text: string | null;
  /** Direct copy, conversion or saved as text only. */
  kind: string;
  /** Why this can't be chosen. It is listed anyway. */
  blocked?: string;
  /** What will be different at the destination. */
  notes: string[];
}

interface CopyTextDialogProps {
  title: string;
  source: { id: string; api: TextApi; label: string; path: string };
  /** Destinations for the typed name. Without `initialName` there is no name field. */
  options: (name: string) => CopyOption[];
  initialName?: string;
  initialOption?: string;
  onClose: () => void;
  onCopied: (result: TextWriteResult) => void;
}

interface Target {
  key: string;
  /** Null when nothing is there yet. */
  snapshot: TextSnapshot | null;
  error: string | null;
}

/** Copies a text to one other place, once. Shows the result as a diff before writing. */
export function CopyTextDialog({
  title,
  source,
  options: optionsFor,
  initialName,
  initialOption = '',
  onClose,
  onCopied,
}: CopyTextDialogProps) {
  const titleId = useId();
  const [name, setName] = useState(initialName ?? '');
  const [chosen, setChosen] = useState(initialOption);
  const [target, setTarget] = useState<Target | null>(null);
  const [revision, setRevision] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [copying, setCopying] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { lastScanned } = useScan();
  const { addToast } = useToast();
  const offerUndo = useOfferUndo();

  const options = optionsFor(name.trim());
  // Options are matched by position in the list, because a typed name changes their ids.
  const [group, label] = chosen.split('\n');
  const option = options.find((item) => item.group === group && item.label === label) ?? null;
  const optionKey = (item: CopyOption) => `${item.group}\n${item.label}`;
  const usable = option !== null && !option.blocked && option.text !== null;
  const id = usable ? option.id : null;
  const api = option?.api;

  // Compares again after every scan, so a change on disk shows up before copying.
  const key = JSON.stringify([id, lastScanned, revision]);
  useEffect(() => {
    if (!id || !api) return;
    let cancelled = false;
    const apply = (snapshot: TextSnapshot | null, error: string | null) => {
      if (!cancelled) setTarget({ key, snapshot, error });
    };
    const timer = setTimeout(() => {
      api.open(id).then(
        (snapshot) => apply(snapshot, snapshot.readOnlyReason),
        (err: unknown) => {
          if (errorCode(err) === 'file_not_found') apply(null, null);
          else apply(null, describeSkillError(err, 'Failed to read the destination'));
        },
      );
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, id, api]);

  const current = usable && target?.key === key ? target : null;
  const existing = current?.snapshot ?? null;
  const global = (option?.global ?? false) || existing?.requiresGlobalConfirm === true;
  const same = existing !== null && existing.content === option?.text;
  const ready = current !== null && current.error === null && !same;

  const copy = async () => {
    if (!ready || !option || option.text === null) return;
    setConfirmOpen(false);
    setCopying(true);
    setFailure(null);
    try {
      const result = await option.api.save({
        id: option.id,
        content: option.text,
        expectedContentHash: existing?.contentHash ?? null,
        ...(existing ? { expectedRealPath: existing.realPath } : {}),
        ...(option.api === source.api ? { sourceId: source.id } : {}),
        ...(global ? { confirmGlobal: true as const } : {}),
      });
      offerUndo(`Copied to ${displayPath(result.path)}`, result.undoId, result.path);
      onCopied(result);
    } catch (err) {
      if (isConflictError(err) || errorCode(err) === 'path_changed') {
        addToast('warning', 'The destination changed on disk. Check the updated comparison.');
      } else {
        setFailure(describeSkillError(err, 'Failed to copy'));
      }
      setRevision((n) => n + 1);
    } finally {
      setCopying(false);
    }
  };

  const close = () => {
    if (!copying) onClose();
  };

  return (
    <>
      <Dialog
        labelledBy={titleId}
        onClose={close}
        suspended={confirmOpen}
        className="max-h-[90vh] max-w-4xl"
      >
        <div className="flex flex-shrink-0 items-center gap-2 border-b border-border px-5 py-3">
          <h2 id={titleId} className="text-sm font-semibold text-fg">
            {title}
          </h2>
          <button
            type="button"
            onClick={close}
            disabled={copying}
            className="btn-icon ml-auto"
            aria-label="Close copy dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          <div>
            <p className="text-xs text-fg-2">From {source.label}. This file is not changed.</p>
            <p className="mt-0.5 break-all font-mono text-xs text-fg">{displayPath(source.path)}</p>
          </div>
          {initialName !== undefined ? (
            <label className="block space-y-1">
              <span className="text-xs text-fg-2">Name at the destination</span>
              <input
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setFailure(null);
                }}
                disabled={copying}
                className="input w-full text-xs"
              />
            </label>
          ) : null}
          <label className="block space-y-1">
            <span className="text-xs text-fg-2">Destination</span>
            <select
              value={option ? chosen : ''}
              onChange={(e) => {
                setChosen(e.target.value);
                setFailure(null);
              }}
              disabled={copying}
              className="select w-full text-xs"
            >
              <option value="">Choose where to copy it…</option>
              {[...new Set(options.map((item) => item.group))].map((name) => (
                <optgroup key={name} label={name}>
                  {options
                    .filter((item) => item.group === name)
                    .map((item) => (
                      <option key={optionKey(item)} value={optionKey(item)}>
                        {item.label}
                        {item.blocked ? ' (not possible)' : ''}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>

          {option?.blocked ? (
            <p role="alert" className="card border-border-strong p-3 text-xs text-fg">
              This can&apos;t be copied there. {option.blocked}
            </p>
          ) : null}
          {(failure ?? current?.error) ? (
            <p role="alert" className="card border-border-strong p-3 text-xs text-fg">
              {failure ?? current?.error}
            </p>
          ) : null}

          {usable && option.text !== null ? (
            <>
              <div className="space-y-1 text-xs text-fg-2">
                <p className="break-all font-mono text-fg">{displayPath(option.path)}</p>
                <p>
                  {option.kind}. {global ? 'Global: affects every project.' : 'Project file.'}
                </p>
                {option.notes.map((note) => (
                  <p key={note}>{note}</p>
                ))}
              </div>
              {current === null ? (
                <div role="status" className="flex items-center gap-2 text-xs text-fg-2">
                  <Loader className="h-3.5 w-3.5 animate-spin" />
                  Comparing…
                </div>
              ) : current.error ? null : same ? (
                <p role="status" className="text-xs text-fg">
                  The destination already has the same text. There is nothing to copy.
                </p>
              ) : (
                <div className="space-y-1.5">
                  <p className="text-xs text-fg-2">
                    {existing
                      ? 'This file exists. Copying replaces all of its text and keeps a backup.'
                      : 'This creates a new file.'}
                  </p>
                  <div className="card overflow-hidden">
                    <TextDiff
                      oldText={existing?.content ?? ''}
                      newText={option.text}
                      oldLabel="Destination now"
                      newLabel="Destination after copying"
                    />
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>

        <div className="flex flex-shrink-0 items-center justify-end gap-2 border-t border-border px-5 py-3">
          <button type="button" onClick={close} disabled={copying} className="btn-secondary btn-sm">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => (existing || global ? setConfirmOpen(true) : void copy())}
            disabled={!ready || copying}
            className={existing ? 'btn-danger btn-sm' : 'btn-primary btn-sm'}
          >
            {copying ? (
              <Loader className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ArrowRight className="h-3.5 w-3.5" />
            )}
            {existing ? 'Replace text' : 'Create file'}
          </button>
        </div>
      </Dialog>
      <ConfirmModal
        open={confirmOpen}
        title={existing ? 'Replace this file’s text?' : 'Create a global file?'}
        description={`${displayPath(existing?.realPath ?? option?.path ?? '')}${
          global ? ' affects every project and tool that uses it.' : ' will be replaced.'
        }${existing ? ' A backup of its current text is kept.' : ''}`}
        confirmLabel={existing ? 'Replace' : 'Create'}
        onConfirm={() => void copy()}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
}
