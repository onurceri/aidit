import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  clearConfigCache,
  getConfigCacheStats,
  MAX_CONFIG_CACHE_ENTRIES,
  parseConfigFile,
  readConfigFile,
} from './configParser.js';

const dir = mkdtempSync(join(tmpdir(), 'aidit-config-parser-'));

beforeEach(() => {
  clearConfigCache();
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('config parser cache', () => {
  it('reuses parsed content for an unchanged file and reports meta', () => {
    const file = join(dir, 'cache.json');
    writeFileSync(file, '{"mcpServers":{"fs":{"command":"npx"}}}');

    const first = readConfigFile(file);
    expect(first.parseResult).toMatchObject({
      format: 'json',
      parseError: null,
      parsed: { mcpServers: { fs: { command: 'npx' } } },
    });
    expect(first.meta.sizeBytes).toBeGreaterThan(0);
    expect(getConfigCacheStats()).toMatchObject({ entries: 1, misses: 1, hits: 0 });

    const second = parseConfigFile(file);
    expect(second.parsed).toEqual(first.parseResult.parsed);
    expect(getConfigCacheStats()).toMatchObject({ entries: 1, misses: 1, hits: 1 });
  });

  it('invalidates on in-place writes, including same-size updates', () => {
    const file = join(dir, 'invalidated.json');
    writeFileSync(file, '{"a":1}');
    utimesSync(file, new Date(1_000_000_000_000), new Date(1_000_000_000_000));
    expect(parseConfigFile(file).parsed).toEqual({ a: 1 });

    writeFileSync(file, '{"a":2}');
    utimesSync(file, new Date(1_000_000_001_000), new Date(1_000_000_001_000));
    expect(parseConfigFile(file).parsed).toEqual({ a: 2 });
    expect(getConfigCacheStats().misses).toBe(2);
  });

  it('invalidates on atomic replacement even when times and size match', () => {
    const file = join(dir, 'replaced.json');
    const temp = join(dir, 'replaced.tmp');
    const timestamp = new Date(1_000_000_000_000);
    writeFileSync(file, '{"a":1}');
    utimesSync(file, timestamp, timestamp);
    expect(parseConfigFile(file).parsed).toEqual({ a: 1 });

    writeFileSync(temp, '{"a":2}');
    utimesSync(temp, timestamp, timestamp);
    renameSync(temp, file);
    expect(parseConfigFile(file).parsed).toEqual({ a: 2 });
  });

  it('does not serve stale content after deletion', () => {
    const file = join(dir, 'deleted.json');
    writeFileSync(file, '{"a":1}');
    expect(parseConfigFile(file).parsed).toEqual({ a: 1 });

    unlinkSync(file);
    const result = readConfigFile(file);
    expect(result.parseResult.parsed).toBeNull();
    expect(result.parseResult.parseError).toContain('Failed to read file');
    expect(result.meta).toEqual({ lastModified: new Date(0).toISOString(), sizeBytes: 0 });
    expect(getConfigCacheStats().entries).toBe(0);
  });

  it('bounds the number of cached files', () => {
    const total = MAX_CONFIG_CACHE_ENTRIES + 5;
    for (let i = 0; i < total; i++) {
      const file = join(dir, `bounded-${i}.json`);
      writeFileSync(file, `{"i":${i}}`);
      parseConfigFile(file);
    }

    const stats = getConfigCacheStats();
    expect(stats.entries).toBe(MAX_CONFIG_CACHE_ENTRIES);
    expect(stats.bytes).toBeLessThanOrEqual(8 * 1024 * 1024);
  });
});
