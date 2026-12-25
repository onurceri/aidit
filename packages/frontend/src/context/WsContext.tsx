import { createContext, useReducer, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { getAuthToken, type WsEvent } from '../api/client';

type WsStatus = 'connecting' | 'connected' | 'disconnected';

type WsEventListener = (event: WsEvent) => void;

interface WsState {
  status: WsStatus;
  lastEvent: WsEvent | null;
}

type WsAction = { type: 'SET_STATUS'; status: WsStatus } | { type: 'SET_EVENT'; event: WsEvent };

const initialState: WsState = {
  status: 'connecting',
  lastEvent: null,
};

function wsReducer(state: WsState, action: WsAction): WsState {
  switch (action.type) {
    case 'SET_STATUS':
      return { ...state, status: action.status };
    case 'SET_EVENT':
      return { ...state, lastEvent: action.event };
    default:
      return state;
  }
}

export interface WsContextValue {
  status: WsStatus;
  lastEvent: WsEvent | null;
  subscribe: (eventType: string, callback: WsEventListener) => void;
  unsubscribe: (eventType: string, callback: WsEventListener) => void;
}

export const WsContext = createContext<WsContextValue | null>(null);

const MAX_BACKOFF = 30000;
const INITIAL_BACKOFF = 1000;
const BURST_WINDOW_MS = 50;

function buildWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const token = getAuthToken();
  const query = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${protocol}//${window.location.host}/ws/watch${query}`;
}

function eventKey(event: WsEvent): string {
  const raw = event as WsEvent & { event: string; absolutePath?: string };
  return `${raw.event}:${event.pathEntryId ?? ''}:${raw.absolutePath ?? ''}`;
}

export function WsProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(wsReducer, initialState);
  const listenersRef = useRef<Map<string, Set<WsEventListener>>>(new Map());
  const wsRef = useRef<WebSocket | null>(null);
  const backoffRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shouldReconnectRef = useRef(true);
  const pendingEventsRef = useRef<Map<string, WsEvent>>(new Map());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isBackgroundRef = useRef(
    typeof document !== 'undefined' && document.visibilityState === 'hidden',
  );

  const deliverEvents = useCallback((events: WsEvent[]) => {
    if (events.length === 0) return;
    dispatch({ type: 'SET_EVENT', event: events[events.length - 1] });

    for (const event of events) {
      const listeners = listenersRef.current.get(event.event);
      if (!listeners) continue;
      for (const cb of [...listeners]) {
        try {
          cb(event);
        } catch {
          /* isolate listener failures */
        }
      }
    }
  }, []);

  const flushPending = useCallback(() => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    if (pendingEventsRef.current.size === 0) return;
    const events = Array.from(pendingEventsRef.current.values());
    pendingEventsRef.current.clear();
    deliverEvents(events);
  }, [deliverEvents]);

  const scheduleFlush = useCallback(() => {
    if (isBackgroundRef.current || flushTimerRef.current) return;
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null;
      flushPending();
    }, BURST_WINDOW_MS);
  }, [flushPending]);

  const connect = useCallback(() => {
    const previous = wsRef.current;
    if (previous) {
      wsRef.current = null;
      previous.close();
    }

    dispatch({ type: 'SET_STATUS', status: 'connecting' });

    const ws = new WebSocket(buildWsUrl());
    wsRef.current = ws;

    ws.onopen = () => {
      if (wsRef.current !== ws) return;
      backoffRef.current = 0;
      dispatch({ type: 'SET_STATUS', status: 'connected' });
    };

    ws.onmessage = (raw) => {
      if (wsRef.current !== ws) return;
      try {
        const event = JSON.parse(raw.data as string) as WsEvent;
        const key = eventKey(event);
        const pending = pendingEventsRef.current;
        pending.delete(key);
        pending.set(key, event);
        scheduleFlush();
      } catch {
        /* ignore malformed messages */
      }
    };

    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      wsRef.current = null;
      dispatch({ type: 'SET_STATUS', status: 'disconnected' });

      if (!shouldReconnectRef.current) return;

      const delay = Math.min(
        backoffRef.current === 0 ? INITIAL_BACKOFF : backoffRef.current * 2,
        MAX_BACKOFF,
      );
      backoffRef.current = delay;

      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        connect();
      }, delay);
    };

    ws.onerror = () => {
      if (wsRef.current === ws) ws.close();
    };
  }, [scheduleFlush]);

  useEffect(() => {
    shouldReconnectRef.current = true;
    connect();

    return () => {
      shouldReconnectRef.current = false;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (wsRef.current) {
        const ws = wsRef.current;
        wsRef.current = null;
        ws.close();
      }
    };
  }, [connect]);

  useEffect(() => {
    const pending = pendingEventsRef.current;
    return () => {
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pending.clear();
    };
  }, []);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        isBackgroundRef.current = false;
        flushPending();
      } else {
        isBackgroundRef.current = true;
        if (flushTimerRef.current) {
          clearTimeout(flushTimerRef.current);
          flushTimerRef.current = null;
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [flushPending]);

  const subscribe = useCallback((eventType: string, callback: WsEventListener) => {
    const map = listenersRef.current;
    let set = map.get(eventType);
    if (!set) {
      set = new Set();
      map.set(eventType, set);
    }
    set.add(callback);
  }, []);

  const unsubscribe = useCallback((eventType: string, callback: WsEventListener) => {
    const map = listenersRef.current;
    const set = map.get(eventType);
    if (set) {
      set.delete(callback);
      if (set.size === 0) {
        map.delete(eventType);
      }
    }
  }, []);

  return (
    <WsContext.Provider
      value={{ status: state.status, lastEvent: state.lastEvent, subscribe, unsubscribe }}
    >
      {children}
    </WsContext.Provider>
  );
}
