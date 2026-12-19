import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  statSync,
  type BigIntStats,
} from 'node:fs';
import { detectFormat, parseContent } from './formats.js';
import type { ConfigFormat } from './types.js';

export interface ParseResult {
  raw: string;
  parsed: object | null;
  parseError: string | null;
  format: ConfigFormat;
}

export interface ConfigMeta {
  lastModified: string;
  sizeBytes: number;
}

export interface ConfigFileSnapshot {
  parseResult: ParseResult;
  meta: ConfigMeta;
}

export const MAX_CONFIG_CACHE_ENTRIES = 128;
export const MAX_CONFIG_CACHE_BYTES = 8 * 1024 * 1024;

interface CacheEntry {
  signature: string;
  result: ParseResult;
  meta: ConfigMeta;
  bytes: number;
}

const cache = new Map<string, CacheEntry>();
let cacheBytes = 0;
let cacheHits = 0;
let cacheMisses = 0;

function signatureOf(stat: BigIntStats): string {
  // ns timestamps, size and identity catch in-place writes, truncation and atomic renames.
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

function metaFromStat(stat: { mtime: Date; size: number }): ConfigMeta {
  return {
    lastModified: stat.mtime.toISOString(),
    sizeBytes: stat.size,
  };
}

function epochMeta(): ConfigMeta {
  return { lastModified: new Date(0).toISOString(), sizeBytes: 0 };
}

function removeCached(absolutePath: string): void {
  const existing = cache.get(absolutePath);
  if (!existing) return;
  cache.delete(absolutePath);
  cacheBytes -= existing.bytes;
}

function getCached(absolutePath: string, signature: string): CacheEntry | undefined {
  const entry = cache.get(absolutePath);
  if (!entry) return undefined;
  if (entry.signature !== signature) {
    removeCached(absolutePath);
    return undefined;
  }
  // Refresh LRU order without changing accounting.
  cache.delete(absolutePath);
  cache.set(absolutePath, entry);
  return entry;
}

function putCached(absolutePath: string, entry: CacheEntry): void {
  if (entry.bytes > MAX_CONFIG_CACHE_BYTES) {
    removeCached(absolutePath);
    return;
  }

  removeCached(absolutePath);
  cache.set(absolutePath, entry);
  cacheBytes += entry.bytes;

  while (cache.size > MAX_CONFIG_CACHE_ENTRIES || cacheBytes > MAX_CONFIG_CACHE_BYTES) {
    const oldestKey = cache.keys().next().value as string | undefined;
    if (oldestKey === undefined) break;
    removeCached(oldestKey);
  }
}

function readFailure(format: ConfigFormat, err: unknown): ConfigFileSnapshot {
  return {
    parseResult: {
      raw: '',
      parsed: null,
      parseError: `Failed to read file: ${err instanceof Error ? err.message : String(err)}`,
      format,
    },
    meta: epochMeta(),
  };
}

/**
 * Reads and parses a config file, reusing a bounded metadata-keyed cache when the
 * file's identity and timestamps are unchanged. Metadata is taken from the open
 * file descriptor so the cached payload always matches the signature.
 */
export function readConfigFile(absolutePath: string): ConfigFileSnapshot {
  const format = detectFormat(absolutePath);

  for (let attempt = 0; attempt < 2; attempt++) {
    let fd: number;
    try {
      fd = openSync(absolutePath, 'r');
    } catch (err) {
      removeCached(absolutePath);
      return readFailure(format, err);
    }

    try {
      const beforeStat = fstatSync(fd, { bigint: true });
      const signature = signatureOf(beforeStat);
      const cached = getCached(absolutePath, signature);
      if (cached) {
        cacheHits++;
        return { parseResult: cached.result, meta: cached.meta };
      }
      cacheMisses++;

      let raw: string;
      try {
        raw = readFileSync(fd, 'utf-8');
      } catch (err) {
        removeCached(absolutePath);
        return readFailure(format, err);
      }

      const afterStat = fstatSync(fd, { bigint: true });
      const afterSignature = signatureOf(afterStat);
      if (afterSignature !== signature && attempt === 0) {
        // The file changed while it was being read; retry with a fresh descriptor.
        continue;
      }

      const { parsed, error } = parseContent(raw, format);
      const parseResult: ParseResult = {
        raw,
        parsed,
        parseError: error,
        format,
      };
      const afterStatMs = fstatSync(fd);
      const meta = metaFromStat(afterStatMs);

      if (afterSignature === signature) {
        putCached(absolutePath, {
          signature,
          result: parseResult,
          meta,
          bytes: raw.length,
        });
      } else {
        removeCached(absolutePath);
      }

      return { parseResult, meta };
    } catch (err) {
      removeCached(absolutePath);
      return readFailure(format, err);
    } finally {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }

  return readFailure(format, new Error('File kept changing while being read'));
}

export function parseConfigFile(absolutePath: string): ParseResult {
  return readConfigFile(absolutePath).parseResult;
}

export function readConfigMeta(absolutePath: string): ConfigMeta {
  if (!existsSync(absolutePath)) {
    return epochMeta();
  }
  try {
    const stat = statSync(absolutePath);
    return {
      lastModified: stat.mtime.toISOString(),
      sizeBytes: stat.size,
    };
  } catch {
    return epochMeta();
  }
}

export function clearConfigCache(): void {
  cache.clear();
  cacheBytes = 0;
  cacheHits = 0;
  cacheMisses = 0;
}

export function invalidateConfigCache(absolutePath?: string): void {
  if (absolutePath === undefined) {
    clearConfigCache();
    return;
  }
  removeCached(absolutePath);
}

export function getConfigCacheStats(): {
  entries: number;
  bytes: number;
  hits: number;
  misses: number;
} {
  return { entries: cache.size, bytes: cacheBytes, hits: cacheHits, misses: cacheMisses };
}
