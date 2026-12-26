/**
 * Ordered schema migrations. Index N upgrades `PRAGMA user_version` from N to N+1.
 * Never edit a shipped migration — append a new one instead.
 */
export const MIGRATIONS: string[] = [
  `
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scan_runs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at   TEXT NOT NULL,
  finished_at  TEXT NOT NULL,
  duration_ms  INTEGER NOT NULL,
  agents_found INTEGER NOT NULL,
  mcp_total    INTEGER NOT NULL,
  skills_total INTEGER NOT NULL,
  triggered_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS discovered_files (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  path_entry_id   TEXT NOT NULL,
  absolute_path   TEXT NOT NULL,
  type            TEXT NOT NULL,
  agent_id        TEXT,
  first_seen_at   TEXT NOT NULL,
  last_seen_at    TEXT NOT NULL,
  last_modified   TEXT NOT NULL,
  size_bytes      INTEGER NOT NULL,
  UNIQUE(absolute_path)
);

CREATE TABLE IF NOT EXISTS write_log (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  written_at      TEXT NOT NULL,
  path_entry_id   TEXT NOT NULL,
  absolute_path   TEXT NOT NULL,
  backup_path     TEXT NOT NULL,
  content_before  TEXT NOT NULL,
  content_after   TEXT NOT NULL,
  triggered_by    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS path_registry (
  id         TEXT PRIMARY KEY,
  label      TEXT NOT NULL,
  path       TEXT NOT NULL,
  type       TEXT NOT NULL,
  agent      TEXT,
  scope      TEXT NOT NULL,
  source     TEXT NOT NULL,
  enabled    INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);
`,
  `
CREATE INDEX IF NOT EXISTS idx_write_log_path_entry ON write_log (path_entry_id, written_at);
CREATE INDEX IF NOT EXISTS idx_scan_runs_started ON scan_runs (started_at);
`,
  `
CREATE TABLE operations (
  seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  id            TEXT NOT NULL UNIQUE,
  request_id    TEXT UNIQUE,
  created_at    TEXT NOT NULL,
  finished_at   TEXT,
  workspace_dir TEXT NOT NULL,
  area          TEXT NOT NULL,
  action        TEXT NOT NULL,
  item          TEXT NOT NULL,
  agent         TEXT,
  source_agent  TEXT,
  has_global    INTEGER NOT NULL,
  has_project   INTEGER NOT NULL,
  status        TEXT NOT NULL,
  error_code    TEXT,
  reverts_id    TEXT,
  details       TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE snapshots (
  hash    TEXT PRIMARY KEY,
  size    INTEGER NOT NULL,
  content BLOB NOT NULL
);

CREATE TABLE operation_targets (
  operation_id  TEXT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
  position      INTEGER NOT NULL,
  logical_id    TEXT NOT NULL,
  path          TEXT NOT NULL,
  real_path     TEXT NOT NULL,
  projection    TEXT,
  scope         TEXT NOT NULL,
  agent         TEXT,
  before_state  TEXT NOT NULL,
  before_hash   TEXT,
  before_size   INTEGER,
  before_mode   INTEGER,
  after_state   TEXT NOT NULL,
  after_hash    TEXT,
  after_size    INTEGER,
  after_mode    INTEGER,
  result        TEXT NOT NULL,
  error_code    TEXT,
  PRIMARY KEY (operation_id, position)
);

CREATE TABLE operation_folders (
  operation_id TEXT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
  path         TEXT NOT NULL,
  PRIMARY KEY (operation_id, path)
);

CREATE TABLE operation_reviews (
  operation_id TEXT PRIMARY KEY REFERENCES operations(id) ON DELETE CASCADE,
  reviewed_at  TEXT NOT NULL
);

CREATE INDEX idx_operations_status ON operations (status);
CREATE INDEX idx_operations_reverts ON operations (reverts_id);
CREATE INDEX idx_operation_targets_path ON operation_targets (real_path);
CREATE INDEX idx_operation_targets_before ON operation_targets (before_hash);
CREATE INDEX idx_operation_targets_after ON operation_targets (after_hash);

ALTER TABLE write_log ADD COLUMN operation_id TEXT;
`,
];
