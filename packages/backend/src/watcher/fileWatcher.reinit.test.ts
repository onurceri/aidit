import chokidar from 'chokidar';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { broadcast } from './wsServer.js';
import { closeWatcher, initializeWatcher, reinitializeWatcher } from './fileWatcher.js';

vi.mock('./wsServer.js', () => ({ broadcast: vi.fn() }));

describe('watcher reinitialization', () => {
  afterEach(async () => {
    await closeWatcher();
    vi.restoreAllMocks();
  });

  it('announces the new registry once, after watching again', async () => {
    initializeWatcher();
    const watch = vi.spyOn(chokidar, 'watch');
    const send = vi.mocked(broadcast);
    send.mockClear();

    await reinitializeWatcher();

    expect(send.mock.calls.map(([event]) => event.event)).toEqual([
      'registry:updated',
      'scan:full',
    ]);
    // One watcher for the registry paths and one for instruction files.
    expect(watch).toHaveBeenCalledTimes(2);
    expect(watch.mock.invocationCallOrder[1]).toBeLessThan(send.mock.invocationCallOrder[0]!);
  });
});
