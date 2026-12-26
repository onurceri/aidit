import { Router } from 'express';
import type { PromptsResponse } from '../../../shared/prompts.js';
import { canonicalizePath } from '../canonicalPath.js';
import { describePrompt, parsePrompt } from '../prompts/commandFormat.js';
import { commandFormatOf, listCommands, resolveCommand } from '../prompts/commands.js';
import { listLibrary, resolveLibraryPrompt } from '../prompts/library.js';
import { watchLinkTargets } from '../watcher/textWatcher.js';
import { getWorkspaceDir } from '../workspace.js';
import { addTextFileRoutes } from './textFiles.js';

const router: ReturnType<typeof Router> = Router();

router.get('/', (_req, res) => {
  const library = listLibrary();
  const commands = listCommands();
  watchLinkTargets(
    commands.commands.flatMap((entry) =>
      entry.source === 'command' && entry.isLink && entry.realPath ? [entry.realPath] : [],
    ),
  );
  const response: PromptsResponse = {
    workspaceDir: canonicalizePath(getWorkspaceDir()),
    library: library.prompts,
    libraryFolders: library.folders,
    commands: commands.commands,
    commandFolders: commands.folders,
    hiddenCommands: commands.hidden,
    truncated: commands.truncated,
  };
  res.status(200).json(response);
});

const formatOf = (id: string) => commandFormatOf(id) ?? 'library';

addTextFileRoutes(router, {
  resolve: (id) => (id.startsWith('library:') ? resolveLibraryPrompt(id) : resolveCommand(id)),
  validate: (content, id) => {
    if (formatOf(id) !== 'gemini-cli') return null;
    const { error } = parsePrompt('gemini-cli', content);
    return error && `Gemini CLI could not load this file. ${error}`;
  },
  details: (content, id) => {
    const file = id.slice(id.indexOf(':', id.indexOf(':') + 1) + 1);
    return describePrompt(formatOf(id), content, file.replace(/\.(?:md|toml)$/i, ''));
  },
  owner: (id) =>
    id.startsWith('library:')
      ? { area: 'prompt', agent: null }
      : { area: 'command', agent: commandFormatOf(id) ?? null },
  canDelete: (id) => id.startsWith('library:'),
});

export default router;
