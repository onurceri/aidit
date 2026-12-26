import { useCallback, useState } from 'react';
import {
  changeServer,
  changeServers,
  toServerInput,
  type ConfigResult,
  type McpServer,
} from '../api/client';
import { useToast } from '../context/ToastContext';
import { isConflictError } from '../lib/errors';

/** A copy as previewed: `toConfig` keeps the version the write is checked against. */
export interface PendingCopy {
  serverName: string;
  server: McpServer;
  fromConfig: ConfigResult;
  toConfig: ConfigResult;
  /** Agent and scope of each file. */
  fromLabel: string;
  toOwner: string;
  toLabel: string;
  losses: string[];
}

/** "Copy all" as confirmed: the files and server names are fixed when the dialog opens. */
export interface PendingSync {
  fromConfig: ConfigResult;
  toConfig: ConfigResult;
  toLabel: string;
  names: string[];
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Failed to copy';
}

const plural = (count: number) => `${count} server${count !== 1 ? 's' : ''}`;

export function useServerCopy(refresh: () => Promise<unknown>) {
  const { addToast } = useToast();
  const [syncing, setSyncing] = useState(false);
  const [copyingServer, setCopyingServer] = useState<string | null>(null);
  const [errors, setErrors] = useState<Map<string, string>>(new Map());

  const resetErrors = useCallback(() => setErrors(new Map()), []);

  const upsert = async (
    server: McpServer | undefined,
    to: ConfigResult,
    expectedLastModified: string,
    name = server?.name,
  ) => {
    const input = server ? toServerInput(server) : null;
    if (!input) throw new Error('Server cannot be copied to another config');
    const targetName = name ?? input.name;
    // A name the preview showed as free must still be free when it is written.
    const create = !to.mcpServers.some((s) => s.name === targetName);
    return changeServer(
      to.pathEntryId,
      { op: 'upsert', server: { ...input, name: targetName }, create, trigger: 'sync' },
      expectedLastModified,
      to.absolutePath,
    );
  };

  const copy = async ({ serverName, server, toConfig, toLabel }: PendingCopy, name: string) => {
    setCopyingServer(serverName);
    try {
      await upsert(server, toConfig, toConfig.lastModified, name);
      setErrors((prev) => {
        const next = new Map(prev);
        next.delete(serverName);
        return next;
      });
      addToast('success', `Copied "${name}" to ${toLabel}`);
      await refresh();
    } catch (err) {
      setErrors((prev) => new Map(prev).set(serverName, errorMessage(err)));
      if (isConflictError(err)) {
        addToast(
          'warning',
          'The destination config changed on disk. Refreshed the latest version — review and retry.',
        );
        await refresh();
      }
    } finally {
      setCopyingServer(null);
    }
  };

  const syncAll = async ({ fromConfig, toConfig, toLabel, names }: PendingSync) => {
    setSyncing(true);
    setErrors(new Map());

    const failed = new Map<string, string>();
    const servers = names.flatMap((name) => {
      const server = fromConfig.mcpServers.find((s) => s.name === name);
      const input = server ? toServerInput(server) : null;
      if (!input) failed.set(name, 'Server cannot be copied to another config');
      return input ? [input] : [];
    });

    try {
      const { results } =
        servers.length === 0
          ? { results: [] }
          : await changeServers(
              servers.map((server) => ({
                pathEntryId: toConfig.pathEntryId,
                server,
                // A name the preview showed as free must still be free when it is written.
                create: !toConfig.mcpServers.some((s) => s.name === server.name),
                expectedLastModified: toConfig.lastModified,
                expectedAbsolutePath: toConfig.absolutePath,
              })),
              { item: `${plural(servers.length)} to ${toLabel}` },
            );
      for (const result of results) {
        if (!result.ok) failed.set(result.serverName, result.error ?? 'Failed to copy');
      }
      setErrors(failed);
      if (failed.size === 0) {
        addToast('success', `Copied ${plural(names.length)} to ${toLabel}`);
      } else {
        addToast(
          'warning',
          `${names.length - failed.size}/${names.length} servers copied. ${failed.size} failed.`,
        );
      }
    } catch (err) {
      setErrors(new Map(names.map((name) => [name, errorMessage(err)])));
      addToast(
        'warning',
        isConflictError(err)
          ? 'Nothing was copied, because the destination config changed on disk. Review the latest version and retry.'
          : errorMessage(err),
      );
    } finally {
      setSyncing(false);
      await refresh();
    }
  };

  return { syncing, copyingServer, errors, resetErrors, copy, syncAll };
}
