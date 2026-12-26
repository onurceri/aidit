import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { InstructionLocation, InstructionReader } from '../../../shared/instructions.js';

/*
 * Where agents read instruction files, checked against their documentation on 2026-12-26:
 *   Claude Code  https://code.claude.com/docs/en/memory
 *   Codex        https://learn.chatgpt.com/docs/agent-configuration/agents-md
 *   AGENTS.md    https://agents.md
 * docs/instruction-files.md has the same rules as a table. Update both together.
 */

export type LocationBase = Omit<InstructionLocation, 'isLink'>;

const claude = (note: string): InstructionReader => ({
  agentId: 'claude-code',
  label: 'Claude Code',
  note,
});
const codex = (note: string): InstructionReader => ({
  agentId: 'codex',
  label: 'OpenAI Codex',
  note,
});

const OTHER_AGENTS: InstructionReader = {
  agentId: 'other',
  label: 'Other AGENTS.md tools',
  note: 'Other tools say they support AGENTS.md. aidit has not checked which folders each one reads.',
};

const CLAUDE_READS_AGENTS =
  'From version 2.1.277, and by default only when there is no CLAUDE.md in the folder it starts in or above it.';

/** File names searched for in every project folder. */
export const PROJECT_FILE_NAMES = [
  'AGENTS.md',
  'AGENTS.override.md',
  'CLAUDE.md',
  'CLAUDE.local.md',
];

function projectReaders(fileName: string, folder: string): InstructionReader[] {
  const root = folder === '' || folder === '.claude';
  const claudeNote = root
    ? 'Loaded when it starts in this workspace or a folder below it.'
    : 'Loaded when it starts in this folder or below it, or once it works on a file here.';
  const codexNote = root
    ? 'Loaded when it starts in this workspace or a folder below it.'
    : 'Loaded only when it starts in this folder or below it.';

  switch (fileName) {
    case 'AGENTS.md':
      return [
        codex(`${codexNote} Skipped if the folder has an AGENTS.override.md.`),
        claude(CLAUDE_READS_AGENTS),
        OTHER_AGENTS,
      ];
    case 'AGENTS.override.md':
      return [codex(`${codexNote} Used instead of AGENTS.md in the same folder.`)];
    default:
      return [claude(claudeNote)];
  }
}

const GLOBAL_FILES: { id: string; path: string[]; readers: InstructionReader[] }[] = [
  {
    id: 'global:claude',
    path: ['.claude', 'CLAUDE.md'],
    readers: [claude('Loaded in every project, before the project files.')],
  },
  {
    id: 'global:codex',
    path: ['.codex', 'AGENTS.md'],
    readers: [
      codex(
        'Loaded in every project, before the project files. Skipped if AGENTS.override.md exists.',
      ),
    ],
  },
  {
    id: 'global:codex-override',
    path: ['.codex', 'AGENTS.override.md'],
    readers: [codex('Used in every project instead of the global AGENTS.md.')],
  },
];

export function globalLocations(): LocationBase[] {
  return GLOBAL_FILES.map(({ id, path, readers }) => ({
    id,
    fileName: path[path.length - 1],
    scope: 'global',
    folder: null,
    absolutePath: join(homedir(), ...path),
    readers,
  }));
}

/** `relativePath` uses `/` separators and must already be known to stay in the workspace. */
export function projectLocation(workspaceDir: string, relativePath: string): LocationBase {
  const fileName = basename(relativePath);
  const parent = dirname(relativePath);
  const folder = parent === '.' ? '' : parent;
  return {
    id: `project:${relativePath}`,
    fileName,
    scope: 'project',
    folder,
    absolutePath: join(workspaceDir, relativePath),
    readers: projectReaders(fileName, folder),
  };
}
