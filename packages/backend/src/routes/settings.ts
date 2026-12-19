import { Router } from 'express';
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { getAllSettings, getDefaultSettings, setSetting } from '../db/settings.js';
import { BACKUP_BASE } from '../writer/backupManager.js';
import { reinitializeWatcher } from '../watcher/fileWatcher.js';
import {
  ACTIVE_PROJECT_DIR_KEY,
  PROJECT_SCAN_DIRS_KEY,
  getActiveProjectDir,
  getProjectScanDirs,
  isExistingDirectory,
  normalizeWorkspacePath,
} from '../workspace.js';

const router: ReturnType<typeof Router> = Router();

const EDITABLE_KEYS = new Set([
  'api_port',
  'backup_retention',
  PROJECT_SCAN_DIRS_KEY,
  ACTIVE_PROJECT_DIR_KEY,
]);

const MAX_BACKUP_RETENTION = 1000;

type ValidationResult = { ok: true; value: unknown } | { ok: false; message: string };

function validateApiPort(value: unknown): ValidationResult {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 65535) {
    return { ok: false, message: 'api_port must be an integer between 1 and 65535' };
  }
  return { ok: true, value };
}

function validateBackupRetention(value: unknown): ValidationResult {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_BACKUP_RETENTION
  ) {
    return {
      ok: false,
      message: `backup_retention must be an integer between 1 and ${MAX_BACKUP_RETENTION}`,
    };
  }
  return { ok: true, value };
}

function validateProjectScanDirs(value: unknown): ValidationResult {
  if (!Array.isArray(value)) {
    return { ok: false, message: 'project_scan_dirs must be an array of directory paths' };
  }

  const dirs: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.trim() === '') {
      return { ok: false, message: 'project_scan_dirs entries must be non-empty strings' };
    }
    const normalized = normalizeWorkspacePath(item);
    if (!isExistingDirectory(normalized)) {
      return {
        ok: false,
        message: `project_scan_dirs entry does not exist or is not a directory: ${item}`,
      };
    }
    if (!dirs.includes(normalized)) dirs.push(normalized);
  }

  return { ok: true, value: dirs };
}

function validateActiveProjectDir(value: unknown): ValidationResult {
  if (value === null || value === '') {
    return { ok: true, value: null };
  }
  if (typeof value !== 'string' || value.trim() === '') {
    return { ok: false, message: 'active_project_dir must be an existing directory path or null' };
  }
  const normalized = normalizeWorkspacePath(value);
  if (!isExistingDirectory(normalized)) {
    return {
      ok: false,
      message: `active_project_dir does not exist or is not a directory: ${value}`,
    };
  }
  return { ok: true, value: normalized };
}

function validateSetting(key: string, value: unknown): ValidationResult {
  if (!EDITABLE_KEYS.has(key)) {
    return { ok: false, message: `Setting "${key}" is not editable` };
  }
  switch (key) {
    case 'api_port':
      return validateApiPort(value);
    case 'backup_retention':
      return validateBackupRetention(value);
    case PROJECT_SCAN_DIRS_KEY:
      return validateProjectScanDirs(value);
    case ACTIVE_PROJECT_DIR_KEY:
      return validateActiveProjectDir(value);
    default:
      return { ok: false, message: `Setting "${key}" is not editable` };
  }
}

router.get('/', (_req, res) => {
  try {
    const settings = { ...getDefaultSettings(), ...getAllSettings() };
    // Deprecated settings kept out of the API response.
    delete settings.ui_port;
    delete settings.project_scan_enabled;
    settings.backup_dir = BACKUP_BASE;
    res.status(200).json(settings);
  } catch (err) {
    res.status(500).json({
      error: 'settings_read_failed',
      message: err instanceof Error ? err.message : 'Failed to read settings',
    });
  }
});

router.put('/', async (req, res) => {
  const { key, value } = req.body as { key?: string; value?: unknown };

  if (!key || typeof key !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(key)) {
    res.status(400).json({
      error: 'invalid_body',
      message: 'Request body must include "key" as a string and "value"',
    });
    return;
  }

  const validation = validateSetting(key, value);
  if (!validation.ok) {
    res.status(400).json({
      error: 'invalid_value',
      message: validation.message,
      key,
    });
    return;
  }

  try {
    if (key === ACTIVE_PROJECT_DIR_KEY && typeof validation.value === 'string') {
      const dirs = getProjectScanDirs();
      if (!dirs.includes(validation.value)) {
        setSetting(PROJECT_SCAN_DIRS_KEY, [...dirs, validation.value]);
      }
    }

    setSetting(key, validation.value);

    if (key === PROJECT_SCAN_DIRS_KEY) {
      const active = getActiveProjectDir();
      const dirs = validation.value as string[];
      if (active && !dirs.includes(active)) {
        setSetting(ACTIVE_PROJECT_DIR_KEY, null);
      }
    }

    if (key === PROJECT_SCAN_DIRS_KEY || key === ACTIVE_PROJECT_DIR_KEY) {
      try {
        await reinitializeWatcher();
      } catch (err) {
        console.error('[settings] watcher refresh error:', err);
      }
    }

    res.status(200).json({ [key]: validation.value });
  } catch (err) {
    res.status(500).json({
      error: 'settings_write_failed',
      message: err instanceof Error ? err.message : 'Failed to save setting',
    });
  }
});

router.post('/open-backup-folder', (_req, res) => {
  // Fixed binary + argv array: no shell, so the path can never be interpreted as a command.
  const opener =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';

  try {
    mkdirSync(BACKUP_BASE, { recursive: true });
  } catch {
    /* reported by the opener below */
  }

  execFile(opener, [BACKUP_BASE], (err) => {
    // explorer.exe exits with code 1 even on success.
    if (err && process.platform !== 'win32') {
      res.status(500).json({
        error: 'open_folder_failed',
        message: err.message,
      });
      return;
    }
    res.status(200).json({ success: true });
  });
});

export default router;
