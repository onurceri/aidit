import { existsSync, readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import type { LibraryFolder, LibraryPrompt, PromptScope } from '../../../shared/prompts.js';
import { canonicalizePath } from '../canonicalPath.js';
import { DATA_DIR } from '../dataDir.js';
import { MAX_TEXT_BYTES, type TextTarget } from '../routes/textFiles.js';
import { getWorkspaceDir } from '../workspace.js';
import { parsePrompt } from './commandFormat.js';

const MAX_PROMPTS = 1000;
/** One visible Markdown file directly in the folder. */
// eslint-disable-next-line no-control-regex
const FILE_NAME = /^[^./\\\u0000-\u001F][^/\\\u0000-\u001F]{0,199}\.md$/i;

/** Documented in docs/prompts.md. */
export function libraryRoots(): Record<PromptScope, string> {
  return {
    global: join(canonicalizePath(DATA_DIR), 'prompts'),
    project: join(canonicalizePath(getWorkspaceDir()), '.aidit', 'prompts'),
  };
}

/** A repository can ship its folder as a link, so a linked folder is never used. */
function folderProblem(root: string): string | null {
  return canonicalizePath(root) === root
    ? null
    : 'This folder is a link to another place, so aidit does not use it.';
}

function toPrompt(scope: PromptScope, root: string, fileName: string): LibraryPrompt | null {
  const path = join(root, fileName);
  const prompt: LibraryPrompt = {
    id: `library:${scope}:${fileName}`,
    scope,
    path,
    fileName,
    title: fileName.replace(/\.md$/i, ''),
    problem: null,
    sizeBytes: 0,
    lastModified: null,
  };
  try {
    const stat = lstatSync(path);
    if (stat.isDirectory()) return null;
    prompt.sizeBytes = stat.size;
    prompt.lastModified = stat.mtime.toISOString();
    if (!stat.isFile()) prompt.problem = 'This is a link. aidit only opens regular files here.';
    else if (stat.size > MAX_TEXT_BYTES) prompt.problem = 'The file is larger than 1 MB.';
    else {
      prompt.title =
        parsePrompt('library', readFileSync(path, 'utf-8')).description.trim() || prompt.title;
    }
  } catch {
    prompt.problem = 'The file could not be read. Check its permissions.';
  }
  return prompt;
}

export function listLibrary(): { prompts: LibraryPrompt[]; folders: LibraryFolder[] } {
  const prompts: LibraryPrompt[] = [];
  const folders: LibraryFolder[] = [];
  for (const [scope, root] of Object.entries(libraryRoots()) as [PromptScope, string][]) {
    const folder = { scope, path: root, exists: existsSync(root), problem: folderProblem(root) };
    folders.push(folder);
    if (!folder.exists || folder.problem) continue;
    try {
      const names = readdirSync(root).filter((name) => FILE_NAME.test(name));
      for (const name of names.slice(0, MAX_PROMPTS)) {
        const prompt = toPrompt(scope, root, name);
        if (prompt) prompts.push(prompt);
      }
    } catch {
      folder.problem = 'This folder could not be read. Check its permissions.';
    }
  }
  return {
    prompts: prompts.sort(
      (a, b) => a.title.localeCompare(b.title) || a.scope.localeCompare(b.scope),
    ),
    folders,
  };
}

export function resolveLibraryPrompt(id: string): TextTarget | null {
  const match = /^library:(global|project):(.+)$/s.exec(id);
  if (!match || !FILE_NAME.test(match[2])) return null;
  const root = libraryRoots()[match[1] as PromptScope];
  const path = join(root, match[2]);
  // Neither the folder nor the file may be a link.
  if (canonicalizePath(path) !== path) return null;
  return { path, realPath: path, requiresGlobalConfirm: false };
}
