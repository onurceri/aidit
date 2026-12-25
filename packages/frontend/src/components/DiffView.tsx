import { useMemo } from 'react';
import { TextDiff } from './TextDiff';

interface DiffViewProps {
  oldJson: Record<string, unknown>;
  newJson: Record<string, unknown>;
  oldLabel?: string;
  newLabel?: string;
  /** Redact values whose keys look like credentials. Defaults to true. */
  maskSecrets?: boolean;
}

const SECRET_KEY_RE =
  /(secret|token|password|passwd|passphrase|api[-_]?key|apikey|authorization|cookie|credential|private[-_]?key|access[-_]?key|bearer|session)/i;
const ORDER_INDEPENDENT_KEYS = new Set(['env', 'environment', 'envs', 'headers', 'http_headers']);

function isSecretKey(key: string): boolean {
  return SECRET_KEY_RE.test(key);
}

function normalizeForDisplay(value: unknown, key: string | null, maskSecrets: boolean): unknown {
  if (typeof value === 'string') {
    return maskSecrets && key && isSecretKey(key) ? '••••••' : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeForDisplay(item, null, maskSecrets));
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (key && ORDER_INDEPENDENT_KEYS.has(key)) {
      entries.sort(([a], [b]) => a.localeCompare(b));
    }
    const out: Record<string, unknown> = {};
    for (const [entryKey, entryValue] of entries) {
      out[entryKey] = normalizeForDisplay(entryValue, entryKey, maskSecrets);
    }
    return out;
  }
  return value;
}

export function DiffView({
  oldJson,
  newJson,
  oldLabel = 'Source',
  newLabel = 'Target',
  maskSecrets = true,
}: DiffViewProps) {
  const [oldText, newText] = useMemo(
    () =>
      [oldJson, newJson].map(
        (json) => JSON.stringify(normalizeForDisplay(json, null, maskSecrets), null, 2) + '\n',
      ),
    [oldJson, newJson, maskSecrets],
  );

  return (
    <TextDiff oldText={oldText} newText={newText} oldLabel={oldLabel} newLabel={newLabel} full />
  );
}
