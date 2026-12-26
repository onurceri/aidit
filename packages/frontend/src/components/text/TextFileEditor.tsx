import { useOfferUndo } from '../../context/UndoContext';
import type { SkillWriteTokens } from '../../lib/skillsApi';
import type { TextApi, TextWriteResult } from '../../lib/textApi';
import { displayPath } from '../../lib/paths';
import { SkillEditor } from '../SkillEditor';

/** What is being edited. `contentHash` is null for a file that does not exist yet. */
export interface TextEditSession {
  id: string;
  label: string;
  path: string;
  realPath?: string;
  global: boolean;
  content: string;
  contentHash: string | null;
  lastModified: string | null;
  historyOpen?: boolean;
}

interface TextFileEditorProps {
  api: TextApi;
  session: TextEditSession;
  noun: string;
  language?: string;
  deletedOnDisk: boolean;
  onSaved: (result: TextWriteResult) => void;
  onClose: () => void;
}

/** The skill editor for files named by id. */
export function TextFileEditor({
  api,
  session,
  noun,
  language,
  deletedOnDisk,
  onSaved,
  onClose,
}: TextFileEditorProps) {
  const offerUndo = useOfferUndo();

  const save = async (content: string, _name: string | undefined, tokens: SkillWriteTokens) => {
    const result = await api.save({
      id: session.id,
      content,
      expectedContentHash: tokens.expectedContentHash ?? null,
      ...(session.realPath ? { expectedRealPath: session.realPath } : {}),
      ...(tokens.confirmGlobal ? { confirmGlobal: true as const } : {}),
    });
    offerUndo(
      result.undoId ? `Created ${displayPath(result.path)}` : 'Saved',
      result.undoId,
      result.path,
    );
    onSaved(result);
    return result;
  };

  return (
    <SkillEditor
      modal
      noun={noun}
      language={language}
      filename={session.label}
      initialContent={session.content}
      filePath={session.id}
      backupsApi={api}
      expectedLastModified={session.lastModified}
      expectedContentHash={session.contentHash}
      initialBackupsOpen={session.historyOpen}
      global={session.global}
      targetPath={() => session.realPath ?? session.path}
      deletedOnDisk={deletedOnDisk}
      onSave={save}
      onRestored={(result) => {
        offerUndo('Backup restored', null, '');
        onSaved(result as TextWriteResult);
      }}
      onClose={onClose}
    />
  );
}
