import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearConfigCache, getConfigCacheStats } from './configParser.js';
import { readConfig } from './readConfig.js';

const dir = mkdtempSync(join(tmpdir(), 'aidit-read-config-'));

beforeEach(() => {
  clearConfigCache();
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('readConfig', () => {
  it('extracts MCP servers through the parse cache and refreshes on changes', () => {
    const file = join(dir, 'mcp.json');
    writeFileSync(
      file,
      JSON.stringify({
        mcpServers: {
          fs: { command: 'npx', args: ['-y', 'fs-mcp'] },
        },
      }),
    );
    const target = {
      pathEntryId: 'claude-global',
      absolutePath: file,
      scope: 'global' as const,
      agent: 'claude-code',
    };

    const first = readConfig(target);
    expect(first).toMatchObject({
      pathEntryId: 'claude-global',
      absolutePath: file,
      scope: 'global',
      format: 'json',
      dialect: 'mcp-servers',
      parseError: null,
    });
    expect(first.mcpServers).toHaveLength(1);
    expect(first.mcpServers[0]).toMatchObject({ name: 'fs', command: 'npx' });
    expect(getConfigCacheStats().misses).toBe(1);

    const second = readConfig(target);
    expect(second.mcpServers[0]).toMatchObject({ name: 'fs', command: 'npx' });
    expect(getConfigCacheStats()).toMatchObject({ hits: 1, misses: 1 });

    writeFileSync(
      file,
      JSON.stringify({
        mcpServers: {
          web: { url: 'https://example.com/mcp' },
        },
      }),
    );
    utimesSync(file, new Date(1_000_000_002_000), new Date(1_000_000_002_000));
    const updated = readConfig(target);
    expect(updated.mcpServers).toHaveLength(1);
    expect(updated.mcpServers[0]).toMatchObject({
      name: 'web',
      transport: 'http',
      url: 'https://example.com/mcp',
    });
    expect(updated.raw).toContain('https://example.com/mcp');
  });

  it('returns a parse error after the file is removed', () => {
    const file = join(dir, 'gone.json');
    writeFileSync(file, '{"mcpServers":{}}');
    const target = {
      pathEntryId: 'gone',
      absolutePath: file,
      scope: 'project' as const,
      agent: null,
    };

    expect(readConfig(target).parseError).toBeNull();
    unlinkSync(file);

    const missing = readConfig(target);
    expect(missing.parsed).toBeNull();
    expect(missing.parseError).toContain('Failed to read file');
    expect(missing.lastModified).toBe(new Date(0).toISOString());
    expect(missing.sizeBytes).toBe(0);
  });
});
