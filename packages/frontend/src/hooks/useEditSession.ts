import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  changeServer,
  patchConfig,
  type ConfigResult,
  type McpServer,
  type ScanResult,
  type ServerInput,
  type ServerOperation,
} from '../api/client';
import { isConflictError } from '../lib/errors';
import {
  diskState,
  findConfig,
  rebaseSession,
  savedSession,
  type EditSession,
} from '../lib/editSession';

export interface FieldError {
  field: string;
  message: string;
}

const SAVE_CONFLICT =
  'Config changed on disk since it was loaded. Reload to review the latest version before saving again.';
const MODIFIED_WARNING =
  'Config was modified externally. Reload to review the latest version; your unsaved edits are preserved until you reload.';
const REMOVED_WARNING =
  'The config you are editing is no longer there. Your unsaved edits are preserved until you reload.';

/**
 * The editor state of the MCP page. Every write sends the file version the user was
 * looking at when the edit (or confirmation) began, never the latest scanned one.
 * A clean editor follows the disk; a dirty one only warns.
 */
export function useEditSession(scanResult: ScanResult | null, refresh: () => Promise<unknown>) {
  const [session, setSession] = useState<EditSession | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [apiErrors, setApiErrors] = useState<FieldError[] | null>(null);
  const [saveConflict, setSaveConflict] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);

  const live = useMemo(
    () => (session && scanResult ? findConfig(scanResult, session.config) : null),
    [session, scanResult],
  );
  const disk = session && scanResult ? diskState(session, live) : 'current';

  useEffect(() => {
    if (!session || dirty || saving || disk === 'current') return;
    setSession(live ? rebaseSession(session, live) : null);
  }, [session, dirty, saving, disk, live]);

  const reset = useCallback((next: EditSession | null) => {
    setSession(next);
    setDirty(false);
    setApiErrors(null);
    setSaveConflict(false);
    setDismissed(null);
  }, []);

  const open = useCallback(
    (
      kind: EditSession['kind'],
      agentId: string,
      config: ConfigResult,
      server: McpServer | null = null,
    ) => reset({ kind, agentId, config, server, revision: 0 }),
    [reset],
  );

  const close = useCallback(() => reset(null), [reset]);

  /** Writes one server operation against `base`; the caller refreshes. */
  const applyChange = useCallback(async (operation: ServerOperation, base: ConfigResult) => {
    try {
      await changeServer(base.pathEntryId, operation, base.lastModified, base.absolutePath);
      setSaveConflict(false);
    } catch (err) {
      if (isConflictError(err)) setSaveConflict(true);
      throw err;
    }
  }, []);

  const saveServer = async (server: ServerInput) => {
    if (!session) return;
    setSaving(true);
    setApiErrors(null);
    try {
      const originalName = session.server?.name;
      const create = !session.server;
      await applyChange({ op: 'upsert', server, originalName, create }, session.config);
      close();
      await refresh();
    } catch (err) {
      // A conflict shows as the banner instead.
      if (isConflictError(err)) return;
      if (err instanceof ApiError && err.errors) setApiErrors(err.errors);
      else if (err instanceof Error) {
        // fetch rejects with a TypeError when nothing answers.
        const message =
          err instanceof TypeError ? "Can't reach aidit. Is it still running?" : err.message;
        setApiErrors([{ field: 'root', message }]);
      }
    } finally {
      setSaving(false);
    }
  };

  const saveRaw = async (content: string) => {
    if (!session) return;
    const { pathEntryId, lastModified, absolutePath } = session.config;
    setSaving(true);
    try {
      const result = await patchConfig(pathEntryId, content, lastModified, absolutePath);
      setSession((current) =>
        current?.kind === 'json' && current.config.absolutePath === absolutePath
          ? savedSession(current, result)
          : current,
      );
      setSaveConflict(false);
      await refresh();
    } catch (err) {
      if (isConflictError(err)) setSaveConflict(true);
      throw err;
    } finally {
      setSaving(false);
    }
  };

  /** Drops the unsaved input and shows the file as it is now. */
  const reload = async () => {
    const next = session?.kind === 'json' && live ? rebaseSession(session, live) : null;
    reset(next && { ...next, revision: next.revision + 1 });
    await refresh();
  };

  const clearConflict = useCallback(() => setSaveConflict(false), []);

  const diskKey = live?.lastModified ?? 'removed';
  let warning: string | null = null;
  if (saveConflict) warning = SAVE_CONFLICT;
  else if (dirty && !saving && disk !== 'current' && dismissed !== diskKey) {
    warning = disk === 'removed' ? REMOVED_WARNING : MODIFIED_WARNING;
  }

  return {
    session,
    live,
    dirty,
    setDirty,
    saving,
    apiErrors,
    open,
    close,
    applyChange,
    saveServer,
    saveRaw,
    reload,
    warning,
    dismissWarning: () => {
      setDismissed(diskKey);
      setSaveConflict(false);
    },
    clearConflict,
  };
}
