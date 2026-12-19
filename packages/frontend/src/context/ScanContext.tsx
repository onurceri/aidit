import { createContext, useReducer, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { fetchScan, type ScanResult, ApiError } from '../api/client';
import { setHomeDir } from '../lib/paths';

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
      return { ...state, loading: true, error: null };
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
  refresh: () => Promise<void>;
}

export const ScanContext = createContext<ScanContextValue | null>(null);

export function ScanProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(scanReducer, initialState);
  const mountedRef = useRef(false);
  const activeRef = useRef<Promise<void> | null>(null);
  const pendingRef = useRef(false);
  const waitersRef = useRef<Array<() => void>>([]);
  const requestSeqRef = useRef(0);
  const initialFetchRef = useRef(false);

  const fetchOnce = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    dispatch({ type: 'FETCH_START' });
    try {
      const result = await fetchScan();
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      setHomeDir(result.homeDir);
      dispatch({ type: 'FETCH_SUCCESS', payload: result });
    } catch (err) {
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Failed to fetch scan results';
      dispatch({ type: 'FETCH_ERROR', payload: message });
    }
  }, []);

  const refresh = useCallback((): Promise<void> => {
    if (!mountedRef.current) return Promise.resolve();

    if (activeRef.current) {
      // Coalesce any number of refreshes during a fetch into a single trailing fetch.
      pendingRef.current = true;
      return new Promise<void>((resolve) => {
        waitersRef.current.push(resolve);
      });
    }

    const run = (async () => {
      try {
        do {
          pendingRef.current = false;
          await fetchOnce();
        } while (pendingRef.current && mountedRef.current);
      } finally {
        activeRef.current = null;
        const waiters = waitersRef.current;
        waitersRef.current = [];
        for (const resolve of waiters) resolve();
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

  return <ScanContext.Provider value={{ ...state, refresh }}>{children}</ScanContext.Provider>;
}
