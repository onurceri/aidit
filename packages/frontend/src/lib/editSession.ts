import type { ConfigResult, McpServer, ScanResult } from '../api/client';

/**
 * An open editor. It keeps the version of the file it started from, so that a
 * background rescan can neither discard typed input nor move the stale-write check.
 */
export interface EditSession {
  kind: 'form' | 'add' | 'json';
  agentId: string;
  /** The file as it was when editing began, or at the last save or reload. */
  config: ConfigResult;
  /** The server being edited in a `form` session. */
  server: McpServer | null;
  /** `lastModified` replaced by our own save; scans may still report it briefly. */
  superseded?: string;
  /** Bumped to remount the editor on reload. */
  revision: number;
}

export type DiskState = 'current' | 'changed' | 'removed';

export function findConfig(
  scanResult: ScanResult,
  target: Pick<ConfigResult, 'pathEntryId' | 'absolutePath'>,
): ConfigResult | null {
  const all = [...scanResult.agents.flatMap((a) => a.configs), ...scanResult.projectConfigs];
  return (
    all.find(
      (c) => c.pathEntryId === target.pathEntryId && c.absolutePath === target.absolutePath,
    ) ?? null
  );
}

export function diskState(session: EditSession, live: ConfigResult | null): DiskState {
  if (!live) return 'removed';
  return live.lastModified === session.config.lastModified ||
    live.lastModified === session.superseded
    ? 'current'
    : 'changed';
}

/** Moves a session onto the latest file; null when what it edited is gone. */
export function rebaseSession(session: EditSession, live: ConfigResult): EditSession | null {
  let server: McpServer | null = null;
  if (session.kind === 'form') {
    server = live.mcpServers.find((s) => s.name === session.server?.name) ?? null;
    if (!server) return null;
  }
  return { ...session, config: live, server, superseded: undefined };
}

/** The session after the raw editor wrote the file. */
export function savedSession(session: EditSession, result: ConfigResult): EditSession {
  return {
    ...session,
    superseded: session.config.lastModified,
    config: {
      ...session.config,
      raw: result.raw,
      parsed: result.parsed,
      parseError: result.parseError,
      mcpServers: result.mcpServers,
      lastModified: result.lastModified,
      sizeBytes: result.sizeBytes,
    },
  };
}
