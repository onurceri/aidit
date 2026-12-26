import { useMemo } from 'react';
import { maskSecrets } from '../lib/exposure';
import { TextDiff } from './TextDiff';

interface DiffViewProps {
  oldJson: Record<string, unknown>;
  newJson: Record<string, unknown>;
  oldLabel?: string;
  newLabel?: string;
}

const ORDER_INDEPENDENT_KEYS = new Set(['env', 'environment', 'envs', 'headers', 'http_headers']);

/** Sorts maps whose order means nothing, so they don't show up as a difference. */
function sortMaps(value: unknown, key: string | null): unknown {
  if (Array.isArray(value)) return value.map((item) => sortMaps(item, null));
  if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    if (key && ORDER_INDEPENDENT_KEYS.has(key)) entries.sort(([a], [b]) => a.localeCompare(b));
    return Object.fromEntries(entries.map(([name, item]) => [name, sortMaps(item, name)]));
  }
  return value;
}

/** Compares two config entries. Values that may be credentials are covered. */
export function DiffView({
  oldJson,
  newJson,
  oldLabel = 'Source',
  newLabel = 'Target',
}: DiffViewProps) {
  const [oldText, newText] = useMemo(
    () =>
      [oldJson, newJson].map(
        (json) => JSON.stringify(sortMaps(maskSecrets(json), null), null, 2) + '\n',
      ),
    [oldJson, newJson],
  );

  return (
    <TextDiff oldText={oldText} newText={newText} oldLabel={oldLabel} newLabel={newLabel} full />
  );
}
