import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { canonicalizePath } from '../canonicalPath.js';
import { isInside, type SkillAccessChecker } from './skillAccess.js';
import { runOperation } from './operations.js';
import {
  assertNoSkillConflict,
  readSkillSnapshot,
  skillBackupHooks,
  type SafeSkillWriteOptions,
  type WriteRecord,
} from './skillsWriter.js';

export const MAX_COPY_FILES = 500;
export const MAX_COPY_BYTES = 50 * 1024 * 1024;
/** Bounds the walk when links inside a folder multiply directories. */
const MAX_COPY_DIRS = 2000;
const IGNORED_NAMES = new Set(['.git', 'node_modules']);
const SKILL_MD = 'SKILL.md';

export class SkillCopyError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'SkillCopyError';
  }
}

export type SkipReason = 'outside_source' | 'broken_link' | 'link_cycle' | 'not_regular_file';

export interface SkippedFile {
  path: string;
  reason: SkipReason;
}

interface SourceFile {
  /** Path relative to the skill folder, with `/` separators. */
  path: string;
  data: Buffer;
  executable: number;
}

interface PlannedFile extends SourceFile {
  destinationPath: string;
  realPath: string;
  scope: 'global' | 'project';
  exists: boolean;
}

export interface FolderCopyPlan {
  files: PlannedFile[];
  skipped: SkippedFile[];
  totalBytes: number;
}

export interface CopiedFile {
  path: string;
  size: number;
  status: 'created' | 'overwritten' | 'unchanged';
  backupPath: string | null;
}

function tooLarge(message: string): SkillCopyError {
  return new SkillCopyError(413, 'too_large', message);
}

function isIgnored(path: string): boolean {
  return path.split(sep).some((part) => IGNORED_NAMES.has(part));
}

/** Reads the skill folder without ever leaving it. SKILL.md comes from `content`. */
function collectSource(
  root: string,
  skillPath: string,
  content: string,
): { files: SourceFile[]; skipped: SkippedFile[]; totalBytes: number } {
  const files: SourceFile[] = [];
  const skipped: SkippedFile[] = [];
  let totalBytes = 0;
  let dirCount = 0;

  function add(path: string, data: Buffer, mode: number): void {
    totalBytes += data.length;
    if (files.length >= MAX_COPY_FILES) {
      throw tooLarge(`Skill folder has more than ${MAX_COPY_FILES} files`);
    }
    if (totalBytes > MAX_COPY_BYTES) {
      throw tooLarge(`Skill folder is larger than ${MAX_COPY_BYTES / 1024 / 1024} MB`);
    }
    files.push({ path, data, executable: mode & 0o111 });
  }

  add(SKILL_MD, Buffer.from(content, 'utf-8'), statSync(skillPath).mode);

  function walk(dir: string, prefix: string, ancestors: Set<string>): void {
    if (++dirCount > MAX_COPY_DIRS) throw tooLarge('Skill folder has too many directories');
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (IGNORED_NAMES.has(entry.name)) continue;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (path === SKILL_MD) continue;

      let real = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        try {
          real = realpathSync.native(real);
        } catch {
          skipped.push({ path, reason: 'broken_link' });
          continue;
        }
        if (!isInside(real, root) || isIgnored(relative(root, real))) {
          skipped.push({ path, reason: 'outside_source' });
          continue;
        }
      }

      const stat = statSync(real);
      if (stat.isDirectory()) {
        if (ancestors.has(real)) skipped.push({ path, reason: 'link_cycle' });
        else walk(real, path, new Set([...ancestors, real]));
      } else if (stat.isFile()) {
        if (totalBytes + stat.size > MAX_COPY_BYTES) {
          throw tooLarge(`Skill folder is larger than ${MAX_COPY_BYTES / 1024 / 1024} MB`);
        }
        add(path, readFileSync(real), stat.mode);
      } else {
        skipped.push({ path, reason: 'not_regular_file' });
      }
    }
  }

  walk(root, '', new Set([root]));
  return { files, skipped, totalBytes };
}

/** A destination must not be a directory, nor have a file where a folder is needed. */
function assertFileCanExist(path: string, relativePath: string): boolean {
  if (existsSync(path)) {
    if (statSync(path).isFile()) return true;
  } else {
    let parent = dirname(path);
    while (!existsSync(parent) && parent !== dirname(parent)) parent = dirname(parent);
    if (statSync(parent).isDirectory()) return false;
  }
  throw new SkillCopyError(
    400,
    'destination_type_mismatch',
    `Destination has a file/folder clash at "${relativePath}"`,
  );
}

/** Runs every check for a folder copy. Nothing is written. */
export function planFolderCopy(input: {
  sourcePath: string;
  destinationPath: string;
  content: string;
  access: SkillAccessChecker;
  confirmGlobal: boolean;
}): FolderCopyPlan {
  const { access } = input;
  const sourceRoot = canonicalizePath(dirname(input.sourcePath));
  const destinationFolder = dirname(input.destinationPath);
  const destinationRoot = canonicalizePath(destinationFolder);

  if (access.containsSkillsDir(sourceRoot) || access.containsSkillsDir(destinationRoot)) {
    throw new SkillCopyError(
      400,
      'invalid_request',
      'A skills directory itself cannot be copied as, or over, a single skill folder',
    );
  }
  if (isInside(destinationRoot, sourceRoot) || isInside(sourceRoot, destinationRoot)) {
    throw new SkillCopyError(400, 'same_path', 'Cannot copy a skill folder into itself');
  }

  const source = collectSource(sourceRoot, input.sourcePath, input.content);
  const seen = new Set<string>();

  const files = source.files.map((file): PlannedFile => {
    const destinationPath = join(destinationFolder, file.path);
    const target = access.resolve(destinationPath);
    if (!target) {
      throw new SkillCopyError(
        403,
        'path_not_allowed',
        `Destination "${file.path}" is not within a registry-declared skills directory`,
      );
    }
    if (target.requiresGlobalConfirm && !input.confirmGlobal) {
      throw new SkillCopyError(
        403,
        'readonly',
        `Destination "${file.path}" is a global skill; "confirmGlobal" must be true`,
      );
    }
    // SKILL.md may be a link to another registered skill, as for a single-file
    // copy. Any other link leaving the folder would silently change other skills.
    const escapes = file.path !== SKILL_MD && !isInside(target.realPath, destinationRoot);
    if (escapes || isInside(target.realPath, sourceRoot) || seen.has(target.realPath)) {
      throw new SkillCopyError(
        400,
        'unsafe_destination',
        `Destination "${file.path}" is a link that would overwrite another file`,
      );
    }
    seen.add(target.realPath);
    return {
      ...file,
      destinationPath,
      realPath: target.realPath,
      scope: target.requiresGlobalConfirm ? 'global' : 'project',
      exists: assertFileCanExist(target.realPath, file.path),
    };
  });

  return { files, skipped: source.skipped, totalBytes: source.totalBytes };
}

export function summarizePlan(plan: FolderCopyPlan) {
  return {
    files: plan.files.map((f) => ({
      path: f.path,
      size: f.data.length,
      exists: f.exists,
      unchanged: isUnchanged(f),
    })),
    skipped: plan.skipped,
    totalBytes: plan.totalBytes,
  };
}

function isUnchanged(file: PlannedFile): boolean {
  if (!existsSync(file.realPath)) return false;
  const stat = statSync(file.realPath);
  return (
    stat.size === file.data.length &&
    (stat.mode & 0o111) === file.executable &&
    readFileSync(file.realPath).equals(file.data)
  );
}

/**
 * Writes a checked plan as one operation. Extra destination files are left alone.
 * SKILL.md goes last so an interrupted copy into a new folder is not picked up as a skill.
 */
export function executeFolderCopy(
  plan: FolderCopyPlan,
  options: SafeSkillWriteOptions,
  record: WriteRecord,
): { files: CopiedFile[]; operationId: string | null } {
  const skill = plan.files.find((f) => f.path === SKILL_MD);
  const ordered = [...plan.files.filter((f) => f !== skill), ...(skill ? [skill] : [])];
  const unchanged = plan.files.filter(isUnchanged).map((file) => file.path);

  const { operationId, targets } = runOperation(
    { ...record, details: { unchanged, skipped: plan.skipped } },
    ordered.map((file) => {
      const currentMode = existsSync(file.realPath) ? statSync(file.realPath).mode & 0o777 : null;
      const mode = ((currentMode ?? 0o644 & ~process.umask()) & ~0o111) | file.executable;
      return {
        ...skillBackupHooks(file.realPath),
        logicalId: `skill:${file.destinationPath}`,
        path: file.destinationPath,
        realPath: file.realPath,
        scope: file.scope,
        agent: record.agent,
        after: { content: file.data, mode },
        check: (before) => {
          if (file === skill) {
            assertNoSkillConflict(
              { ...readSkillSnapshot(file.realPath), path: file.destinationPath },
              options,
            );
          }
          if (before.state !== 'missing' && !file.exists) {
            throw new SkillCopyError(
              409,
              'conflict',
              `"${file.path}" was created on disk during the copy, so nothing was copied`,
            );
          }
        },
      };
    }),
  );

  return {
    operationId,
    files: ordered.map((file, index) => ({
      path: file.path,
      size: file.data.length,
      status: !targets[index].changed
        ? 'unchanged'
        : targets[index].before.state === 'missing'
          ? 'created'
          : 'overwritten',
      backupPath: targets[index].backupPath,
    })),
  };
}
