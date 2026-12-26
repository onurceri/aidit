import { readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import type {
  CommandEntry,
  CommandFolder,
  CommandTool,
  PromptScope,
} from '../../../shared/prompts.js';
import { canonicalizePath } from '../canonicalPath.js';
import { getEnabledPaths } from '../registry/pathRegistry.js';
import { MAX_TEXT_BYTES, type TextTarget } from '../routes/textFiles.js';
import { scanSkillsDir } from '../scanner/skillsScanner.js';
import { getWorkspaceDir } from '../workspace.js';
import { entryBase, isInside } from '../writer/skillAccess.js';
import { hasSymlinkComponent } from '../writer/skillsWriter.js';
import { parsePrompt } from './commandFormat.js';

const MAX_DEPTH = 6;
const MAX_COMMANDS = 1000;

export const COMMAND_EXTENSIONS: Record<CommandTool, string> = {
  'claude-code': '.md',
  'gemini-cli': '.toml',
};
const TOOL_FOLDERS: Record<CommandTool, string> = {
  'claude-code': '.claude/commands',
  'gemini-cli': '.gemini/commands',
};

interface CommandRoot extends CommandFolder {
  realRoot: string;
}

/** Documented in docs/prompts.md. */
export function commandRoots(): CommandRoot[] {
  const workspace = canonicalizePath(getWorkspaceDir());
  const home = canonicalizePath(homedir());
  const roots: CommandRoot[] = [];
  for (const [tool, folder] of Object.entries(TOOL_FOLDERS) as [CommandTool, string][]) {
    const add = (scope: PromptScope, base: string) => {
      const path = join(base, folder);
      roots.push({ tool, scope, path, realRoot: canonicalizePath(path) });
    };
    add('global', home);
    // With the home folder as the workspace both are the same folder.
    if (workspace !== home) add('project', workspace);
  }
  return roots;
}

interface AuthorizedCommand {
  realPath: string;
  requiresGlobalConfirm: boolean;
}

/**
 * The real file behind a command, or null when a link leads anywhere but another commands
 * folder. A project folder only counts when it really is inside the project.
 */
function authorize(
  root: CommandRoot,
  path: string,
  roots: CommandRoot[],
): AuthorizedCommand | null {
  const realPath = canonicalizePath(path);
  if (hasSymlinkComponent(realPath)) return null;
  if (extname(realPath).toLowerCase() !== COMMAND_EXTENSIONS[root.tool]) return null;
  const workspace = canonicalizePath(getWorkspaceDir());
  const holder = roots.filter(
    (other) =>
      isInside(realPath, other.realRoot) &&
      (other.scope === 'global' || isInside(other.realRoot, workspace)),
  );
  if (holder.length === 0) return null;
  return {
    realPath,
    requiresGlobalConfirm:
      root.scope === 'global' || holder.some((other) => other.scope === 'global'),
  };
}

function findFiles(root: CommandRoot): { files: string[]; truncated: boolean } {
  const files: string[] = [];
  let truncated = false;
  const visit = (folder: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(join(root.path, folder), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH) visit(path, depth + 1);
        else truncated = true;
      } else if (extname(entry.name) === COMMAND_EXTENSIONS[root.tool]) {
        if (files.length < MAX_COMMANDS) files.push(path);
        else truncated = true;
      }
    }
  };
  visit('', 0);
  return { files, truncated };
}

const invocationOf = (path: string) =>
  `/${path.slice(0, -extname(path).length).replaceAll('/', ':')}`;

interface ListedCommand extends CommandEntry {
  userInvocable: boolean;
}

function toCommand(root: CommandRoot, file: string, roots: CommandRoot[]): ListedCommand {
  const path = join(root.path, file);
  const target = authorize(root, path, roots);
  const entry: ListedCommand = {
    id: `${root.tool}:${root.scope}:${file}`,
    tool: root.tool,
    source: 'command',
    invocation: invocationOf(file),
    scope: root.scope,
    path,
    realPath: target?.realPath ?? null,
    isLink: target !== null && target.realPath !== path,
    description: '',
    argumentHint: '',
    parameters: [],
    notes: [],
    problem: null,
    sizeBytes: 0,
    lastModified: null,
    userInvocable: true,
  };
  if (!target) {
    entry.problem =
      'This is a link to a file outside the commands folders, so aidit does not open it.';
    return entry;
  }
  try {
    const stat = statSync(target.realPath);
    entry.sizeBytes = stat.size;
    entry.lastModified = stat.mtime.toISOString();
    if (!stat.isFile()) entry.problem = 'This is not a regular file.';
    else if (stat.size > MAX_TEXT_BYTES) entry.problem = 'The file is larger than 1 MB.';
    else {
      const parsed = parsePrompt(root.tool, readFileSync(target.realPath, 'utf-8'));
      entry.description = parsed.description;
      entry.argumentHint = parsed.argumentHint;
      entry.parameters = parsed.parameters;
      entry.userInvocable = parsed.userInvocable;
      if (parsed.error) entry.notes.push(`The file may not work. ${parsed.error}`);
    }
  } catch {
    entry.problem = 'The file could not be read, or a link to it is broken.';
  }
  return entry;
}

/** Claude Code skills that can be typed as a command. Linked copies of one skill count once. */
function listSkillCommands(): ListedCommand[] {
  const skills = new Map<string, ListedCommand>();
  const folders = getEnabledPaths().filter(
    (entry) => entry.agent === 'claude-code' && entry.type === 'skills-dir',
  );
  for (const folder of folders) {
    const scope = folder.scope === 'project' ? 'project' : 'global';
    const base = entryBase(folder);
    for (const skill of scanSkillsDir(base, scope).skills) {
      const realPath = skill.realPath ?? skill.absolutePath;
      const known = skills.get(realPath);
      if (known) {
        known.notes.push(`Also linked from ${skill.absolutePath}.`);
        continue;
      }
      let content: string;
      try {
        if (statSync(realPath).size > MAX_TEXT_BYTES) continue;
        content = readFileSync(realPath, 'utf-8');
      } catch {
        continue;
      }
      const parsed = parsePrompt('claude-code', content);
      const folderName = basename(dirname(skill.absolutePath));
      skills.set(realPath, {
        id: `skill:${skill.absolutePath}`,
        tool: 'claude-code',
        source: 'skill',
        invocation: `/${skill.name}`,
        scope,
        path: skill.absolutePath,
        realPath,
        isLink: skill.isSymlink ?? false,
        description: parsed.description || skill.description,
        argumentHint: parsed.argumentHint,
        parameters: parsed.parameters,
        notes: skill.name === folderName ? [] : [`Its folder name also starts it: /${folderName}.`],
        problem: null,
        sizeBytes: skill.sizeBytes,
        lastModified: skill.lastModified,
        userInvocable: parsed.userInvocable,
      });
    }
  }
  return [...skills.values()];
}

/** Adds what the documentation says about entries of one tool that share a name. */
function notePrecedence(entries: CommandEntry[]): void {
  const byName = new Map<string, CommandEntry[]>();
  for (const entry of entries) {
    const key = `${entry.tool} ${entry.invocation}`;
    byName.set(key, [...(byName.get(key) ?? []), entry]);
  }
  for (const group of byName.values()) {
    const skills = group.filter((entry) => entry.source === 'skill');
    const commands = group.filter((entry) => entry.source === 'command');
    if (skills.length > 0) {
      for (const command of commands) {
        command.notes.push('Not used: a skill with the same name comes first in Claude Code.');
      }
      if (commands.length > 0) {
        skills.forEach((s) => s.notes.push('Comes before a command file with the same name.'));
      }
      if (new Set(skills.map((skill) => skill.scope)).size > 1) {
        for (const skill of skills) {
          skill.notes.push(
            skill.scope === 'global'
              ? 'Comes before the project skill with the same name.'
              : 'Not used: your personal skill with the same name comes first in Claude Code.',
          );
        }
      }
    } else if (commands.length > 1) {
      for (const command of commands) {
        command.notes.push(
          command.tool === 'claude-code'
            ? 'A personal and a project command share this name. Claude Code’s documentation does not say which one it uses.'
            : command.scope === 'project'
              ? 'Comes before your global command with the same name.'
              : 'Not used in this project: its own command with the same name comes first in Gemini CLI.',
        );
      }
    }
  }
}

export interface CommandList {
  commands: CommandEntry[];
  folders: CommandFolder[];
  hidden: string[];
  truncated: boolean;
}

export function listCommands(): CommandList {
  const roots = commandRoots();
  let truncated = false;
  const listed = roots.flatMap((root) => {
    const found = findFiles(root);
    truncated ||= found.truncated;
    return found.files.map((file) => toCommand(root, file, roots));
  });
  listed.push(...listSkillCommands());

  const commands: CommandEntry[] = [];
  const hidden: string[] = [];
  for (const { userInvocable, ...entry } of listed) {
    if (userInvocable) commands.push(entry);
    else hidden.push(entry.path);
  }
  notePrecedence(commands);
  return {
    commands: commands.sort(
      (a, b) =>
        a.invocation.localeCompare(b.invocation) ||
        a.tool.localeCompare(b.tool) ||
        a.path.localeCompare(b.path),
    ),
    folders: roots.map(({ tool, scope, path }) => ({ tool, scope, path })),
    hidden,
    truncated,
  };
}

/** Names for new files. Existing files with other names can still be opened. */
const NEW_COMMAND = /^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,63}\/){0,5}[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function commandFormatOf(id: string): CommandTool | null {
  const tool = id.split(':', 1)[0];
  return tool === 'claude-code' || tool === 'gemini-cli' ? tool : null;
}

/** Skills have no target here: the Skills page owns them. */
export function resolveCommand(id: string): TextTarget | null {
  const tool = commandFormatOf(id);
  const match = /^[^:]+:(global|project):(.+)$/s.exec(id);
  if (!tool || !match) return null;
  const roots = commandRoots();
  const root = roots.find((item) => item.tool === tool && item.scope === match[1]);
  if (!root) return null;
  const file = match[2];
  const extension = COMMAND_EXTENSIONS[tool];
  const isNew = file.endsWith(extension) && NEW_COMMAND.test(file.slice(0, -extension.length));
  // Any other name has to be one the folder really contains.
  if (!isNew && !findFiles(root).files.includes(file)) return null;
  const path = join(root.path, file);
  const target = authorize(root, path, roots);
  return target && { path, ...target };
}
