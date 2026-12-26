import { useCallback, useEffect, useRef, useState } from 'react';
import { shouldReloadOnScan } from '../lib/skills';
import { useScan } from './useScan';

/**
 * A page's own list, loaded on mount and again after each scan, so ScanProvider stays the
 * only place that reacts to file events. A failed reload keeps the list and sets `error`.
 */
export function useScannedList<T>(fetchList: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const { lastScanned } = useScan();
  const sequence = useRef(0);

  const reload = useCallback(async () => {
    const seq = ++sequence.current;
    setLoading(true);
    try {
      const result = await fetchList();
      if (seq !== sequence.current) return;
      setData(result);
      setError(null);
    } catch (err) {
      if (seq !== sequence.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load');
    }
    setLoading(false);
  }, [fetchList]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const seenScan = useRef(lastScanned);
  useEffect(() => {
    const changed = shouldReloadOnScan(seenScan.current, lastScanned);
    seenScan.current = lastScanned;
    if (changed) void reload();
  }, [lastScanned, reload]);

  return { data, error, loading, reload };
}
