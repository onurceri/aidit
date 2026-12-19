import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer } from '../server.js';
import { scan } from '../scanner/index.js';
import {
  CLAUDE_LOCAL_PROJECT_ENTRY_ID,
  claudeLocalVirtualId,
  resolveConfigLocation,
} from '../scanner/virtualConfigs.js';
import { deleteEntry, upsertEntry } from '../db/pathRegistry.js';
import { initializeRegistry } from '../registry/pathRegistry.js';
import { canonicalizePath } from '../canonicalPath.js';
import {
  applyServerChange,
  createBackup,
  listBackups,
  restoreBackup,
  safeWrite,
  SafeWriteError,
} from './index.js';

const home = mkdtempSync(join(tmpdir(), 'aidit-claude-restore-home-'));
const projectA = mkdtempSync(join(tmpdir(), 'aidit-claude-restore-a-'));
const projectB = mkdtempSync(join(tmpdir(), 'aidit-claude-restore-b-'));
const projectC = mkdtempSync(join(tmpdir(), 'aidit-claude-restore-c-'));
const claudeConfig = join(home, '.claude.json');

function baseDocument(): Record<string, unknown> {
  return {
    mcpServers: { 'global-secret': { command: 'global-secret-cmd' } },
    otherTopLevel: { secret: 'keep-top' },
    projects: {
      [projectA]: {
        allowedTools: ['Bash'],
        mcpServers: {
          'a-server': { command: 'node', args: ['a.js'] },
        },
      },
      [projectB]: {
        custom: 42,
        mcpServers: {
          'b-secret': { command: 'b-secret-cmd' },
        },
      },
    },
  };
}

function writePhysical(value: Record<string, unknown>): void {
  writeFileSync(claudeConfig, JSON.stringify(value, null, 2) + '\n');
}

function readPhysical(): Record<string, unknown> {
  return JSON.parse(readFileSync(claudeConfig, 'utf-8')) as Record<string, unknown>;
}

function localClaudeConfig() {
  const result = scan({ cwd: projectA, triggeredBy: 'manual' });
  const local = result.agents
    .find((agent) => agent.id === 'claude-code')
    ?.configs.find((config) => config.pathEntryId.startsWith(`${CLAUDE_LOCAL_PROJECT_ENTRY_ID}-`));
  if (!local) throw new Error('Expected Claude local project virtual config');
  return local;
}

function upsert(name: string) {
  return {
    op: 'upsert' as const,
    server: { name, transport: 'stdio' as const, command: 'echo', enabled: true },
  };
}

let server: http.Server;
let port: number;

beforeAll(async () => {
  process.env.HOME = home;
  process.env.XDG_CONFIG_HOME = join(home, '.config');
  initializeRegistry();
  ({ httpServer: server } = createServer());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  writePhysical(baseDocument());
});

const base = () => `http://127.0.0.1:${port}`;

describe('Claude local project virtual config integration', () => {
  it('scans with the virtual target id and only the active project projection', () => {
    const local = localClaudeConfig();
    expect(local.pathEntryId).toBe(claudeLocalVirtualId(CLAUDE_LOCAL_PROJECT_ENTRY_ID, projectA));
    expect(local.pathEntryId).not.toBe(CLAUDE_LOCAL_PROJECT_ENTRY_ID);
    expect(local.mcpServers.map((s) => s.name)).toEqual(['a-server']);
    expect(local.raw).not.toContain('b-secret');
    expect(local.raw).not.toContain('global-secret');
  });

  it('backup restore merges only the workspace mcpServers into the latest physical file', () => {
    const local = localClaudeConfig();
    const target = canonicalizePath(claudeConfig);
    const beforeBackups = new Set(listBackups(local.pathEntryId, target).map((b) => b.filename));

    applyServerChange(local.pathEntryId, upsert('a-added'), 'user_form', projectA);
    const backup = listBackups(local.pathEntryId, target).find(
      (b) => !beforeBackups.has(b.filename),
    );
    expect(backup).toBeDefined();
    if (!backup) return;

    const physical = readPhysical() as {
      mcpServers: Record<string, unknown>;
      otherTopLevel: unknown;
      projects: Record<string, Record<string, unknown>>;
    };
    physical.projects[projectA].allowedTools = ['Read'];
    physical.projects[projectB] = {
      custom: 43,
      mcpServers: { 'b-changed': { command: 'changed' } },
    };
    physical.projects[projectC] = {
      mcpServers: { 'c-secret': { command: 'c-cmd' } },
    };
    physical.mcpServers['global-secret'] = { command: 'global-changed' };
    physical.otherTopLevel = { secret: 'keep-top-updated' };
    writePhysical(physical);

    const restored = restoreBackup(local.pathEntryId, backup.filename, projectA);
    expect(restored.mcpServers.map((s) => s.name)).toEqual(['a-server']);

    const after = readPhysical() as typeof physical;
    expect(Object.keys(after.projects[projectA].mcpServers as object)).toEqual(['a-server']);
    expect(after.projects[projectA].allowedTools).toEqual(['Read']);
    expect(after.projects[projectB]).toEqual(physical.projects[projectB]);
    expect(after.projects[projectC]).toEqual(physical.projects[projectC]);
    expect(after.mcpServers).toEqual({ 'global-secret': { command: 'global-changed' } });
    expect(after.otherTopLevel).toEqual({ secret: 'keep-top-updated' });
  });

  it('validates projected config on structured and restore writes', () => {
    const local = localClaudeConfig();
    const target = canonicalizePath(claudeConfig);

    const invalidPhysical = baseDocument() as {
      projects: Record<string, { mcpServers: Record<string, unknown> }>;
    };
    invalidPhysical.projects[projectA].mcpServers['broken'] = {};
    const invalidText = JSON.stringify(invalidPhysical, null, 2) + '\n';
    writePhysical(invalidPhysical);

    const beforeStructured = readFileSync(claudeConfig, 'utf-8');
    expect(() =>
      applyServerChange(local.pathEntryId, upsert('a-valid'), 'user_form', projectA),
    ).toThrow(SafeWriteError);
    expect(readFileSync(claudeConfig, 'utf-8')).toBe(beforeStructured);

    writePhysical(baseDocument());
    const backupPath = createBackup(local.pathEntryId, invalidText, target);
    const beforeRestore = readFileSync(claudeConfig, 'utf-8');
    expect(() => restoreBackup(local.pathEntryId, basename(backupPath), projectA)).toThrow(
      SafeWriteError,
    );
    expect(readFileSync(claudeConfig, 'utf-8')).toBe(beforeRestore);

    expect(() => safeWrite(local.pathEntryId, invalidText, 'restore', projectA)).toThrow(
      SafeWriteError,
    );
    expect(readFileSync(claudeConfig, 'utf-8')).toBe(beforeRestore);
  });

  it('exports only the active projection in history and restores it into the latest physical file', async () => {
    const local = localClaudeConfig();
    const cwd = encodeURIComponent(projectA);

    applyServerChange(local.pathEntryId, upsert('a-second'), 'user_form', projectA);
    const afterFirst = (await (
      await fetch(`${base()}/api/config/${local.pathEntryId}/history?cwd=${cwd}`)
    ).json()) as { entries: { id: number }[] };
    const entryId = afterFirst.entries[0]?.id;
    expect(entryId).toBeDefined();
    if (entryId === undefined) return;

    applyServerChange(local.pathEntryId, upsert('a-third'), 'user_form', projectA);

    const physical = readPhysical() as {
      mcpServers: Record<string, { command?: string }>;
      extraTop: string;
      projects: Record<string, { mcpServers: Record<string, { command?: string }> }>;
    };
    physical.projects[projectB].mcpServers['b-secret'].command = 'mutated';
    physical.projects[projectB].mcpServers['b-new'] = { command: 'new' };
    physical.mcpServers['global-secret'].command = 'mutated';
    physical.extraTop = 'keep';
    writePhysical(physical);

    const history = (await (
      await fetch(`${base()}/api/config/${local.pathEntryId}/history?cwd=${cwd}`)
    ).json()) as {
      entries: { id: number; contentBeforePreview: string; contentAfterPreview: string }[];
    };
    expect(history.entries.length).toBeGreaterThan(0);
    for (const entry of history.entries) {
      expect(entry.contentBeforePreview).not.toContain('b-secret');
      expect(entry.contentBeforePreview).not.toContain('global-secret');
      expect(entry.contentAfterPreview).not.toContain('b-secret');
      expect(entry.contentAfterPreview).not.toContain('global-secret');
    }

    const detailRes = await fetch(
      `${base()}/api/config/${local.pathEntryId}/history/${entryId}?cwd=${cwd}`,
    );
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as { contentBefore: string; contentAfter: string };
    for (const content of [detail.contentBefore, detail.contentAfter]) {
      expect(content).not.toContain('b-secret');
      expect(content).not.toContain('global-secret');
      expect(Object.keys(JSON.parse(content) as object)).toEqual(['mcpServers']);
    }

    const restoreRes = await fetch(
      `${base()}/api/config/${local.pathEntryId}/history/${entryId}/restore`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd: projectA }),
      },
    );
    expect(restoreRes.status).toBe(200);

    const after = readPhysical() as typeof physical;
    expect(Object.keys(after.projects[projectA].mcpServers).sort()).toEqual([
      'a-second',
      'a-server',
    ]);
    expect(after.projects[projectA].mcpServers['a-third']).toBeUndefined();
    expect(after.projects[projectB].mcpServers['b-secret'].command).toBe('mutated');
    expect(after.projects[projectB].mcpServers['b-new']).toEqual({ command: 'new' });
    expect(after.mcpServers['global-secret'].command).toBe('mutated');
    expect(after.extraTop).toBe('keep');
  });

  it('requires a registered, enabled virtual parent with no fallback', () => {
    const childId = claudeLocalVirtualId(CLAUDE_LOCAL_PROJECT_ENTRY_ID, projectA);
    expect(resolveConfigLocation(childId, projectA).ok).toBe(true);

    upsertEntry({
      id: CLAUDE_LOCAL_PROJECT_ENTRY_ID,
      label: 'Claude Code — local project MCP servers',
      path: '~/.claude.json',
      type: 'mcp-config',
      agent: 'claude-code',
      scope: 'project',
      source: 'builtin',
      enabled: false,
    });
    expect(resolveConfigLocation(childId, projectA).ok).toBe(false);
    const disabledScan = scan({ cwd: projectA, triggeredBy: 'manual' });
    expect(
      disabledScan.agents
        .find((agent) => agent.id === 'claude-code')
        ?.configs.some((config) =>
          config.pathEntryId.startsWith(`${CLAUDE_LOCAL_PROJECT_ENTRY_ID}-`),
        ),
    ).toBe(false);

    deleteEntry(CLAUDE_LOCAL_PROJECT_ENTRY_ID);
    expect(resolveConfigLocation(childId, projectA).ok).toBe(false);
    expect(() => applyServerChange(childId, upsert('a-added'), 'user_form', projectA)).toThrow(
      SafeWriteError,
    );

    upsertEntry({
      id: CLAUDE_LOCAL_PROJECT_ENTRY_ID,
      label: 'Claude Code — local project MCP servers',
      path: '~/.claude.json',
      type: 'mcp-config',
      agent: 'claude-code',
      scope: 'project',
      source: 'builtin',
      enabled: true,
    });
  });
});
