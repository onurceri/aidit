import type {
  CommandEntry,
  CommandTool,
  CopyTargetKind,
  LibraryPrompt,
  PromptDetails,
  PromptScope,
  PromptsResponse,
} from '../../../shared/prompts.js';
import type { CopyOption } from '../components/text/CopyTextDialog';
import { promptsApi } from './textApi';

export const TOOL_LABELS: Record<CommandTool, string> = {
  'claude-code': 'Claude Code',
  'gemini-cli': 'Gemini CLI',
};
const EXTENSIONS: Record<CopyTargetKind, string> = {
  'claude-code': '.md',
  'gemini-cli': '.toml',
  library: '.md',
};
const KINDS: Record<string, string> = {
  direct: 'Direct copy of the file',
  converted: 'Converted for the other tool',
  text_only: 'Saved as text only',
};

export const GIT_NOTE =
  'This folder is part of the project, so the prompt can end up in Git. aidit does not change .gitignore.';

export type ScopeFilter = PromptScope | '';

const matches = (query: string, ...values: string[]) =>
  values.join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());

export function filterLibrary(items: LibraryPrompt[], query: string, scope: ScopeFilter) {
  return items.filter(
    (item) => (!scope || item.scope === scope) && matches(query, item.title, item.fileName),
  );
}

export function filterCommands(items: CommandEntry[], query: string, scope: ScopeFilter) {
  return items.filter(
    (item) =>
      (!scope || item.scope === scope) &&
      matches(query, item.invocation, item.description, TOOL_LABELS[item.tool], item.source),
  );
}

const TRANSLITERATED: Record<string, string> = { ı: 'i', ß: 'ss', ø: 'o', æ: 'ae', ł: 'l' };

/** A file name for a title: `Kod İnceleme!` becomes `kod-inceleme`. */
export function promptSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[ıßøæł]/g, (letter) => TRANSLITERATED[letter])
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export const newPromptText = (title: string) => `---\ntitle: ${JSON.stringify(title)}\n---\n\n`;

const COMMAND_NAME = /^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,63}\/){0,5}[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** The file name without its extension, as used in an id: `git/commit`. */
export function nameFromId(id: string): string {
  return id.replace(/^[^:]+:[^:]+:/, '').replace(/\.(?:md|toml)$/i, '');
}

/** Every place a prompt or command could go, including the ones that are not possible. */
export function promptCopyOptions(
  sourceId: string,
  details: PromptDetails,
  name: string,
  data: PromptsResponse,
): CopyOption[] {
  const option = (target: CopyTargetKind, scope: PromptScope, folder: string): CopyOption => {
    const plan = details.copies[target];
    const fileName = target === 'library' ? promptSlug(name) : name.replace(/^\//, '');
    const id = `${target}:${scope}:${fileName}${EXTENSIONS[target]}`;
    const invocation = `/${fileName.replaceAll('/', ':')}`;
    const notes = [...plan.notes];
    if (target === 'library' && scope === 'project') notes.push(GIT_NOTE);
    if (target !== 'library') {
      notes.push(`You start it by typing ${invocation}.`);
      const skill = data.commands.find(
        (item) => item.tool === target && item.source === 'skill' && item.invocation === invocation,
      );
      if (skill) {
        notes.push('A skill already has this name, and Claude Code uses the skill instead.');
      }
    }
    let blocked: string | undefined;
    if (plan.text === null) blocked = plan.problems.join(' ');
    else if (id === sourceId) blocked = 'It is the same file.';
    else if (target === 'library' ? !fileName : !COMMAND_NAME.test(fileName)) {
      blocked = 'Use letters, digits, - and _ in the name, and / for a subfolder.';
    }
    return {
      id,
      label: `${target === 'library' ? 'Prompt library' : `${TOOL_LABELS[target]} command`} (${scope})`,
      group: target === 'library' ? 'Text only' : TOOL_LABELS[target],
      path: `${folder}/${fileName}${EXTENSIONS[target]}`,
      api: promptsApi,
      global: scope === 'global' && target !== 'library',
      text: blocked ? null : plan.text,
      kind: KINDS[plan.kind],
      blocked,
      notes,
    };
  };
  return [
    ...data.commandFolders.map((folder) => option(folder.tool, folder.scope, folder.path)),
    ...data.libraryFolders.map((folder) => {
      const item = option('library', folder.scope, folder.path);
      return folder.problem ? { ...item, text: null, blocked: folder.problem } : item;
    }),
  ];
}
