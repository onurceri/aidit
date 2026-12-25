import { useMemo } from 'react';
import { createPatch } from 'diff';
import { html } from 'diff2html';
import 'diff2html/bundles/css/diff2html.min.css';

interface TextDiffProps {
  oldText: string;
  newText: string;
  oldLabel: string;
  newLabel: string;
  /** Show every line instead of only the changed parts. */
  full?: boolean;
}

/** Two texts side by side, styled in index.css. */
export function TextDiff({ oldText, newText, oldLabel, newLabel, full = false }: TextDiffProps) {
  const diffHtml = useMemo(() => {
    const context = full ? Number.MAX_SAFE_INTEGER : 4;
    return html(createPatch('config', oldText, newText, '', '', { context }), {
      drawFileList: false,
      matching: 'lines',
      outputFormat: 'side-by-side',
    });
  }, [oldText, newText, full]);

  return (
    <div className={`text-xs ${full ? 'diff-full' : ''}`}>
      <div className="grid grid-cols-2 border-b border-border bg-surface-2 font-medium text-fg-2">
        <span className="truncate px-3 py-2">{oldLabel}</span>
        <span className="truncate px-3 py-2">{newLabel}</span>
      </div>
      <div dangerouslySetInnerHTML={{ __html: diffHtml }} />
    </div>
  );
}
