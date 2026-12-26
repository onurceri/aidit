/** Prompt library and slash command contract shared by backend and frontend. */

export type PromptScope = 'global' | 'project';
export type CommandTool = 'claude-code' | 'gemini-cli';

export interface PromptFileInfo {
  id: string;
  scope: PromptScope;
  path: string;
  /** Why the file can't be opened or used, or null. */
  problem: string | null;
  sizeBytes: number;
  lastModified: string | null;
}

/** A Markdown file in one of the library folders. The file is the only copy of the prompt. */
export interface LibraryPrompt extends PromptFileInfo {
  fileName: string;
  title: string;
}

export interface LibraryFolder {
  scope: PromptScope;
  path: string;
  exists: boolean;
  /** Why the folder can't be used, or null. */
  problem: string | null;
}

/** One way to start a prompt by typing `/name` in a tool. */
export interface CommandEntry extends PromptFileInfo {
  tool: CommandTool;
  /** A skill is listed as a pointer: it is opened and copied on the Skills page. */
  source: 'command' | 'skill';
  invocation: string;
  realPath: string | null;
  isLink: boolean;
  description: string;
  argumentHint: string;
  /** Placeholders in the text, as written there. */
  parameters: string[];
  /** Precedence between entries that share a name, and other limits. */
  notes: string[];
}

export interface CommandFolder {
  tool: CommandTool;
  scope: PromptScope;
  path: string;
}

export interface PromptsResponse {
  workspaceDir: string;
  library: LibraryPrompt[];
  libraryFolders: LibraryFolder[];
  commands: CommandEntry[];
  commandFolders: CommandFolder[];
  /** Skills and commands whose file says the user can't start them. */
  hiddenCommands: string[];
  /** True when there are more command files than aidit lists. */
  truncated: boolean;
}

export type CopyTargetKind = CommandTool | 'library';

/** What copying to one kind of destination would write. */
export interface CopyPlan {
  /** The whole new file, or null when `problems` stop it. */
  text: string | null;
  kind: 'direct' | 'converted' | 'text_only';
  problems: string[];
  notes: string[];
}

/** Sent along with the text of a prompt or command. */
export interface PromptDetails {
  /** The prompt without its frontmatter or TOML around it. */
  prompt: string;
  copies: Record<CopyTargetKind, CopyPlan>;
}
