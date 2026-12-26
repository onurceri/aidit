import type {
  InstructionFile,
  InstructionLocation,
  InstructionReader,
  InstructionScanLimit,
  InstructionStatus,
} from '../../../shared/instructions.js';

export interface InstructionFilter {
  agentId: InstructionReader['agentId'] | '';
  scope: InstructionLocation['scope'] | '';
  /** Folder relative to the workspace; null for every folder. */
  folder: string | null;
}

export const NO_FILTER: InstructionFilter = { agentId: '', scope: '', folder: null };

/** A file matches when any single one of its locations matches every filter. */
export function filterInstructions(
  files: InstructionFile[],
  { agentId, scope, folder }: InstructionFilter,
): InstructionFile[] {
  return files.filter((file) =>
    file.locations.some(
      (location) =>
        (!agentId || location.readers.some((reader) => reader.agentId === agentId)) &&
        (!scope || location.scope === scope) &&
        (folder === null || location.folder === folder),
    ),
  );
}

export function folderLabel(folder: string | null): string {
  if (folder === null) return 'Global';
  return folder === '' ? 'Project root' : folder;
}

export function instructionFolders(files: InstructionFile[]): string[] {
  const folders = files.flatMap((file) => file.locations.map((location) => location.folder));
  return [...new Set(folders.filter((folder) => folder !== null))].sort();
}

export function instructionReaders(files: InstructionFile[]): InstructionReader[] {
  const readers = files.flatMap((file) => file.locations.flatMap((location) => location.readers));
  return [...new Map(readers.map((reader) => [reader.agentId, reader])).values()];
}

export function locationLabel(location: InstructionLocation): string {
  return location.folder ? `${location.folder}/${location.fileName}` : location.fileName;
}

export function statusText(status: InstructionStatus): string | null {
  switch (status) {
    case 'ok':
      return null;
    case 'broken_link':
      return 'This is a link to a file that does not exist.';
    case 'outside':
      return 'This link leads out of the project or to something that is not a text file, so aidit does not open it.';
    case 'unreadable':
      return 'aidit is not allowed to read this file. Check its permissions.';
  }
}

export function limitText(limit: InstructionScanLimit): string {
  switch (limit) {
    case 'home_folder':
      return 'The selected project is your home folder, so only its top level was searched. Choose a project folder in Settings.';
    case 'depth':
      return 'Folders more than 8 levels deep were not searched.';
    case 'directories':
      return 'The search stopped after 5,000 folders.';
    case 'files':
      return 'Only the first 500 files are shown.';
  }
}
