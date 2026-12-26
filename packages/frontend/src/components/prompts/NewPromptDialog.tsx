import { useId, useState } from 'react';
import type { LibraryPrompt, LibraryFolder, PromptScope } from '../../../../shared/prompts.js';
import { displayPath } from '../../lib/paths';
import { GIT_NOTE, promptSlug } from '../../lib/prompts';
import { Dialog } from '../skills/Dialog';

interface NewPromptDialogProps {
  folders: LibraryFolder[];
  prompts: LibraryPrompt[];
  onClose: () => void;
  onContinue: (prompt: { id: string; path: string; title: string; scope: PromptScope }) => void;
}

/** Chooses title and place. Nothing is created before the text is saved in the editor. */
export function NewPromptDialog({ folders, prompts, onClose, onContinue }: NewPromptDialogProps) {
  const titleId = useId();
  const [title, setTitle] = useState('');
  const [scope, setScope] = useState<PromptScope>('global');
  const folder = folders.find((item) => item.scope === scope);
  const slug = promptSlug(title);
  const id = `library:${scope}:${slug}.md`;
  const taken = prompts.some((prompt) => prompt.id.toLowerCase() === id.toLowerCase());
  const problem =
    folder?.problem ??
    (title.trim() && !slug
      ? 'Use at least one letter or digit in the title.'
      : taken
        ? `${slug}.md already exists there. Choose another title.`
        : null);

  return (
    <Dialog labelledBy={titleId} onClose={onClose} className="max-w-lg p-5">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!folder || !slug || problem) return;
          onContinue({ id, path: `${folder.path}/${slug}.md`, title: title.trim(), scope });
        }}
      >
        <h2 id={titleId} className="text-sm font-semibold text-fg">
          New prompt
        </h2>
        <label className="block space-y-1">
          <span className="text-xs text-fg-2">Title</span>
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="input w-full text-xs"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs text-fg-2">Where to keep it</span>
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as PromptScope)}
            className="select w-full text-xs"
          >
            <option value="global">Global, for every project</option>
            <option value="project">This project</option>
          </select>
        </label>
        {folder ? (
          <p className="break-all font-mono text-xs text-fg-2">
            {displayPath(folder.path)}/{slug || '…'}.md
          </p>
        ) : null}
        {scope === 'project' ? <p className="text-xs text-fg-2">{GIT_NOTE}</p> : null}
        {problem ? (
          <p role="alert" className="text-xs text-fg">
            {problem}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-secondary btn-sm">
            Cancel
          </button>
          <button type="submit" disabled={!slug || problem !== null} className="btn-primary btn-sm">
            Write the prompt
          </button>
        </div>
      </form>
    </Dialog>
  );
}
