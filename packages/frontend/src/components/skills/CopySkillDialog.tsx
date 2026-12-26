import { useId, useState } from 'react';
import { Copy, Loader, X } from 'lucide-react';
import type { SkillFile } from '../../api/client';
import { useOfferUndo } from '../../context/UndoContext';
import { useToast } from '../../context/ToastContext';
import { ConfirmModal } from '../ConfirmModal';
import { copySkill, SkillApiError, type CopyResult } from '../../lib/skillsApi';
import {
  copyConfirmation,
  defaultSlugForSkill,
  describeSkillError,
  isConflictError,
  realPathFor,
  type SkillDestination,
  type SkillsData,
} from '../../lib/skills';
import { displayPath } from '../../lib/paths';
import { Dialog } from './Dialog';
import { CopyPreviewView } from './CopyPreviewView';
import { useCopyPreview } from './useCopyPreview';

interface CopySkillDialogProps {
  skill: SkillFile;
  /** Folder that holds the skill, so another one is preselected. */
  sourceDir: string;
  destinations: SkillDestination[];
  /** Tools that can't be chosen because no skills folder is registered for them. */
  unavailable: string[];
  data: SkillsData | null;
  onClose: () => void;
  onCopied: (result: CopyResult) => void;
}

export function CopySkillDialog({
  skill,
  sourceDir,
  destinations,
  unavailable,
  data,
  onClose,
  onCopied,
}: CopySkillDialogProps) {
  const titleId = useId();
  const { addToast } = useToast();
  const offerUndo = useOfferUndo();
  const [chosenDir, setChosenDir] = useState('');
  const [name, setName] = useState(() => defaultSlugForSkill(skill));
  const [includeAssets, setIncludeAssets] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [copying, setCopying] = useState(false);
  const [failure, setFailure] = useState<{ message: string; written: string[] } | null>(null);

  const unique = destinations.filter(
    (dest, index) => destinations.findIndex((d) => d.path === dest.path) === index,
  );
  // Prefer a destination that needs no global confirmation.
  const local = unique.filter((d) => !d.requiresGlobalConfirm);
  const fallback = local.find((d) => d.path !== sourceDir) ?? local[0] ?? unique[0];
  const destinationDir = unique.some((d) => d.path === chosenDir)
    ? chosenDir
    : (fallback?.path ?? '');
  const canIncludeAssets = skill.filename === 'SKILL.md';
  const request = {
    sourcePath: skill.absolutePath,
    destinationDir,
    name: name.trim(),
    includeAssets: canIncludeAssets && includeAssets,
  };
  const { preview, error, loading, refresh } = useCopyPreview(request);

  const confirmation = preview
    ? copyConfirmation({
        realPath: realPathFor(preview.destination.path, data),
        global: preview.destination.requiresGlobalConfirm,
        conflict: preview.conflict,
        files: preview.files,
      })
    : null;

  const runCopy = async () => {
    if (!preview) return;
    setConfirmOpen(false);
    setCopying(true);
    setFailure(null);
    try {
      const result = await copySkill({
        ...request,
        content: preview.content,
        overwrite: preview.conflict,
        expectedLastModified: preview.destination.lastModified,
        expectedContentHash: preview.destination.contentHash,
        // Reached only through the confirmation when the destination is global.
        ...(preview.destination.requiresGlobalConfirm ? { confirmGlobal: true as const } : {}),
      });
      const skipped = result.skipped?.length ?? 0;
      offerUndo(
        skipped > 0 ? `Skill copied; ${skipped} file(s) were skipped` : 'Skill copied',
        result.undoId,
        result.path,
        result.operationId,
      );
      onCopied(result);
    } catch (err) {
      if (isConflictError(err)) {
        addToast('warning', 'Destination changed on disk — review the updated preview');
        refresh();
      } else {
        setFailure({
          message: describeSkillError(err, 'Failed to copy skill'),
          written: err instanceof SkillApiError ? err.written : [],
        });
        refresh();
      }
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
        className="max-w-2xl max-h-[85vh]"
      >
        <div className="flex items-center gap-2 px-5 py-3 border-b border-border flex-shrink-0">
          <Copy className="w-4 h-4 text-fg-2" />
          <h2 id={titleId} className="text-sm font-semibold text-fg">
            Copy skill
          </h2>
          <button
            type="button"
            onClick={close}
            disabled={copying}
            className="ml-auto btn-icon"
            aria-label="Close copy dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-3">
          <div>
            <p className="text-xs text-fg-2">Source</p>
            <p className="mt-1 font-mono text-xs text-fg break-all">
              {displayPath(skill.absolutePath)}
            </p>
          </div>

          {unique.length === 0 ? (
            <div className="card p-3 border-border-strong">
              <p className="text-xs text-fg-2">
                No enabled skills directories are registered. Add one in Settings → Paths first.
              </p>
            </div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs text-fg-2">Destination directory</span>
                  <select
                    value={destinationDir}
                    onChange={(e) => {
                      setChosenDir(e.target.value);
                      setFailure(null);
                    }}
                    disabled={copying}
                    className="select w-full text-xs"
                  >
                    {(['project', 'global'] as const).map((group) => (
                      <optgroup
                        key={group}
                        label={group === 'global' ? 'Global (asks before writing)' : 'Project'}
                      >
                        {unique
                          .filter((d) => d.requiresGlobalConfirm === (group === 'global'))
                          .map((dest) => (
                            <option key={dest.id} value={dest.path}>
                              {dest.label} — {displayPath(dest.path)}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-fg-2">Skill folder name</span>
                  <input
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setFailure(null);
                    }}
                    disabled={copying}
                    className="input w-full text-xs"
                    placeholder="my-skill"
                  />
                </label>
              </div>

              {canIncludeAssets ? (
                <label className="flex items-center gap-2 text-xs text-fg">
                  <input
                    type="checkbox"
                    checked={includeAssets}
                    onChange={(e) => {
                      setIncludeAssets(e.target.checked);
                      setFailure(null);
                    }}
                    disabled={copying}
                  />
                  Include scripts and assets
                </label>
              ) : null}

              {failure ? (
                <div className="card p-3 border-border-strong space-y-1" role="alert">
                  <p className="text-xs text-fg">{failure.message}</p>
                  {failure.written.length > 0 ? (
                    <>
                      <p className="text-xs text-fg-2">Already written:</p>
                      <ul className="max-h-24 overflow-auto font-mono text-[11px] text-fg">
                        {failure.written.map((path) => (
                          <li key={path} className="break-all">
                            {path}
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                </div>
              ) : null}

              {error ? (
                <div className="card p-3 border-border-strong" role="alert">
                  <p className="text-xs text-fg">{error}</p>
                </div>
              ) : null}

              {loading ? (
                <div className="flex items-center gap-2 text-xs text-fg-2" role="status">
                  <Loader className="w-3.5 h-3.5 animate-spin" />
                  Updating preview…
                </div>
              ) : null}

              {preview ? <CopyPreviewView preview={preview} /> : null}

              {unavailable.length > 0 ? (
                <details className="text-xs text-fg-2">
                  <summary className="cursor-pointer">
                    {unavailable.length} tools can&apos;t be chosen
                  </summary>
                  <p className="mt-1">
                    No skills folder is registered for them in Settings → Paths, so aidit does not
                    know where to install a skill: {unavailable.join(', ')}.
                  </p>
                </details>
              ) : null}
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-border flex-shrink-0">
          <button type="button" onClick={close} disabled={copying} className="btn-secondary btn-sm">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => (confirmation ? setConfirmOpen(true) : void runCopy())}
            disabled={copying || !preview}
            className={preview?.conflict ? 'btn-danger btn-sm' : 'btn-primary btn-sm'}
          >
            {copying ? (
              <Loader className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {preview?.conflict ? 'Overwrite & copy' : 'Copy skill'}
          </button>
        </div>
      </Dialog>

      <ConfirmModal
        open={confirmOpen && confirmation !== null}
        title={confirmation?.title ?? ''}
        description={confirmation?.description ?? ''}
        confirmLabel={confirmation?.confirmLabel}
        onConfirm={() => void runCopy()}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
}
