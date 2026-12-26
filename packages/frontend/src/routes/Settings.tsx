import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  Loader,
  AlertTriangle,
  Trash2,
  Plus,
  FolderOpen,
  RotateCcw,
  ExternalLink,
} from 'lucide-react';
import { HistorySettings } from '../components/history/HistorySettings';
import { ConfirmModal } from '../components/ConfirmModal';
import { Page } from '../components/Layout';
import { displayPath } from '../lib/paths';
import { useScan } from '../hooks/useScan';
import { findLastModified } from '../lib/targetConfigs';
import { useToast } from '../context/ToastContext';
import { relativeTime } from '../lib/time';
import {
  fetchSettings,
  updateSetting,
  fetchPaths,
  fetchAllBackups,
  restoreBackup,
  openBackupFolder,
  resetBuiltins,
  type ConfigBackups,
  type BackupEntry,
  type PathEntry,
} from '../api/client';
import { formatBytes } from '../lib/format';

type FlatBackup = BackupEntry & { pathEntryId: string; label: string };

function useDebouncedSave(key: string, delay = 500) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const save = useCallback(
    (value: unknown) => {
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        updateSetting(key, value).catch(console.error);
      }, delay);
    },
    [key, delay],
  );

  const saveImmediate = useCallback(
    (value: unknown) => {
      clearTimeout(timerRef.current);
      updateSetting(key, value).catch(console.error);
    },
    [key],
  );

  return { save, saveImmediate };
}

export function Settings() {
  const { addToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [apiPort, setApiPort] = useState(3001);
  const [backupRetention, setBackupRetention] = useState(10);
  const { scanResult } = useScan(); // re-render once the scan (and home dir) arrives so paths show as ~/…
  const [backupDir, setBackupDir] = useState('');
  const [projectScanDirs, setProjectScanDirs] = useState<string[]>([]);
  const [activeProjectDir, setActiveProjectDir] = useState<string | null>(null);
  const [workspaceSaving, setWorkspaceSaving] = useState(false);
  const [newProjectDir, setNewProjectDir] = useState('');

  const [entries, setEntries] = useState<PathEntry[]>([]);
  const [backups, setBackups] = useState<ConfigBackups[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [backupsError, setBackupsError] = useState<string | null>(null);

  const [restoreTarget, setRestoreTarget] = useState<
    (FlatBackup & { expectedLastModified?: string }) | null
  >(null);
  const [restoring, setRestoring] = useState(false);
  const [showResetBuiltinsModal, setShowResetBuiltinsModal] = useState(false);
  const [resettingBuiltins, setResettingBuiltins] = useState(false);

  const apiPortSave = useDebouncedSave('api_port');
  const retentionSave = useDebouncedSave('backup_retention');

  const loadBackups = useCallback(async () => {
    setBackupsLoading(true);
    setBackupsError(null);
    try {
      const data = await fetchAllBackups();
      setBackups(data.backups);
      setBackupDir(data.backupDir);
    } catch (err) {
      setBackupsError(err instanceof Error ? err.message : 'Failed to load backups');
    } finally {
      setBackupsLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const data = await fetchSettings();
        setApiPort(Number(data.api_port) || 3001);
        setBackupRetention(Number(data.backup_retention) || 10);
        setBackupDir(String(data.backup_dir || ''));
        const dirs = Array.isArray(data.project_scan_dirs)
          ? data.project_scan_dirs.filter((d): d is string => typeof d === 'string')
          : [];
        setProjectScanDirs(dirs);
        setActiveProjectDir(
          typeof data.active_project_dir === 'string' ? data.active_project_dir : null,
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load settings');
      }

      try {
        const pathData = await fetchPaths();
        setEntries(pathData.entries);
      } catch {
        // non-fatal
      }

      await loadBackups();
      setLoading(false);
    })();
  }, [loadBackups]);

  const handleApiPortChange = useCallback(
    (value: number) => {
      setApiPort(value);
      if (Number.isInteger(value) && value > 0 && value < 65536) apiPortSave.save(value);
    },
    [apiPortSave],
  );

  const handleRetentionChange = useCallback(
    (value: number) => {
      setBackupRetention(value);
      if (Number.isInteger(value) && value >= 1 && value <= 1000) retentionSave.save(value);
    },
    [retentionSave],
  );

  const readDirs = (response: Record<string, unknown>): string[] =>
    Array.isArray(response.project_scan_dirs)
      ? response.project_scan_dirs.filter((d): d is string => typeof d === 'string')
      : [];

  const readActive = (response: Record<string, unknown>): string | null =>
    typeof response.active_project_dir === 'string' && response.active_project_dir
      ? response.active_project_dir
      : null;

  const persistWorkspace = useCallback(
    async (nextDirs: string[], nextActive: string | null) => {
      setWorkspaceSaving(true);
      try {
        const dirsResponse = await updateSetting('project_scan_dirs', nextDirs);
        const savedDirs = readDirs(dirsResponse);
        const activeResponse = await updateSetting('active_project_dir', nextActive);
        setProjectScanDirs(savedDirs);
        setActiveProjectDir(readActive(activeResponse));
        addToast('success', 'Workspace updated');
      } catch (err) {
        addToast(
          'error',
          `Failed to update workspace: ${err instanceof Error ? err.message : 'unknown error'}`,
        );
      } finally {
        setWorkspaceSaving(false);
      }
    },
    [addToast],
  );

  const handleSelectProjectDir = useCallback(
    async (dir: string) => {
      setWorkspaceSaving(true);
      try {
        const response = await updateSetting('active_project_dir', dir);
        setActiveProjectDir(readActive(response));
        addToast('success', 'Active workspace updated');
      } catch (err) {
        addToast(
          'error',
          `Failed to select workspace: ${err instanceof Error ? err.message : 'unknown error'}`,
        );
      } finally {
        setWorkspaceSaving(false);
      }
    },
    [addToast],
  );

  const handleClearActiveProjectDir = useCallback(async () => {
    setWorkspaceSaving(true);
    try {
      const response = await updateSetting('active_project_dir', null);
      setActiveProjectDir(readActive(response));
      addToast('success', 'Using default workspace');
    } catch (err) {
      addToast(
        'error',
        `Failed to reset workspace: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    } finally {
      setWorkspaceSaving(false);
    }
  }, [addToast]);

  const handleAddProjectDir = useCallback(() => {
    const trimmed = newProjectDir.trim();
    if (!trimmed || workspaceSaving) return;
    const updated = projectScanDirs.includes(trimmed)
      ? projectScanDirs
      : [...projectScanDirs, trimmed];
    setNewProjectDir('');
    void persistWorkspace(updated, trimmed);
  }, [newProjectDir, projectScanDirs, persistWorkspace, workspaceSaving]);

  const handleRemoveProjectDir = useCallback(
    (index: number) => {
      if (workspaceSaving) return;
      const removed = projectScanDirs[index];
      const updated = projectScanDirs.filter((_, i) => i !== index);
      const nextActive = removed === activeProjectDir ? (updated[0] ?? null) : activeProjectDir;
      void persistWorkspace(updated, nextActive);
    },
    [projectScanDirs, activeProjectDir, persistWorkspace, workspaceSaving],
  );

  const handleOpenBackupFolder = useCallback(async () => {
    try {
      await openBackupFolder();
    } catch (err) {
      addToast(
        'error',
        `Failed to open folder: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    }
  }, [addToast]);

  const handleRestore = useCallback(async () => {
    if (!restoreTarget) return;
    setRestoring(true);
    try {
      await restoreBackup(
        restoreTarget.pathEntryId,
        restoreTarget.filename,
        restoreTarget.expectedLastModified,
      );
      addToast('success', `Config restored from backup ${restoreTarget.filename}`);
      setRestoreTarget(null);
      await loadBackups();
    } catch (err) {
      addToast(
        'error',
        `Failed to restore: ${err instanceof Error ? err.message : 'backup file is corrupted'}`,
      );
    } finally {
      setRestoring(false);
    }
  }, [restoreTarget, loadBackups, addToast]);

  const handleResetBuiltins = useCallback(async () => {
    setResettingBuiltins(true);
    try {
      const result = await resetBuiltins();
      setEntries(result.entries);
      addToast('success', 'Built-in entries restored to defaults');
    } catch (err) {
      addToast(
        'error',
        `Failed to reset built-ins: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    } finally {
      setResettingBuiltins(false);
      setShowResetBuiltinsModal(false);
    }
  }, [addToast]);

  const builtinCount = entries.filter((e) => e.source === 'builtin').length;
  const userCount = entries.filter((e) => e.source === 'user').length;

  const flatBackups: FlatBackup[] = [];
  for (const cb of backups) {
    for (const b of cb.backups) {
      flatBackups.push({ ...b, pathEntryId: cb.pathEntryId, label: cb.label });
    }
  }
  flatBackups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  if (loading) {
    return (
      <Page title="Settings">
        <div className="flex items-center justify-center min-h-[50vh]">
          <Loader className="w-5 h-5 text-fg-2 animate-spin" />
        </div>
      </Page>
    );
  }

  return (
    <Page title="Settings" description="Scan paths, backups and the path registry">
      <div className="max-w-4xl flex flex-col gap-6">
        {error ? (
          <div className="card p-4 flex items-start gap-3 border-border-strong">
            <AlertTriangle className="w-4 h-4 text-fg flex-shrink-0 mt-0.5" />
            <p className="text-sm text-fg">{error}</p>
          </div>
        ) : null}

        <section className="card p-6">
          <h2 className="text-sm font-semibold text-fg mb-4">General</h2>

          <div className="space-y-4">
            <div>
              <label className="label">API port</label>
              <input
                type="number"
                value={apiPort || ''}
                onChange={(e) => handleApiPortChange(Number(e.target.value))}
                min={1}
                max={65535}
                step={1}
                className="input max-w-xs"
              />
              {apiPort >= 1 && apiPort <= 65535 ? (
                <p className="helper">
                  Used when starting aidit without --port; the --port flag overrides this value.
                </p>
              ) : (
                <p className="helper" role="alert">
                  Not saved. Enter a port from 1 to 65535.
                </p>
              )}
            </div>

            <div>
              <label className="label">Workspace</label>
              <p className="helper mb-2">
                One active workspace is shared by scanning, the file watcher, skills and config
                writes. Defaults to the directory aidit was started from when none is selected.
              </p>
              <div className="mb-3 flex items-center gap-2 text-xs text-fg-2">
                <span className="text-fg-3">Current</span>
                <span className="font-mono truncate" title={scanResult?.workingDirectory}>
                  {scanResult?.workingDirectory
                    ? displayPath(scanResult.workingDirectory)
                    : 'default'}
                </span>
              </div>
              {projectScanDirs.length > 0 ? (
                <ul className="mb-2 space-y-1.5">
                  {projectScanDirs.map((dir, i) => (
                    <li
                      key={i}
                      className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-2 px-3 py-2 text-sm font-mono"
                    >
                      <button
                        onClick={() => void handleSelectProjectDir(dir)}
                        disabled={workspaceSaving}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left"
                        title={dir}
                      >
                        <span className="truncate">{dir}</span>
                        {dir === activeProjectDir ? (
                          <span className="badge flex-shrink-0">active</span>
                        ) : (
                          <span className="text-[11px] text-fg-3 flex-shrink-0">use</span>
                        )}
                      </button>
                      <button
                        onClick={() => handleRemoveProjectDir(i)}
                        disabled={workspaceSaving}
                        className="btn-icon flex-shrink-0"
                        aria-label="Remove directory"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="flex gap-2">
                <input
                  value={newProjectDir}
                  onChange={(e) => setNewProjectDir(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddProjectDir()}
                  placeholder="/Users/you/Projects/my-agent"
                  className="input flex-1 font-mono"
                />
                <button
                  onClick={handleAddProjectDir}
                  disabled={!newProjectDir.trim() || workspaceSaving}
                  className="btn-primary"
                >
                  <Plus className="w-4 h-4" />
                  Add
                </button>
              </div>
              <p className="helper">Added directory must exist and becomes the active workspace.</p>
              {activeProjectDir ? (
                <button
                  onClick={() => void handleClearActiveProjectDir()}
                  disabled={workspaceSaving}
                  className="btn-secondary btn-sm mt-2"
                >
                  Use default directory
                </button>
              ) : null}
            </div>
          </div>
        </section>

        <section className="card p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-48 flex-1">
              <h2 className="text-sm font-semibold text-fg">Path registry</h2>
              <p className="mt-1 text-sm text-fg-2">
                {entries.length} entries · {builtinCount} built-in · {userCount} user
              </p>
              <p className="mt-1 text-xs text-fg-3">
                Manage which config files and skills directories aidit scans.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                onClick={() => setShowResetBuiltinsModal(true)}
                disabled={resettingBuiltins || builtinCount === 0}
                className="btn-secondary"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {resettingBuiltins ? 'Resetting' : 'Reset built-ins'}
              </button>
              <Link to="/settings/paths" className="btn-secondary">
                Manage
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </section>

        <HistorySettings />

        <section className="card p-6">
          <h2 className="text-sm font-semibold text-fg mb-4">Backups</h2>

          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="label">Backup retention</label>
                <input
                  type="number"
                  value={backupRetention || ''}
                  onChange={(e) => handleRetentionChange(Number(e.target.value))}
                  min={1}
                  max={1000}
                  step={1}
                  className="input"
                />
                {backupRetention >= 1 && backupRetention <= 1000 ? (
                  <p className="helper">Number of backups to keep per config file.</p>
                ) : (
                  <p className="helper" role="alert">
                    Not saved. Enter a number from 1 to 1000.
                  </p>
                )}
              </div>
              <div>
                <label className="label">Backup directory</label>
                <div className="flex items-center gap-2">
                  <span className="input flex-1 truncate font-mono" title={backupDir}>
                    {backupDir ? displayPath(backupDir) : '—'}
                  </span>
                  <button onClick={handleOpenBackupFolder} className="btn-secondary flex-shrink-0">
                    <FolderOpen className="w-4 h-4" />
                    Open
                  </button>
                </div>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-medium text-fg-2 mb-2">Recent backups</h3>

              {backupsError ? (
                <div className="card p-3 flex items-start gap-2 border-border-strong">
                  <AlertTriangle className="w-3.5 h-3.5 text-fg flex-shrink-0 mt-0.5" />
                  <p className="text-xs text-fg">{backupsError}</p>
                </div>
              ) : null}

              {backupsLoading && !flatBackups.length ? (
                <div className="flex items-center justify-center py-8">
                  <Loader className="w-5 h-5 text-fg-2 animate-spin" />
                </div>
              ) : null}

              {!backupsLoading && !backupsError && flatBackups.length === 0 ? (
                <p className="helper py-3">No backups yet.</p>
              ) : null}

              {flatBackups.length > 0 ? (
                <div className="rounded-md border border-border overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-surface-2 text-fg-2">
                      <tr>
                        <th className="text-left font-medium px-3 py-2 text-xs">Config</th>
                        <th className="text-left font-medium px-3 py-2 text-xs">Filename</th>
                        <th className="text-left font-medium px-3 py-2 text-xs">Date</th>
                        <th className="text-left font-medium px-3 py-2 text-xs">Size</th>
                        <th className="text-right font-medium px-3 py-2 text-xs">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {flatBackups.map((b) => (
                        <tr
                          key={`${b.pathEntryId}-${b.filename}`}
                          className="border-t border-border"
                        >
                          <td className="px-3 py-2 text-fg">{b.label}</td>
                          <td className="px-3 py-2 text-fg-2 font-mono text-xs">{b.filename}</td>
                          <td className="px-3 py-2 text-fg-2">{relativeTime(b.createdAt)}</td>
                          <td className="px-3 py-2 text-fg-2">{formatBytes(b.sizeBytes)}</td>
                          <td className="px-3 py-2 text-right">
                            <button
                              onClick={() =>
                                setRestoreTarget({
                                  ...b,
                                  expectedLastModified: scanResult
                                    ? findLastModified(scanResult, b.pathEntryId)
                                    : undefined,
                                })
                              }
                              className="btn-secondary btn-sm"
                            >
                              Restore
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          </div>
        </section>

        <section className="card p-6">
          <h2 className="text-sm font-semibold text-fg mb-4">About</h2>
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-fg-2">Version</span>
              <span className="font-mono text-fg">{__AIDIT_VERSION__}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-fg-2">GitHub</span>
              <a
                href="https://github.com/onurceri/aidit"
                target="_blank"
                rel="noopener noreferrer"
                className="text-fg inline-flex items-center gap-1 hover:underline"
              >
                github.com/onurceri/aidit
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        </section>

        <ConfirmModal
          open={restoreTarget !== null}
          title="Restore backup"
          description={`Restore ${restoreTarget?.filename}? This will overwrite the current config. A backup of the current state will be saved first.`}
          confirmLabel={restoring ? 'Restoring' : 'Restore'}
          variant="default"
          onConfirm={handleRestore}
          onCancel={() => setRestoreTarget(null)}
        />

        <ConfirmModal
          open={showResetBuiltinsModal}
          title="Re-initialize built-ins"
          description={`This will reset all ${builtinCount} built-in entries to their shipped defaults. User-added entries will not be affected.`}
          confirmLabel={resettingBuiltins ? 'Resetting' : 'Reset all'}
          variant="default"
          onConfirm={handleResetBuiltins}
          onCancel={() => setShowResetBuiltinsModal(false)}
        />
      </div>
    </Page>
  );
}
