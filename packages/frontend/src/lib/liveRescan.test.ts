import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDebouncer, trackConnection } from './liveRescan';

describe('createDebouncer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs once after a burst', () => {
    const run = vi.fn();
    const { schedule } = createDebouncer(run, 300, 1500);
    schedule();
    vi.advanceTimersByTime(200);
    schedule();
    vi.advanceTimersByTime(299);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('is not starved by constant calls', () => {
    const run = vi.fn();
    const { schedule } = createDebouncer(run, 300, 1500);
    for (let t = 0; t < 3000; t += 100) {
      schedule();
      vi.advanceTimersByTime(100);
    }
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('can be cancelled', () => {
    const run = vi.fn();
    const debouncer = createDebouncer(run, 300, 1500);
    debouncer.schedule();
    debouncer.cancel();
    vi.advanceTimersByTime(2000);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('trackConnection', () => {
  const replay = (statuses: Parameters<typeof trackConnection>[1][]) => {
    let missed = false;
    return statuses.map((status) => {
      const next = trackConnection(missed, status);
      missed = next.missed;
      return next.rescan;
    });
  };

  it('does not rescan on the first connection', () => {
    expect(replay(['connecting', 'connected'])).toEqual([false, false]);
  });

  it('rescans once on a reconnection', () => {
    expect(
      replay(['connected', 'disconnected', 'connecting', 'disconnected', 'connected']),
    ).toEqual([false, false, false, false, true]);
  });
});
