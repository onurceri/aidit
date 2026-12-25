import { AlertTriangle } from 'lucide-react';
import { useScan } from '../hooks/useScan';

/** Shown when a rescan failed but earlier results are still on screen. */
export function StaleScanNotice() {
  const { scanResult, error, loading, refresh } = useScan();
  if (!scanResult || !error) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-md border border-border-strong bg-surface px-3 py-2 shadow-md"
    >
      <AlertTriangle className="w-4 h-4 text-fg flex-shrink-0" />
      <p className="text-xs text-fg">Couldn&apos;t refresh, showing the last scan: {error}</p>
      <button type="button" onClick={refresh} disabled={loading} className="btn-secondary btn-sm">
        Retry
      </button>
    </div>
  );
}
