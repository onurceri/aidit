import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, Eye, FileCode, Globe, Loader } from 'lucide-react';
import type { InstructionFile } from '../../../../shared/instructions.js';
import { instructionsApi, type TextSnapshot } from '../../lib/textApi';
import { folderLabel, locationLabel, statusText } from '../../lib/instructions';
import { displayPath } from '../../lib/paths';
import { describeSkillError } from '../../lib/skills';
import { relativeTime } from '../../lib/time';
import { SkillMarkdown } from '../skills/SkillMarkdown';

interface InstructionDetailProps {
  file: InstructionFile;
  actions?: (snapshot: TextSnapshot) => ReactNode;
}

/** Key by file id. Content is read again whenever the listed version changes. */
export function InstructionDetail({ file, actions }: InstructionDetailProps) {
  const [snapshot, setSnapshot] = useState<TextSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [raw, setRaw] = useState(false);
  const { id, status, lastModified, sizeBytes, realPath } = file;

  useEffect(() => {
    if (status !== 'ok') {
      setSnapshot(null);
      return;
    }
    let cancelled = false;
    instructionsApi.open(id).then(
      (result) => {
        if (cancelled) return;
        setSnapshot(result);
        setError(null);
      },
      (err: unknown) => {
        if (cancelled) return;
        // Old text must not look current.
        setSnapshot(null);
        setError(describeSkillError(err, 'Failed to read the file'));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, status, lastModified, sizeBytes, realPath]);

  const problem = statusText(status) ?? error;
  const primary = file.locations[0];

  return (
    <div className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 border-b border-border bg-bg/95 px-6 pb-3 pt-5 backdrop-blur-xs">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 text-base font-semibold text-fg">
              <span className="truncate">{locationLabel(primary)}</span>
              {file.requiresGlobalConfirm ? (
                <span className="badge" title="Affects every project">
                  <Globe className="h-3 w-3" />
                  global
                </span>
              ) : null}
            </h2>
            <p className="mt-1 break-all font-mono text-xs text-fg-3">
              {displayPath(file.realPath ?? primary.absolutePath)}
            </p>
            {file.lastModified ? (
              <p className="mt-1 text-xs text-fg-3">Changed {relativeTime(file.lastModified)}</p>
            ) : null}
          </div>
          <div className="flex flex-shrink-0 flex-wrap items-center justify-end gap-1">
            <div className="segmented mr-1">
              {[false, true].map((value) => (
                <button
                  key={String(value)}
                  type="button"
                  onClick={() => setRaw(value)}
                  aria-pressed={raw === value}
                  className={`segment ${raw === value ? 'segment-active' : ''}`}
                >
                  {value ? <FileCode className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  {value ? 'Source' : 'Preview'}
                </button>
              ))}
            </div>
            {snapshot ? actions?.(snapshot) : null}
          </div>
        </div>
      </div>

      <div className="flex-1 px-6 py-5">
        <div className="max-w-3xl space-y-5">
          <section className="card space-y-3 p-4" aria-label="Where it is used">
            {file.locations.map((location) => (
              <div key={location.id} className="space-y-1">
                <p className="break-all text-xs text-fg">
                  <span className="font-medium">{locationLabel(location)}</span>{' '}
                  <span className="text-fg-3">
                    ({folderLabel(location.folder)}
                    {location.isLink ? ', a link to the file above' : ''})
                  </span>
                </p>
                <ul className="space-y-0.5 text-xs text-fg-2">
                  {location.readers.map((reader) => (
                    <li key={reader.agentId}>
                      <span className="text-fg">{reader.label}:</span> {reader.note}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <p className="border-t border-border pt-3 text-xs text-fg-3">
              This is what the tools&apos; documentation says. aidit can&apos;t tell whether a tool
              read the file in a session, or which file won when several apply. That depends on its
              version, its settings and the folder it was started in.
            </p>
          </section>

          {problem ? (
            <div role="alert" className="card flex items-start gap-2 border-border-strong p-3">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-fg" />
              <p className="text-sm text-fg">{problem}</p>
            </div>
          ) : snapshot === null ? (
            <div role="status" aria-label="Loading" className="flex justify-center py-12">
              <Loader className="h-5 w-5 animate-spin text-fg-2" />
            </div>
          ) : snapshot.content.trim() === '' ? (
            <p className="text-sm text-fg-3">The file is empty.</p>
          ) : (
            <SkillMarkdown content={snapshot.content} raw={raw} />
          )}
        </div>
      </div>
    </div>
  );
}
