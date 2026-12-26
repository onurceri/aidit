import type { HistoryContent } from '../../../shared/history.js';
import type { TargetRow } from '../db/operations.js';
import { getEntryById } from '../db/pathRegistry.js';
import { detectFormat, parseContent } from '../scanner/formats.js';
import { extractMcp } from '../scanner/mcpExtractor.js';
import { preferredDialect } from '../scanner/readConfig.js';
import type { FileState } from '../writer/fileState.js';
import { parseRegistry, REGISTRY_ID } from './registryHistory.js';
import type { Redactor } from './redact.js';

const MAX_VIEW_BYTES = 512 * 1024;

function decodeText(content: Buffer): string | null {
  if (content.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    return null;
  }
}

/** Only the servers. The rest of a config can hold anything, so it is not shown at all. */
function describeConfig(row: TargetRow, text: string, redactor: Redactor): string | null {
  const { parsed } = parseContent(text, row.projection ? 'json' : detectFormat(row.real_path));
  if (!parsed) return null;
  const agent = row.agent ?? getEntryById(row.logical_id.slice('config:'.length))?.agent ?? null;
  const { dialect, options } = preferredDialect(agent, row.real_path);
  const servers = extractMcp(parsed, dialect, options).servers.map((server) => ({
    name: redactor.text(server.name),
    enabled: server.enabled,
    transport: server.transport,
    command: server.command === undefined ? undefined : redactor.text(server.command),
    args: server.args && redactor.args(server.args),
    url: server.url === undefined ? undefined : redactor.url(server.url),
    env: redactor.values(server.env),
    headers: redactor.values(server.headers),
  }));
  return JSON.stringify(servers, null, 2);
}

/** One recorded or current version, as History may show it. */
export function describeContent(
  row: TargetRow,
  state: FileState,
  redactor: Redactor,
): HistoryContent {
  const facts = { state: state.state, size: state.size, mode: state.mode };
  if (!state.content) return { ...facts, kind: 'none' };
  if (state.content.length > MAX_VIEW_BYTES)
    return { ...facts, kind: 'hidden', reason: 'too_large' };
  if (row.logical_id === REGISTRY_ID) {
    try {
      const lines = parseRegistry(state.content).map(
        (entry) =>
          `${entry.enabled ? 'on ' : 'off'} ${entry.scope} ${entry.type} ${entry.id} (${entry.label}): ${entry.path}`,
      );
      return { ...facts, kind: 'text', text: redactor.text(lines.sort().join('\n')) };
    } catch {
      return { ...facts, kind: 'hidden', reason: 'unparseable' };
    }
  }
  const text = decodeText(state.content);
  if (text === null) return { ...facts, kind: 'binary' };
  if (!row.logical_id.startsWith('config:')) {
    return { ...facts, kind: 'text', text: redactor.text(text) };
  }
  const config = describeConfig(row, text, redactor);
  return config === null
    ? { ...facts, kind: 'hidden', reason: 'unparseable' }
    : { ...facts, kind: 'servers', text: config };
}
