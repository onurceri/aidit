import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { upsertEntry } from '../db/pathRegistry.js';
import { getHistory } from '../db/writeLog.js';
import { setSetting } from '../db/settings.js';
import { DATA_DIR } from '../dataDir.js';
import { canonicalizePath } from '../canonicalPath.js';
import {
  BACKUP_BASE,
  createBackup,
  ensureBackupBaseDir,
  listBackups,
  pruneBackups,
  readBackupContent,
} from './backupManager.js';
import { restoreBackup, safeWrite, SafeWriteError } from './safeWriter.js';

function configWith(name: string): string {
  return (
    JSON.stringify({ mcpServers: { [name]: { command: 'echo', args: [name] } } }, null, 2) + '\n'
  );
}

const modeOf = (p: string): number => statSync(p).mode & 0o777;

describe('safe writer target scoping and safety', () => {
  afterEach(() => {
    setSetting('backup_retention', 10);
    setSetting('write_log_retention', 10);
  });

  it('scopes backups and history to the canonical target file across projects', () => {
    const root = mkdtempSync(join(tmpdir(), 'aidit-scope-'));
    const projA = join(root, 'project-a');
    const projB = join(root, 'project-b');
    mkdirSync(projA);
    mkdirSync(projB);
    const fileA = join(projA, '.mcp.json');
    const fileB = join(projB, '.mcp.json');
    const initialA = configWith('alpha');
    const initialB = configWith('beta');
    writeFileSync(fileA, initialA);
    writeFileSync(fileB, initialB);

    const entryId = 'writer-test-project-scope';
    upsertEntry({
      id: entryId,
      label: 'Test project MCP',
      path: '.mcp.json',
      type: 'mcp-config',
      agent: 'claude-code',
      scope: 'project',
      source: 'user',
      enabled: true,
    });

    safeWrite(entryId, configWith('alpha-edited'), 'user_json', projA);
    safeWrite(entryId, configWith('beta-edited'), 'user_json', projB);

    const targetA = canonicalizePath(fileA);
    const targetB = canonicalizePath(fileB);
    expect(targetA).not.toBe(targetB);

    const backupsA = listBackups(entryId, targetA);
    const backupsB = listBackups(entryId, targetB);
    expect(backupsA).toHaveLength(1);
    expect(backupsB).toHaveLength(1);
    expect(readBackupContent(entryId, backupsA[0].filename, targetA)).toBe(initialA);
    expect(readBackupContent(entryId, backupsB[0].filename, targetB)).toBe(initialB);

    const historyA = getHistory(entryId, targetA);
    const historyB = getHistory(entryId, targetB);
    expect(historyA).toHaveLength(1);
    expect(historyB).toHaveLength(1);
    expect(historyA[0].absolute_path).toBe(targetA);
    expect(historyB[0].absolute_path).toBe(targetB);
    expect(historyA[0].content_after).toBe(configWith('alpha-edited'));
    expect(historyB[0].content_after).toBe(configWith('beta-edited'));

    // Restoring project A's backup into project B must fail and leave B untouched.
    expect(() => restoreBackup(entryId, backupsA[0].filename, projB)).toThrow(SafeWriteError);
    expect(readFileSync(fileB, 'utf-8')).toBe(configWith('beta-edited'));

    restoreBackup(entryId, backupsA[0].filename, projA);
    expect(readFileSync(fileA, 'utf-8')).toBe(initialA);
    expect(readFileSync(fileB, 'utf-8')).toBe(configWith('beta-edited'));
  });

  it('handles legacy flat backups safely for global entries only', () => {
    const root = mkdtempSync(join(tmpdir(), 'aidit-legacy-'));
    const globalFile = join(root, 'global.json');
    writeFileSync(globalFile, configWith('legacy'));
    const globalId = 'writer-test-global-legacy';
    upsertEntry({
      id: globalId,
      label: 'Legacy global',
      path: globalFile,
      type: 'mcp-config',
      agent: 'claude-code',
      scope: 'global',
      source: 'user',
      enabled: true,
    });

    const legacyName = '2020-01-01T00-00-00-000Z.bak';
    const legacyDir = join(BACKUP_BASE, globalId);
    mkdirSync(legacyDir, { recursive: true });
    writeFileSync(join(legacyDir, legacyName), configWith('legacy-old'));

    const listed = listBackups(globalId, canonicalizePath(globalFile));
    expect(listed.map((b) => b.filename)).toContain(legacyName);
    expect(readBackupContent(globalId, legacyName, canonicalizePath(globalFile))).toBe(
      configWith('legacy-old'),
    );

    restoreBackup(globalId, legacyName);
    expect(readFileSync(globalFile, 'utf-8')).toBe(configWith('legacy-old'));

    const projRoot = mkdtempSync(join(tmpdir(), 'aidit-legacy-proj-'));
    writeFileSync(join(projRoot, '.mcp.json'), configWith('current'));
    const projectId = 'writer-test-project-legacy';
    upsertEntry({
      id: projectId,
      label: 'Legacy project',
      path: '.mcp.json',
      type: 'mcp-config',
      agent: 'claude-code',
      scope: 'project',
      source: 'user',
      enabled: true,
    });
    const projectLegacyName = '2020-01-02T00-00-00-000Z.bak';
    mkdirSync(join(BACKUP_BASE, projectId), { recursive: true });
    writeFileSync(join(BACKUP_BASE, projectId, projectLegacyName), configWith('ambiguous'));

    const target = canonicalizePath(join(projRoot, '.mcp.json'));
    expect(listBackups(projectId, target).map((b) => b.filename)).not.toContain(projectLegacyName);
    expect(() => restoreBackup(projectId, projectLegacyName, projRoot)).toThrow(SafeWriteError);
    expect(readFileSync(join(projRoot, '.mcp.json'), 'utf-8')).toBe(configWith('current'));
  });

  it('enforces retention for backups and write logs per target', () => {
    const root = mkdtempSync(join(tmpdir(), 'aidit-retain-'));
    const file = join(root, 'retain.json');
    const entryId = 'writer-test-retention';
    writeFileSync(file, configWith('v0'));
    upsertEntry({
      id: entryId,
      label: 'Retention test',
      path: file,
      type: 'mcp-config',
      agent: 'claude-code',
      scope: 'global',
      source: 'user',
      enabled: true,
    });
    setSetting('backup_retention', 2);
    setSetting('write_log_retention', 2);

    for (let i = 1; i <= 5; i++) {
      safeWrite(entryId, configWith(`v${i}`), 'user_json');
    }

    const target = canonicalizePath(file);
    expect(listBackups(entryId, target)).toHaveLength(2);
    expect(getHistory(entryId, target)).toHaveLength(2);
  });

  it('preserves symlinks and file mode when writing atomically', () => {
    const root = mkdtempSync(join(tmpdir(), 'aidit-symlink-'));
    const project = join(root, 'project');
    const realDir = join(root, 'real');
    mkdirSync(project);
    mkdirSync(realDir);
    const realFile = join(realDir, 'config.json');
    writeFileSync(realFile, configWith('before'));
    chmodSync(realFile, 0o640);
    const linkFile = join(project, '.mcp.json');
    symlinkSync('../real/config.json', linkFile);

    const entryId = 'writer-test-symlink';
    upsertEntry({
      id: entryId,
      label: 'Symlink test',
      path: '.mcp.json',
      type: 'mcp-config',
      agent: 'claude-code',
      scope: 'project',
      source: 'user',
      enabled: true,
    });

    safeWrite(entryId, configWith('after'), 'user_json', project);

    expect(lstatSync(linkFile).isSymbolicLink()).toBe(true);
    expect(readlinkSync(linkFile)).toBe('../real/config.json');
    expect(readFileSync(realFile, 'utf-8')).toBe(configWith('after'));
    expect(modeOf(realFile)).toBe(0o640);

    const target = canonicalizePath(realFile);
    expect(listBackups(entryId, target)).toHaveLength(1);
    expect(getHistory(entryId, target)).toHaveLength(1);
    expect(getHistory(entryId, canonicalizePath(linkFile))[0].absolute_path).toBe(target);
  });

  it('creates private data, backup directories and backup files', () => {
    ensureBackupBaseDir();
    const root = mkdtempSync(join(tmpdir(), 'aidit-perms-'));
    const file = join(root, 'perms.json');
    writeFileSync(file, configWith('initial'));
    const entryId = 'writer-test-perms';
    upsertEntry({
      id: entryId,
      label: 'Permissions test',
      path: file,
      type: 'mcp-config',
      agent: 'claude-code',
      scope: 'global',
      source: 'user',
      enabled: true,
    });

    const backupPath = createBackup(entryId, configWith('initial'), canonicalizePath(file));
    expect(modeOf(DATA_DIR)).toBe(0o700);
    expect(modeOf(BACKUP_BASE)).toBe(0o700);
    expect(modeOf(join(BACKUP_BASE, entryId))).toBe(0o700);
    expect(modeOf(join(backupPath, '..'))).toBe(0o700);
    expect(modeOf(backupPath)).toBe(0o600);

    pruneBackups(entryId, 0, canonicalizePath(file));
    expect(existsSync(backupPath)).toBe(false);
  });
});
