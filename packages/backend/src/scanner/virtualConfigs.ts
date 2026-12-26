import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { getEntryById } from '../db/pathRegistry.js';
import { getWorkspaceDir } from '../workspace.js';
import { canonicalizePath } from '../canonicalPath.js';
import { SafeWriteError } from '../writer/errors.js';
import { isGlobPattern, expandGlob, resolvePath } from './pathResolver.js';
import { readConfigFile } from './configParser.js';
import { detectFormat, parseContent, serializeContent } from './formats.js';
import type { ConfigFormat } from './types.js';

/**
 * Built-in entries whose physical path is a container for virtual subconfigs:
 * - Claude Code local project servers live inside `~/.claude.json` under
 *   `projects[absWorkspace].mcpServers`.
 * - Continue project MCP files are glob matches under `.continue/mcpServers/*.yaml`.
 *
 * Those parent entries are never read or written directly. Each discovered
 * subconfig gets a deterministic, verifiable id derived from the parent id and
 * a hash of the physical target (workspace path for Claude, matched file path
 * for Continue). Resolution recomputes the id from the current workspace/glob
 * so a virtual id from one project can never target another project.
 */
export const CLAUDE_LOCAL_PROJECT_ENTRY_ID = 'claude-code-local-project-mcp';
export const CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID = 'continue-project-mcp-servers';

const VIRTUAL_HASH_LENGTH = 16;
const VIRTUAL_HASH_RE = /^[0-9a-f]{16}$/;

export type VirtualConfigKind = 'claude-local-project' | 'continue-mcp-file';

export interface VirtualConfigTarget {
  kind: VirtualConfigKind;
  pathEntryId: string;
  parentEntryId: string;
  /** Absolute path of the physical file that owns the data. */
  physicalPath: string;
  /** Unique path shown to the UI (virtual fragment for Claude subconfigs). */
  absolutePath: string;
  scope: 'project';
  agent: string;
  workspaceDir: string;
}

/** Projection metadata passed to readConfig for Claude local project subconfigs. */
export interface ConfigProjection {
  kind: 'claude-local-project';
  physicalPath: string;
  workspaceDir: string;
}

export interface ResolvedConfigLocation {
  pathEntryId: string;
  physicalPath: string;
  absolutePath: string;
  scope: 'global' | 'project';
  agent: string | null;
  virtual?: VirtualConfigTarget;
}

export type ConfigLocationResolution =
  | { ok: true; location: ResolvedConfigLocation }
  | { ok: false; status: number; error: string; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function virtualHash(identity: string): string {
  return createHash('sha256').update(identity).digest('hex').slice(0, VIRTUAL_HASH_LENGTH);
}

function virtualIdFor(parentId: string, identity: string): string {
  return `${parentId}-${virtualHash(identity)}`;
}

function hasVirtualIdPrefix(id: string, parentId: string): boolean {
  const prefix = `${parentId}-`;
  if (!id.startsWith(prefix)) return false;
  return VIRTUAL_HASH_RE.test(id.slice(prefix.length));
}

export function isVirtualParentEntryId(id: string): boolean {
  return id === CLAUDE_LOCAL_PROJECT_ENTRY_ID || id === CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID;
}

export function claudeLocalVirtualId(parentId: string, workspaceDir: string): string {
  return virtualIdFor(parentId, resolve(workspaceDir));
}

export function continueFileVirtualId(parentId: string, physicalPath: string): string {
  return virtualIdFor(parentId, canonicalizePath(physicalPath));
}

export function makeClaudeLocalTarget(
  parentId: string,
  parentRawPath: string,
  workspaceDir: string,
): VirtualConfigTarget {
  const workspace = resolve(workspaceDir);
  const physicalPath = resolvePath(parentRawPath, workspace);
  return {
    kind: 'claude-local-project',
    pathEntryId: claudeLocalVirtualId(parentId, workspace),
    parentEntryId: parentId,
    physicalPath,
    absolutePath: `${physicalPath}#projects[${workspace}]`,
    scope: 'project',
    agent: 'claude-code',
    workspaceDir: workspace,
  };
}

export function makeContinueFileTarget(
  parentId: string,
  physicalPath: string,
  workspaceDir: string,
): VirtualConfigTarget {
  return {
    kind: 'continue-mcp-file',
    pathEntryId: continueFileVirtualId(parentId, physicalPath),
    parentEntryId: parentId,
    physicalPath,
    absolutePath: physicalPath,
    scope: 'project',
    agent: 'continue',
    workspaceDir: resolve(workspaceDir),
  };
}

export function projectionFromVirtual(
  target: VirtualConfigTarget | undefined,
): ConfigProjection | undefined {
  if (!target || target.kind !== 'claude-local-project') return undefined;
  return {
    kind: 'claude-local-project',
    physicalPath: target.physicalPath,
    workspaceDir: target.workspaceDir,
  };
}

/**
 * Recovers projection metadata from a virtual display path such as
 * `/home/u/.claude.json#projects[/abs/workspace]`, verifying the id hash so a
 * caller cannot point a Claude subconfig at an arbitrary workspace.
 */
export function projectionFromDisplayPath(
  pathEntryId: string,
  absolutePath: string,
): ConfigProjection | undefined {
  const marker = '#projects[';
  const markerIndex = absolutePath.indexOf(marker);
  if (markerIndex <= 0 || !absolutePath.endsWith(']')) return undefined;
  const physicalPath = absolutePath.slice(0, markerIndex);
  const workspaceDir = absolutePath.slice(markerIndex + marker.length, -1);
  if (claudeLocalVirtualId(CLAUDE_LOCAL_PROJECT_ENTRY_ID, workspaceDir) !== pathEntryId) {
    return undefined;
  }
  return { kind: 'claude-local-project', physicalPath, workspaceDir };
}

/**
 * Virtual subconfigs only exist while their container entry is registered and
 * enabled. There is deliberately no fallback path when the parent is missing,
 * disabled, or has been repurposed.
 */
function getEnabledVirtualParent(parentId: string, agent: string) {
  const parent = getEntryById(parentId);
  if (!parent || !parent.enabled) return null;
  if (parent.type !== 'mcp-config' || parent.agent !== agent || parent.scope !== 'project') {
    return null;
  }
  return parent;
}

export function resolveVirtualConfigTarget(
  pathEntryId: string,
  cwd?: string,
): VirtualConfigTarget | null {
  const workspaceDir = resolve(cwd ?? getWorkspaceDir());

  if (hasVirtualIdPrefix(pathEntryId, CLAUDE_LOCAL_PROJECT_ENTRY_ID)) {
    if (claudeLocalVirtualId(CLAUDE_LOCAL_PROJECT_ENTRY_ID, workspaceDir) !== pathEntryId) {
      return null;
    }
    const parent = getEnabledVirtualParent(CLAUDE_LOCAL_PROJECT_ENTRY_ID, 'claude-code');
    if (!parent) return null;
    return makeClaudeLocalTarget(parent.id, parent.path, workspaceDir);
  }

  if (hasVirtualIdPrefix(pathEntryId, CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID)) {
    const parent = getEnabledVirtualParent(CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID, 'continue');
    if (!parent) return null;
    const pattern = parent.path;
    // Only ever resolve through the registered entry path; never treat an id as a path.
    let matches: string[];
    try {
      if (isGlobPattern(pattern)) {
        matches = expandGlob(pattern, { cwd: workspaceDir });
      } else {
        const single = resolvePath(pattern, workspaceDir);
        matches = existsSync(single) ? [single] : [];
      }
    } catch {
      return null;
    }
    for (const match of matches) {
      if (continueFileVirtualId(CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID, match) === pathEntryId) {
        return makeContinueFileTarget(CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID, match, workspaceDir);
      }
    }
    return null;
  }

  return null;
}

/**
 * Resolves a path entry (real or virtual) to its physical file for read/write.
 * Direct access to virtual parent entries and glob patterns is rejected so a
 * glob literal or the whole `~/.claude.json` can never be written by mistake.
 */
export function resolveConfigLocation(pathEntryId: string, cwd?: string): ConfigLocationResolution {
  const row = getEntryById(pathEntryId);
  if (row) {
    if (isVirtualParentEntryId(row.id)) {
      return {
        ok: false,
        status: 400,
        error: 'virtual_entry',
        message: `Path entry "${pathEntryId}" is a virtual container; use a discovered subconfig entry`,
      };
    }
    if (row.type !== 'mcp-config') {
      return {
        ok: false,
        status: 400,
        error: 'invalid_entry',
        message: `Path entry "${pathEntryId}" is not an MCP config file`,
      };
    }
    if (isGlobPattern(row.path)) {
      return {
        ok: false,
        status: 400,
        error: 'glob_entry',
        message: `Path entry "${pathEntryId}" is a glob pattern and cannot be read or written directly`,
      };
    }
    const physicalPath = resolvePath(row.path, cwd);
    return {
      ok: true,
      location: {
        pathEntryId,
        physicalPath,
        absolutePath: physicalPath,
        scope: row.scope,
        agent: row.agent,
      },
    };
  }

  const virtual = resolveVirtualConfigTarget(pathEntryId, cwd);
  if (virtual) {
    return {
      ok: true,
      location: {
        pathEntryId,
        physicalPath: virtual.physicalPath,
        absolutePath: virtual.absolutePath,
        scope: virtual.scope,
        agent: virtual.agent,
        virtual,
      },
    };
  }

  return {
    ok: false,
    status: 404,
    error: 'not_found',
    message: `Path entry "${pathEntryId}" not found`,
  };
}

export interface ClaudeProjectionSnapshot {
  present: boolean;
  projection: Record<string, unknown> | null;
  error: string | null;
}

/** Extracts `projects[workspace].mcpServers` from a parsed `~/.claude.json`. */
export function claudeProjectionFromParsed(
  parsed: object | null,
  workspaceDir: string,
): ClaudeProjectionSnapshot {
  if (!parsed || !isRecord(parsed)) {
    return { present: false, projection: null, error: 'Config could not be parsed' };
  }
  const workspace = resolve(workspaceDir);
  const projects = parsed.projects;
  if (projects === undefined) {
    return { present: false, projection: {}, error: null };
  }
  if (!isRecord(projects)) {
    return { present: false, projection: null, error: 'Claude Code "projects" must be an object' };
  }
  if (!Object.prototype.hasOwnProperty.call(projects, workspace)) {
    return { present: false, projection: {}, error: null };
  }
  const project = projects[workspace];
  if (!isRecord(project)) {
    return {
      present: true,
      projection: null,
      error: `Claude Code project entry for "${workspace}" must be an object`,
    };
  }
  const projection: Record<string, unknown> = {};
  if (project.mcpServers !== undefined) {
    if (!isRecord(project.mcpServers)) {
      return {
        present: true,
        projection: null,
        error: `Claude Code project mcpServers for "${workspace}" must be an object`,
      };
    }
    projection.mcpServers = project.mcpServers;
  }
  return { present: true, projection, error: null };
}

export function claudeLocalProjectExists(physicalPath: string, workspaceDir: string): boolean {
  if (!existsSync(physicalPath)) return false;
  const { parseResult } = readConfigFile(physicalPath);
  if (parseResult.parseError || !parseResult.parsed) return false;
  const snapshot = claudeProjectionFromParsed(parseResult.parsed, workspaceDir);
  return snapshot.present && snapshot.error === null;
}

export function claudeProjectionRaw(projection: Record<string, unknown>): string {
  return JSON.stringify(projection, null, 2) + '\n';
}

/** Returns the JSON text of `projects[workspace]` (only `mcpServers`) for editing. */
export function claudeProjectionEditText(physicalRaw: string, workspaceDir: string): string {
  const { parsed, error } = parseContent(physicalRaw, 'json');
  if (error || !parsed) {
    throw new SafeWriteError(error ?? 'Claude Code config could not be parsed', 400);
  }
  const snapshot = claudeProjectionFromParsed(parsed, workspaceDir);
  if (snapshot.error || !snapshot.projection) {
    throw new SafeWriteError(snapshot.error ?? 'Claude Code project config is invalid', 400);
  }
  return JSON.stringify(snapshot.projection, null, 2);
}

/**
 * Replaces only `projects[workspace].mcpServers` in the physical `~/.claude.json`
 * text. Every other top-level key, unrelated local project and unrelated field of
 * the active project is preserved.
 */
export function mergeClaudeProjection(
  physicalRaw: string,
  workspaceDir: string,
  nextMcpServers: Record<string, unknown>,
  format: ConfigFormat = 'json',
): string {
  const { parsed, error } = parseContent(physicalRaw, 'json');
  if (error || !parsed) {
    throw new SafeWriteError(error ?? 'Claude Code config could not be parsed', 400);
  }
  const workspace = resolve(workspaceDir);
  if (parsed.projects !== undefined && !isRecord(parsed.projects)) {
    throw new SafeWriteError('Claude Code "projects" must be an object', 400);
  }
  const projects = isRecord(parsed.projects)
    ? parsed.projects
    : ((parsed.projects = {}) as Record<string, unknown>);
  const existingProject = projects[workspace];
  if (existingProject !== undefined && !isRecord(existingProject)) {
    throw new SafeWriteError(`Claude Code project entry for "${workspace}" must be an object`, 400);
  }
  const project = isRecord(existingProject)
    ? existingProject
    : ((projects[workspace] = {}) as Record<string, unknown>);
  project.mcpServers = nextMcpServers;

  return serializeContent(physicalRaw, parsed, format, [['projects', workspace, 'mcpServers']]);
}

/**
 * Puts a recorded `claudeProjectionEditText` back into the latest physical text. Without
 * servers in it, only the project's `mcpServers` goes; the project entry itself stays.
 */
export function restoreClaudeProjection(
  physicalRaw: string,
  workspaceDir: string,
  projectionText: string,
): string {
  const { parsed } = parseContent(projectionText, 'json');
  if (parsed?.mcpServers !== undefined) {
    return mergeClaudeProjection(
      physicalRaw,
      workspaceDir,
      validateClaudeProjectionContent(projectionText),
    );
  }
  const physical = parseContent(physicalRaw, 'json').parsed;
  const workspace = resolve(workspaceDir);
  const project = isRecord(physical?.projects) ? physical.projects[workspace] : undefined;
  if (!physical || !isRecord(project) || project.mcpServers === undefined) return physicalRaw;
  delete project.mcpServers;
  return serializeContent(physicalRaw, physical, 'json', [['projects', workspace, 'mcpServers']]);
}

export function validateClaudeProjectionContent(content: string): Record<string, unknown> {
  const { parsed, error } = parseContent(content, 'json');
  if (error || !parsed) {
    throw new SafeWriteError(error ?? 'Claude Code project config could not be parsed', 400);
  }
  if (parsed.mcpServers === undefined) return {};
  if (!isRecord(parsed.mcpServers)) {
    throw new SafeWriteError('Claude Code project mcpServers must be an object', 400);
  }
  return parsed.mcpServers;
}

export function physicalFormat(physicalPath: string): ConfigFormat {
  return detectFormat(physicalPath);
}
