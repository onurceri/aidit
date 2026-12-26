import {
  createContext,
  useReducer,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { fetchScan, type ScanResult, ApiError } from '../api/client';
import { setHomeDir } from '../lib/paths';
import { useWatcher } from '../hooks/useWatcher';
import {
  createDebouncer,
  trackConnection,
  RESCAN_EVENTS,
  RESCAN_MAX_WAIT_MS,
  RESCAN_WAIT_MS,
} from '../lib/liveRescan';

interface ScanState {
  scanResult: ScanResult | null;
  loading: boolean;
  error: string | null;
  lastScanned: string | null;
}

type ScanAction =
  | { type: 'FETCH_START' }
  | { type: 'FETCH_SUCCESS'; payload: ScanResult }
  | { type: 'FETCH_ERROR'; payload: string };

const initialState: ScanState = {
  scanResult: null,
  loading: true,
  error: null,
  lastScanned: null,
};

function scanReducer(state: ScanState, action: ScanAction): ScanState {
  switch (action.type) {
    case 'FETCH_START':
      // An earlier failure stays visible until a rescan succeeds, so it doesn't flicker.
      return { ...state, loading: true, error: state.scanResult ? state.error : null };
    case 'FETCH_SUCCESS':
      return {
        scanResult: action.payload,
        loading: false,
        error: null,
        lastScanned: action.payload.scannedAt,
      };
    case 'FETCH_ERROR':
      return { ...state, loading: false, error: action.payload };
    default:
      return state;
  }
}

export interface ScanContextValue {
  scanResult: ScanResult | null;
  loading: boolean;
  error: string | null;
  lastScanned: string | null;
  /** Resolves with the new result, or null when the scan failed. */
  refresh: () => Promise<ScanResult | null>;
}

export const ScanContext = createContext<ScanContextValue | null>(null);

export function ScanProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(scanReducer, initialState);
  const mountedRef = useRef(false);
  const activeRef = useRef<Promise<ScanResult | null> | null>(null);
  const pendingRef = useRef(false);
  const waitersRef = useRef<Array<(result: ScanResult | null) => void>>([]);
  const requestSeqRef = useRef(0);
  const initialFetchRef = useRef(false);

  const fetchOnce = useCallback(async (): Promise<ScanResult | null> => {
    const seq = ++requestSeqRef.current;
    dispatch({ type: 'FETCH_START' });
    try {
      const result = await fetchScan();
      if (!mountedRef.current || seq !== requestSeqRef.current) return null;
      setHomeDir(result.homeDir);
      dispatch({ type: 'FETCH_SUCCESS', payload: result });
      return result;
    } catch (err) {
      if (!mountedRef.current || seq !== requestSeqRef.current) return null;
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Failed to fetch scan results';
      dispatch({ type: 'FETCH_ERROR', payload: message });
      return null;
    }
  }, []);

  const refresh = useCallback((): Promise<ScanResult | null> => {
    if (!mountedRef.current) return Promise.resolve(null);

    if (activeRef.current) {
      // Coalesce any number of refreshes during a fetch into a single trailing fetch.
      pendingRef.current = true;
      return new Promise((resolve) => {
        waitersRef.current.push(resolve);
      });
    }

    const run = (async () => {
      let result: ScanResult | null = null;
      try {
        do {
          pendingRef.current = false;
          result = await fetchOnce();
        } while (pendingRef.current && mountedRef.current);
        return result;
      } finally {
        activeRef.current = null;
        const waiters = waitersRef.current;
        waitersRef.current = [];
        for (const resolve of waiters) resolve(result);
      }
    })();

    activeRef.current = run;
    return run;
  }, [fetchOnce]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (initialFetchRef.current) return;
    initialFetchRef.current = true;
    void refresh();
  }, [refresh]);

  // Live updates: this provider is the only place that rescans on watcher events.
  const { status, subscribe, unsubscribe } = useWatcher();
  const scheduleRef = useRef<() => void>(() => {});
  const missedEventsRef = useRef(false);

  useEffect(() => {
    const debouncer = createDebouncer(() => void refresh(), RESCAN_WAIT_MS, RESCAN_MAX_WAIT_MS);
    scheduleRef.current = debouncer.schedule;
    for (const event of RESCAN_EVENTS) subscribe(event, debouncer.schedule);
    return () => {
      for (const event of RESCAN_EVENTS) unsubscribe(event, debouncer.schedule);
      debouncer.cancel();
    };
  }, [refresh, subscribe, unsubscribe]);

  useEffect(() => {
    const next = trackConnection(missedEventsRef.current, status);
    missedEventsRef.current = next.missed;
    if (next.rescan) scheduleRef.current();
  }, [status]);

  const value = useMemo(() => ({ ...state, refresh }), [state, refresh]);

  return <ScanContext.Provider value={value}>{children}</ScanContext.Provider>;
}
