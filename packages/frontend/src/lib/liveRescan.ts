export const RESCAN_EVENTS = [
  'config:changed',
  'config:added',
  'config:removed',
  'text:changed',
  'scan:full',
  'registry:updated',
] as const;

export const RESCAN_WAIT_MS = 300;
export const RESCAN_MAX_WAIT_MS = 1500;

/** Trailing debounce that still fires within `maxWait` when calls never stop. */
export function createDebouncer(run: () => void, wait: number, maxWait: number) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let deadline = 0;

  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const schedule = () => {
    const now = Date.now();
    if (timer === null) deadline = now + maxWait;
    else clearTimeout(timer);
    timer = setTimeout(
      () => {
        timer = null;
        run();
      },
      Math.max(0, Math.min(wait, deadline - now)),
    );
  };

  return { schedule, cancel };
}

/**
 * Events are lost while the socket is down, so a connection that follows a drop
 * needs a rescan. The first successful connection does not.
 */
export function trackConnection(
  missed: boolean,
  status: 'connecting' | 'connected' | 'disconnected',
): { missed: boolean; rescan: boolean } {
  if (status === 'disconnected') return { missed: true, rescan: false };
  if (status === 'connected') return { missed: false, rescan: missed };
  return { missed, rescan: false };
}
