import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Loader } from 'lucide-react';
import { useTextSnapshot } from '../../hooks/useTextSnapshot';
import { displayPath } from '../../lib/paths';
import { TOOL_LABELS } from '../../lib/prompts';
import { promptsApi, type TextSnapshot } from '../../lib/textApi';
import { relativeTime } from '../../lib/time';
import { HistoryLink } from '../history/HistoryLink';
import { CopyTextButton } from '../text/CopyTextButton';
import { isCommand, type PromptItem } from './PromptList';
import { TemplateForm } from './TemplateForm';

interface PromptDetailProps {
  item: PromptItem;
  actions: (snapshot: TextSnapshot) => ReactNode;
}

/** Key by id. Shows the prompt as plain text: nothing in it is run, opened or filled in. */
export function PromptDetail({ item, actions }: PromptDetailProps) {
  const command = isCommand(item) ? item : null;
  const isSkill = command?.source === 'skill';
  const { snapshot, error } = useTextSnapshot(
    promptsApi,
    isSkill || item.problem ? null : item.id,
    `${item.lastModified} ${item.sizeBytes} ${command?.realPath ?? ''}`,
  );
  const problem = item.problem ?? error;
  const prompt = snapshot?.details?.prompt ?? '';

  const facts: [string, string][] = command
    ? [
        ['Tool', TOOL_LABELS[command.tool]],
        ['Source', isSkill ? 'Skill' : 'Command file'],
        ['Scope', command.scope === 'global' ? 'Global, every project' : 'This project'],
        ['Parameters', command.parameters.join(', ') || 'None'],
        ...(command.argumentHint ? [['Hint', command.argumentHint] as [string, string]] : []),
      ]
    : [];

  return (
    <div className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 border-b border-border bg-bg/95 px-6 pb-3 pt-5 backdrop-blur-xs">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-64 flex-1">
            <h2
              className={`truncate text-base font-semibold text-fg ${command ? 'font-mono' : ''}`}
            >
              {isCommand(item) ? item.invocation : item.title}
            </h2>
            <p className="mt-1 break-all font-mono text-xs text-fg-3">{displayPath(item.path)}</p>
            {command?.isLink && command.realPath ? (
              <p className="break-all font-mono text-xs text-fg-3">
                Link to {displayPath(command.realPath)}
              </p>
            ) : null}
            {item.lastModified ? (
              <p className="mt-1 text-xs text-fg-3">Changed {relativeTime(item.lastModified)}</p>
            ) : null}
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
            {snapshot ? <HistoryLink path={snapshot.realPath} /> : null}
            {snapshot ? actions(snapshot) : null}
          </div>
        </div>
      </div>

      <div className="flex-1 px-6 py-5">
        <div className="max-w-3xl space-y-5">
          {command ? (
            <section className="card space-y-3 p-4" aria-label="About this command">
              {command.description ? (
                <p className="text-sm text-fg">{command.description}</p>
              ) : null}
              <dl className="grid grid-cols-[6rem_1fr] gap-y-1 text-xs">
                {facts.map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="text-fg-3">{label}</dt>
                    <dd className="break-words text-fg">{value}</dd>
                  </div>
                ))}
              </dl>
              {command.notes.map((note) => (
                <p key={note} className="flex items-start gap-2 break-words text-xs text-fg">
                  <AlertTriangle className="mt-0.5 h-3 w-3 flex-shrink-0" />
                  {note}
                </p>
              ))}
            </section>
          ) : null}

          {problem ? (
            <div role="alert" className="card flex items-start gap-2 border-border-strong p-3">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-fg" />
              <p className="text-sm text-fg">{problem}</p>
            </div>
          ) : isSkill ? (
            <p className="text-sm text-fg-2">
              This command comes from a skill. Read, edit or copy it on the{' '}
              <Link
                className="text-fg underline"
                to={`/skills?path=${encodeURIComponent(item.path)}`}
              >
                Skills page
              </Link>
              .
            </p>
          ) : snapshot === null ? (
            <div role="status" aria-label="Loading" className="flex justify-center py-12">
              <Loader className="h-5 w-5 animate-spin text-fg-2" />
            </div>
          ) : prompt.trim() === '' ? (
            <p className="text-sm text-fg-3">There is no prompt text in this file.</p>
          ) : command ? (
            <div className="space-y-4">
              <CopyTextButton text={prompt} label="Copy prompt text" />
              <pre
                aria-label="Prompt text"
                className="whitespace-pre-wrap break-words rounded-md border border-border bg-surface-2 p-4 font-mono text-xs text-fg"
              >
                {prompt}
              </pre>
              <p className="text-xs text-fg-3">
                Shown as written. aidit does not run commands or open files named in it.
              </p>
            </div>
          ) : (
            <TemplateForm text={prompt} />
          )}
        </div>
      </div>
    </div>
  );
}
