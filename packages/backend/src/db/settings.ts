import { prepare, transaction } from './db.js';

interface SettingRow {
  key: string;
  value: string;
  updated_at: string;
}

const DEFAULTS: Record<string, string> = {
  api_port: '3001',
  backup_retention: '10',
  history_max_operations: '100',
  history_max_megabytes: '256',
  project_scan_dirs: '[]',
  active_project_dir: 'null',
};

const upsertStmt = prepare<object>(`
  INSERT INTO settings (key, value, updated_at)
  VALUES (@key, @value, @updated_at)
  ON CONFLICT(key) DO UPDATE SET value = @value, updated_at = @updated_at
`);

const getStmt = prepare<[string], SettingRow>(
  `SELECT key, value, updated_at FROM settings WHERE key = ?`,
);

const getAllStmt = prepare<[], SettingRow>(`SELECT key, value, updated_at FROM settings`);

export function initDefaultSettings(): void {
  const existing = new Set(getAllStmt.all().map((r) => r.key));
  const now = new Date().toISOString();
  transaction(() => {
    for (const [key, value] of Object.entries(DEFAULTS)) {
      if (!existing.has(key)) {
        upsertStmt.run({ key, value, updated_at: now });
      }
    }
  });
}

export function getDefaultSettings(): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(DEFAULTS)) {
    try {
      result[key] = JSON.parse(value);
    } catch {
      result[key] = value;
    }
  }
  return result;
}

export function getSetting<T = string>(key: string): T | undefined {
  const row = getStmt.get([key]);
  if (!row) return undefined;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return row.value as T;
  }
}

export function setSetting(key: string, value: unknown): void {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  upsertStmt.run({ key, value: serialized, updated_at: new Date().toISOString() });
}

export function getAllSettings(): Record<string, unknown> {
  const rows = getAllStmt.all();
  const result: Record<string, unknown> = {};
  for (const row of rows) {
    try {
      result[row.key] = JSON.parse(row.value);
    } catch {
      result[row.key] = row.value;
    }
  }
  return result;
}
