import { AlertTriangle } from 'lucide-react';
import type { CopyPreview } from '../../lib/skillsApi';
import { formatSize, skipReasonText } from '../../lib/skills';
import { skillTransferNotes } from '../../lib/skillTransfer';
import { TextDiff } from '../TextDiff';
import { displayPath } from '../../lib/paths';

export function CopyPreviewView({ preview }: { preview: CopyPreview }) {
  const { destination, files, skipped } = preview;
  const notes = skillTransferNotes(preview.content);
  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs text-fg-2">Destination file</p>
        <p className="mt-1 font-mono text-xs text-fg break-all">{displayPath(destination.path)}</p>
      </div>
      {destination.requiresGlobalConfirm ? (
        <p className="text-xs text-fg-2">
          This destination is global: it affects every project and agent that uses it.
        </p>
      ) : null}
      {preview.conflict ? (
        <div className="card p-3 border-border-strong flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 flex-shrink-0 text-fg-2 mt-0.5" />
          <p className="text-xs text-fg-2">
            {files
              ? 'Some files already exist at this destination. Copying overwrites them and keeps backups. Other files there are left alone.'
              : 'A skill already exists at this destination. Copying will overwrite it and keep a backup of the current file.'}
          </p>
        </div>
      ) : null}
      {files ? (
        <div>
          <p className="text-xs text-fg-2 mb-1">
            {files.length} file(s), {formatSize(preview.totalBytes ?? 0)}
          </p>
          <ul className="max-h-40 overflow-auto rounded border border-border bg-surface-2 p-2 space-y-0.5">
            {files.map((file) => (
              <li key={file.path} className="flex gap-2 font-mono text-[11px] text-fg">
                <span className="flex-1 break-all">{file.path}</span>
                {file.exists ? (
                  <span className="badge flex-shrink-0">
                    {file.unchanged ? 'same' : 'different'}
                  </span>
                ) : null}
                <span className="text-fg-3 flex-shrink-0 tabular-nums">
                  {formatSize(file.size)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {skipped && skipped.length > 0 ? (
        <div>
          <p className="text-xs text-fg-2 mb-1">Skipped, not copied</p>
          <ul className="max-h-24 overflow-auto rounded border border-border-strong p-2 space-y-0.5">
            {skipped.map((entry) => (
              <li key={entry.path} className="text-[11px] text-fg-2">
                <span className="font-mono text-fg break-all">{entry.path}</span>:{' '}
                {skipReasonText(entry.reason)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {notes.length > 0 ? (
        <div>
          <p className="text-xs text-fg-2 mb-1">May work differently in another tool</p>
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-fg-2">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {destination.content !== null && destination.content !== preview.content ? (
        <div className="card overflow-hidden">
          <TextDiff
            oldText={destination.content}
            newText={preview.content}
            oldLabel="In the destination now"
            newLabel="After copying"
          />
        </div>
      ) : (
        <div>
          <p className="text-xs text-fg-2 mb-1">
            {destination.content === null
              ? 'Content to copy'
              : 'SKILL.md is the same in both places'}
          </p>
          <pre className="max-h-48 overflow-auto rounded border border-border bg-surface-2 p-2 font-mono text-[11px] text-fg whitespace-pre-wrap">
            {preview.content}
          </pre>
        </div>
      )}
    </div>
  );
}
