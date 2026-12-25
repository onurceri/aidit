import { useId } from 'react';
import { FileText, X } from 'lucide-react';
import { Dialog } from './Dialog';
import { SkillMarkdown } from './SkillMarkdown';
import { displayPath } from '../../lib/paths';

export function FullscreenReader({
  title,
  path,
  content,
  raw,
  onClose,
}: {
  title: string;
  path: string;
  content: string;
  raw: boolean;
  onClose: () => void;
}) {
  const titleId = useId();
  return (
    <Dialog
      labelledBy={titleId}
      onClose={onClose}
      overlayClassName="p-4 sm:p-8"
      className="max-w-4xl max-h-full"
    >
      <div className="flex items-center gap-2 px-5 py-3 border-b border-border flex-shrink-0">
        <FileText className="w-4 h-4 text-fg-2 flex-shrink-0" />
        <h2 id={titleId} className="text-sm font-semibold text-fg truncate">
          {title}
        </h2>
        <span className="text-xs text-fg-3 font-mono truncate hidden sm:inline">
          {displayPath(path)}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="ml-auto btn-icon"
          aria-label="Close fullscreen reader"
          title="Close (Esc)"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-auto px-6 sm:px-10 py-6">
        <SkillMarkdown content={content} raw={raw} large />
      </div>
    </Dialog>
  );
}
