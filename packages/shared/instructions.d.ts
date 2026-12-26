/** Instruction file contract (AGENTS.md, CLAUDE.md) shared by backend and frontend. */

export interface InstructionReader {
  agentId: 'claude-code' | 'codex' | 'other';
  label: string;
  /** When the agent reads the file, according to its documentation. */
  note: string;
}

/**
 * `ok`: readable. `broken_link`: the link has no target. `outside`: the link leaves the
 * allowed folders and is not followed. `unreadable`: the file or its folder can't be read.
 */
export type InstructionStatus = 'ok' | 'broken_link' | 'outside' | 'unreadable';

/** One place an agent looks at. Several can lead to the same real file. */
export interface InstructionLocation {
  id: string;
  fileName: string;
  scope: 'global' | 'project';
  /** Folder relative to the workspace with `/` separators, empty for its root; null for global. */
  folder: string | null;
  absolutePath: string;
  isLink: boolean;
  readers: InstructionReader[];
}

/** One real file: the unit that is opened, compared and written. */
export interface InstructionFile {
  /** Id of the first location. */
  id: string;
  status: InstructionStatus;
  realPath: string | null;
  sizeBytes: number;
  lastModified: string | null;
  /** Writing it changes something outside the selected workspace. */
  requiresGlobalConfirm: boolean;
  locations: InstructionLocation[];
}

export type InstructionScanLimit = 'home_folder' | 'depth' | 'directories' | 'files';

export interface InstructionsResponse {
  workspaceDir: string;
  files: InstructionFile[];
  /** Documented places that have no file yet. */
  available: InstructionLocation[];
  /** Why the workspace was not searched completely. Empty when it was. */
  limits: InstructionScanLimit[];
  /** Folders that could not be opened, relative to the workspace. */
  unreadableFolders: string[];
}
