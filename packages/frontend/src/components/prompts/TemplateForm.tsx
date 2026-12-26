import { useId, useState } from 'react';
import { fillParts, fillTemplate, missingVariables, templateVariables } from '../../lib/template';
import { CopyTextButton } from '../text/CopyTextButton';

/**
 * Fills in the variables of a prompt for the clipboard. The values live only in this
 * component: they are never saved, logged or sent to the server.
 */
export function TemplateForm({ text }: { text: string }) {
  const formId = useId();
  const [values, setValues] = useState<Record<string, string>>({});
  const variables = templateVariables(text);
  const missing = missingVariables(text, values);
  const filled = fillTemplate(text, values);

  return (
    <div className="space-y-4">
      {variables.length > 0 ? (
        <section className="card space-y-3 p-4" aria-label="Fill in the variables">
          {variables.map((name) => (
            <label key={name} htmlFor={`${formId}-${name}`} className="block space-y-1">
              <span className="font-mono text-xs text-fg-2">{name}</span>
              <textarea
                id={`${formId}-${name}`}
                rows={1}
                autoComplete="off"
                spellCheck={false}
                value={Object.hasOwn(values, name) ? values[name] : ''}
                onChange={(e) => setValues((all) => ({ ...all, [name]: e.target.value }))}
                className="input w-full resize-y text-xs"
              />
            </label>
          ))}
          <p className="text-xs text-fg-3">
            What you type here is not saved. The prompt file stays as it is.
          </p>
        </section>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <CopyTextButton
          primary
          text={filled}
          label={variables.length > 0 ? 'Copy filled prompt' : 'Copy prompt'}
          disabled={missing.length > 0 || text.trim() === ''}
        />
        {variables.length > 0 ? <CopyTextButton text={text} label="Copy template" /> : null}
        {missing.length > 0 ? (
          <span className="text-xs text-fg-2">Still empty: {missing.join(', ')}</span>
        ) : null}
      </div>
      <pre
        aria-label="Prompt text"
        className="whitespace-pre-wrap break-words rounded-md border border-border bg-surface-2 p-4 font-mono text-xs text-fg"
      >
        {fillParts(text, values).map((part, index) =>
          part.filled ? (
            <span key={index} className="font-semibold text-[var(--ok)]">
              {part.text}
            </span>
          ) : (
            part.text
          ),
        )}
      </pre>
    </div>
  );
}
