import { readFileSync, existsSync, statSync } from 'node:fs';
import {
  basename,
  dirname,
  extname,
  join,
  relative,
  resolve as resolvePath,
  isAbsolute,
} from 'node:path';
import fg from 'fast-glob';
import { canonicalizePath } from '../canonicalPath.js';
import type { SkillsDirResult, SkillFile } from './types.js';

const SKILL_ENTRY_GLOB = '**/SKILL.md';

function readPreviewLines(filePath: string): string[] {
  try {
    const fd = readFileSync(filePath, 'utf-8');
    return fd
      .split('\n')
      .slice(0, 3)
      .map((line) => line.slice(0, 200));
  } catch {
    return [];
  }
}

function unquote(value: string): string {
  const trimmed = value.trim();
  return /^(['"]).*\1$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
}

/** Reads `name` and `description` from YAML frontmatter without a full YAML parse. */
export function readFrontmatter(content: string): { name?: string; description?: string } {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const out: { name?: string; description?: string } = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = line.match(/^(name|description):\s*(.*)$/);
    if (field && field[2] && !/^[>|]/.test(field[2]))
      out[field[1] as 'name' | 'description'] = unquote(field[2]);
  }
  return out;
}

function readHead(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf-8').slice(0, 4096);
  } catch {
    return '';
  }
}

export function skillSlugFromPath(filePath: string): string {
  return basename(filePath) === 'SKILL.md'
    ? basename(dirname(filePath))
    : basename(filePath, extname(filePath));
}

/**
 * Normalizes a user-supplied skill folder name. Returns null for names that
 * cannot be represented as a single safe path segment.
 */
export function sanitizeSkillSlug(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..') return null;
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('\0')) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(trimmed)) return null;
  return trimmed;
}

/**
 * True when `filePath` is reached through a symlink at or below `root`. Links
 * above the skills directory (such as `/tmp` on macOS) do not count.
 */
export function isLinkedSkillPath(root: string, filePath: string): boolean {
  const unlinked = join(canonicalizePath(dirname(root)), basename(root), relative(root, filePath));
  return canonicalizePath(filePath) !== unlinked;
}

export function toSkillFile(filePath: string, root: string = dirname(filePath)): SkillFile {
  let sizeBytes = 0;
  let lastModified = new Date(0).toISOString();

  try {
    const stat = statSync(filePath);
    sizeBytes = stat.size;
    lastModified = stat.mtime.toISOString();
  } catch {
    // use defaults
  }

  const head = readHead(filePath);
  const meta = readFrontmatter(head);
  const fallbackName = skillSlugFromPath(filePath);
  const firstParagraph = head
    .replace(/^---[\s\S]*?---/, '')
    .split(/\r?\n/)
    .find((line) => line.trim() && !line.startsWith('#'));

  return {
    name: meta.name ?? fallbackName,
    description: meta.description ?? firstParagraph?.trim().slice(0, 300) ?? '',
    filename: basename(filePath),
    absolutePath: filePath,
    sizeBytes,
    lastModified,
    previewLines: readPreviewLines(filePath),
    realPath: canonicalizePath(filePath),
    isSymlink: isLinkedSkillPath(root, filePath),
  };
}

function scanDirectory(absolutePath: string): SkillFile[] {
  const cwd = isAbsolute(absolutePath) ? absolutePath : resolvePath(absolutePath);

  if (!existsSync(cwd)) {
    return [];
  }

  let stat;
  try {
    stat = statSync(cwd);
  } catch {
    return [];
  }

  if (stat.isFile()) {
    return extname(cwd).toLowerCase() === '.md' ? [toSkillFile(cwd, cwd)] : [];
  }

  let files: string[];
  try {
    files = fg.sync(SKILL_ENTRY_GLOB, {
      cwd,
      absolute: true,
      onlyFiles: true,
      dot: true,
    });
  } catch {
    return [];
  }

  return files.map((file) => toSkillFile(file, cwd)).sort((a, b) => a.name.localeCompare(b.name));
}

export function scanSkillsDir(absolutePath: string, scope: 'global' | 'project'): SkillsDirResult {
  const cleanPath = absolutePath.replace(/\/\*{2,}$/, '');

  const skills = scanDirectory(cleanPath);

  return {
    absolutePath: cleanPath,
    scope,
    skills,
  };
}
