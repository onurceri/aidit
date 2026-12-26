import { Router } from 'express';
import { existsSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { listBackups, restoreBackup, SafeWriteError, BACKUP_BASE } from '../writer/index.js';
import { OperationError } from '../writer/errors.js';
import { getAllEntries, getEntryById } from '../db/pathRegistry.js';
import { expandGlob, isGlobPattern, resolvePath } from '../scanner/pathResolver.js';
import { canonicalizePath } from '../canonicalPath.js';
import {
  CLAUDE_LOCAL_PROJECT_ENTRY_ID,
  CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID,
  isVirtualParentEntryId,
  makeClaudeLocalTarget,
  makeContinueFileTarget,
  resolveConfigLocation,
} from '../scanner/virtualConfigs.js';
import { getWorkspaceDir } from '../workspace.js';

/** Backup files are always `<ISO timestamp>.bak`, written by backupManager. */
const BACKUP_FILENAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.bak$/;

const router: ReturnType<typeof Router> = Router();

function queryCwd(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function requestCwd(req: { query?: unknown; body?: unknown }): string | undefined {
  const query = req.query as Record<string, unknown> | undefined;
  const fromQuery = queryCwd(query?.cwd);
  if (fromQuery) return fromQuery;
  const body = req.body as Record<string, unknown> | undefined;
  return queryCwd(body?.cwd);
}

interface BackupSummary {
  pathEntryId: string;
  label: string;
  backups: ReturnType<typeof listBackups>;
}

function pushVirtualBackups(
  result: BackupSummary[],
  workspaceDir: string,
  entries: ReturnType<typeof getAllEntries>,
): void {
  const claudeParent = entries.find(
    (entry) => entry.id === CLAUDE_LOCAL_PROJECT_ENTRY_ID && entry.type === 'mcp-config',
  );
  if (claudeParent) {
    const target = makeClaudeLocalTarget(claudeParent.id, claudeParent.path, workspaceDir);
    const resolved = resolveConfigLocation(target.pathEntryId, workspaceDir);
    if (resolved.ok && resolved.location.virtual) {
      const absolutePath = canonicalizePath(resolved.location.physicalPath);
      result.push({
        pathEntryId: target.pathEntryId,
        label: `${claudeParent.label} (${workspaceDir})`,
        backups: listBackups(target.pathEntryId, absolutePath),
      });
    }
  }

  const continueParent = entries.find(
    (entry) => entry.id === CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID && entry.type === 'mcp-config',
  );
  if (continueParent) {
    let matches: string[] = [];
    try {
      if (isGlobPattern(continueParent.path)) {
        matches = expandGlob(continueParent.path, { cwd: workspaceDir });
      } else {
        const resolvedPath = resolvePath(continueParent.path, workspaceDir);
        if (existsSync(resolvedPath)) matches = [resolvedPath];
      }
    } catch {
      matches = [];
    }

    for (const matchPath of matches) {
      const target = makeContinueFileTarget(continueParent.id, matchPath, workspaceDir);
      const resolved = resolveConfigLocation(target.pathEntryId, workspaceDir);
      if (!resolved.ok || !resolved.location.virtual) continue;
      const absolutePath = canonicalizePath(resolved.location.physicalPath);
      const relativePath = relative(workspaceDir, matchPath);
      const detail = relativePath && !relativePath.startsWith('..') ? relativePath : matchPath;
      result.push({
        pathEntryId: target.pathEntryId,
        label: `${continueParent.label} (${detail})`,
        backups: listBackups(target.pathEntryId, absolutePath),
      });
    }
  }
}

router.get('/', (req, res) => {
  try {
    const cwd = requestCwd(req);
    const workspaceDir = resolve(cwd ?? getWorkspaceDir());
    const entries = getAllEntries();
    const result: BackupSummary[] = entries
      .filter((entry) => !isVirtualParentEntryId(entry.id))
      .map((entry) => {
        const resolved = resolveConfigLocation(entry.id, cwd);
        const absolutePath = canonicalizePath(
          resolved.ok ? resolved.location.physicalPath : resolvePath(entry.path, cwd),
        );
        return {
          pathEntryId: entry.id,
          label: entry.label,
          backups: listBackups(entry.id, absolutePath),
        };
      });

    pushVirtualBackups(result, workspaceDir, entries);

    res.status(200).json({ backups: result, backupDir: BACKUP_BASE });
  } catch (err) {
    res.status(500).json({
      error: 'backups_list_failed',
      message: err instanceof Error ? err.message : 'Failed to list backups',
    });
  }
});

router.get('/:pathEntryId', (req, res) => {
  const { pathEntryId } = req.params;
  const cwd = requestCwd(req);
  const resolved = resolveConfigLocation(pathEntryId, cwd);

  if (!resolved.ok) {
    const entry = getEntryById(pathEntryId);
    if (entry && !isVirtualParentEntryId(pathEntryId)) {
      try {
        const absolutePath = canonicalizePath(resolvePath(entry.path, cwd));
        const backups = listBackups(pathEntryId, absolutePath);
        res.status(200).json({ pathEntryId, backups });
        return;
      } catch (err) {
        res.status(500).json({
          error: 'backup_list_failed',
          message: err instanceof Error ? err.message : 'Failed to list backups',
        });
        return;
      }
    }
    res.status(resolved.status).json({ error: resolved.error, message: resolved.message });
    return;
  }

  try {
    const absolutePath = canonicalizePath(resolved.location.physicalPath);
    const backups = listBackups(pathEntryId, absolutePath);
    res.status(200).json({ pathEntryId, backups });
  } catch (err) {
    res.status(500).json({
      error: 'backup_list_failed',
      message: err instanceof Error ? err.message : 'Failed to list backups',
    });
  }
});

router.post('/:pathEntryId/restore', (req, res) => {
  const { pathEntryId } = req.params;
  const body = (req.body ?? {}) as { filename?: unknown; expectedLastModified?: unknown };
  const { filename, expectedLastModified } = body;

  if (!filename || typeof filename !== 'string') {
    res.status(400).json({
      error: 'invalid_body',
      message: 'Request body must include "filename" as a string',
    });
    return;
  }

  if (expectedLastModified !== undefined && typeof expectedLastModified !== 'string') {
    res.status(400).json({
      error: 'invalid_body',
      message: '"expectedLastModified" must be a string when provided',
    });
    return;
  }

  // The filename is joined onto the backup dir; reject anything that could traverse out of it.
  if (!BACKUP_FILENAME.test(filename) || filename.includes('..')) {
    res.status(400).json({ error: 'invalid_filename', message: 'Invalid backup filename' });
    return;
  }

  const cwd = requestCwd(req);
  const resolved = resolveConfigLocation(pathEntryId, cwd);
  if (!resolved.ok) {
    res.status(resolved.status).json({ error: resolved.error, message: resolved.message });
    return;
  }

  try {
    const result = restoreBackup(pathEntryId, filename, cwd, { expectedLastModified });
    res.status(200).json(result);
  } catch (err) {
    if (err instanceof SafeWriteError) {
      res.status(err.statusCode).json({
        error:
          err instanceof OperationError
            ? err.code
            : err.statusCode === 409
              ? 'conflict'
              : 'restore_failed',
        message: err.message,
        ...(err instanceof OperationError ? err.details : {}),
      });
      return;
    }
    res.status(500).json({
      error: 'restore_failed',
      message: err instanceof Error ? err.message : 'Failed to restore backup',
    });
  }
});

export default router;
