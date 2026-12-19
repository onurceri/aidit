import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from '../server.js';
import { upsertEntry } from '../db/pathRegistry.js';
import { setSetting } from '../db/settings.js';
import { safeWrite } from '../writer/safeWriter.js';
import {
  CLAUDE_LOCAL_PROJECT_ENTRY_ID,
  CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID,
  claudeLocalVirtualId,
  continueFileVirtualId,
} from '../scanner/virtualConfigs.js';

function listen(server: http.Server): Promise<number> {
  return new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)).then(
    () => (server.address() as AddressInfo).port,
  );
}

function tempDir(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), 'aidit-virtual-backups-')));
}

function claudeServer(command: string): Record<string, unknown> {
  return { command, args: ['server'] };
}

describe('virtual config backup routes', () => {
  let server: http.Server;
  let port: number;

  beforeAll(async () => {
    const distDir = tempDir();
    writeFileSync(join(distDir, 'index.html'), '<!doctype html><title>aidit</title>');
    ({ httpServer: server } = createServer({ frontendDistPath: distDir }));
    port = await listen(server);
  });

  afterEach(() => {
    setSetting('active_project_dir', null);
  });

  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  const base = () => `http://127.0.0.1:${port}`;

  it('lists and restores Claude local project backups while preserving unrelated data', async () => {
    const root = tempDir();
    const workspace = join(root, 'workspace');
    const otherProject = join(root, 'other-project');
    mkdirSync(workspace);
    const claudeFile = join(root, 'claude.json');
    const initial = {
      theme: 'dark',
      extra: { keep: 1 },
      projects: {
        [workspace]: {
          mcpServers: { alpha: claudeServer('echo-v1') },
          trusted: true,
        },
        [otherProject]: {
          mcpServers: { other: claudeServer('other-v1') },
        },
      },
    };
    writeFileSync(claudeFile, JSON.stringify(initial, null, 2) + '\n');

    upsertEntry({
      id: CLAUDE_LOCAL_PROJECT_ENTRY_ID,
      label: 'Claude Code — local project MCP servers',
      path: claudeFile,
      type: 'mcp-config',
      agent: 'claude-code',
      scope: 'project',
      source: 'user',
      enabled: true,
    });
    setSetting('active_project_dir', workspace);

    const virtualId = claudeLocalVirtualId(CLAUDE_LOCAL_PROJECT_ENTRY_ID, workspace);
    safeWrite(
      virtualId,
      JSON.stringify({ mcpServers: { alpha: claudeServer('echo-v2') } }, null, 2) + '\n',
      'user_json',
      workspace,
    );

    const listOne = await fetch(`${base()}/api/backups/${virtualId}`);
    expect(listOne.status).toBe(200);
    const listed = (await listOne.json()) as {
      pathEntryId: string;
      backups: { filename: string }[];
    };
    expect(listed.pathEntryId).toBe(virtualId);
    expect(listed.backups).toHaveLength(1);
    const filename = listed.backups[0].filename;

    const all = await fetch(`${base()}/api/backups`);
    expect(all.status).toBe(200);
    const allBody = (await all.json()) as {
      backups: { pathEntryId: string; backups: { filename: string }[] }[];
    };
    const virtualSummary = allBody.backups.find((item) => item.pathEntryId === virtualId);
    expect(virtualSummary?.backups.map((b) => b.filename)).toContain(filename);

    // Change unrelated physical data after the backup was taken.
    const mutated = JSON.parse(readFileSync(claudeFile, 'utf-8')) as {
      theme: string;
      extra: { keep: number; added: number };
      projects: Record<string, Record<string, unknown>>;
    };
    mutated.theme = 'light';
    mutated.extra.added = 2;
    mutated.projects[workspace]!.mcpServers = { alpha: claudeServer('echo-v3') };
    mutated.projects[workspace]!.trusted = false;
    mutated.projects[otherProject]!.mcpServers = { other: claudeServer('other-v2') };
    mutated.projects[otherProject]!.newField = 'keep-me';
    writeFileSync(claudeFile, JSON.stringify(mutated, null, 2) + '\n');

    const restore = await fetch(`${base()}/api/backups/${virtualId}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename }),
    });
    expect(restore.status).toBe(200);

    const restored = JSON.parse(readFileSync(claudeFile, 'utf-8')) as {
      theme: string;
      extra: { keep: number; added: number };
      projects: Record<string, { mcpServers?: Record<string, unknown>; trusted?: boolean }>;
    };
    expect(restored.theme).toBe('light');
    expect(restored.extra).toEqual({ keep: 1, added: 2 });
    expect(restored.projects[workspace]!.mcpServers).toEqual({
      alpha: claudeServer('echo-v1'),
    });
    expect(restored.projects[workspace]!.trusted).toBe(false);
    expect(restored.projects[otherProject]!.mcpServers).toEqual({
      other: claudeServer('other-v2'),
    });

    // A virtual id bound to one workspace must not resolve in another.
    const workspaceB = join(root, 'workspace-b');
    mkdirSync(workspaceB);
    const crossList = await fetch(
      `${base()}/api/backups/${virtualId}?cwd=${encodeURIComponent(workspaceB)}`,
    );
    expect(crossList.status).toBe(404);
    const beforeCrossRestore = readFileSync(claudeFile, 'utf-8');
    const crossRestore = await fetch(`${base()}/api/backups/${virtualId}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename, cwd: workspaceB }),
    });
    expect(crossRestore.status).toBe(404);
    expect(readFileSync(claudeFile, 'utf-8')).toBe(beforeCrossRestore);
  });

  it('lists and restores Continue project YAML backups per workspace', async () => {
    const root = tempDir();
    const workspace = join(root, 'workspace');
    const continueDir = join(workspace, '.continue', 'mcpServers');
    mkdirSync(continueDir, { recursive: true });
    const file = join(continueDir, 'alpha.yaml');
    const initial = [
      'mcpServers:',
      '  - name: alpha',
      '    command: echo',
      '    args:',
      '      - v1',
      '',
    ].join('\n');
    const updated = [
      'mcpServers:',
      '  - name: alpha',
      '    command: echo',
      '    args:',
      '      - v2',
      '',
    ].join('\n');
    writeFileSync(file, initial);

    upsertEntry({
      id: CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID,
      label: 'Continue — project MCP server files',
      path: '.continue/mcpServers/*.yaml',
      type: 'mcp-config',
      agent: 'continue',
      scope: 'project',
      source: 'user',
      enabled: true,
    });
    setSetting('active_project_dir', workspace);

    const virtualId = continueFileVirtualId(CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID, file);
    safeWrite(virtualId, updated, 'user_json', workspace);
    expect(readFileSync(file, 'utf-8')).toBe(updated);

    const listOne = await fetch(`${base()}/api/backups/${virtualId}`);
    expect(listOne.status).toBe(200);
    const listed = (await listOne.json()) as { backups: { filename: string }[] };
    expect(listed.backups).toHaveLength(1);
    const filename = listed.backups[0].filename;

    const all = await fetch(`${base()}/api/backups`);
    expect(all.status).toBe(200);
    const allBody = (await all.json()) as {
      backups: { pathEntryId: string; backups: { filename: string }[] }[];
    };
    const summary = allBody.backups.find((item) => item.pathEntryId === virtualId);
    expect(summary).toBeDefined();
    expect(summary?.backups.map((b) => b.filename)).toContain(filename);

    const restore = await fetch(`${base()}/api/backups/${virtualId}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename }),
    });
    expect(restore.status).toBe(200);
    expect(readFileSync(file, 'utf-8')).toBe(initial);

    const workspaceB = join(root, 'workspace-b');
    mkdirSync(workspaceB);
    const crossList = await fetch(
      `${base()}/api/backups/${virtualId}?cwd=${encodeURIComponent(workspaceB)}`,
    );
    expect(crossList.status).toBe(404);
    const crossRestore = await fetch(`${base()}/api/backups/${virtualId}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename, cwd: workspaceB }),
    });
    expect(crossRestore.status).toBe(404);
    expect(readFileSync(file, 'utf-8')).toBe(initial);
  });

  it('rejects direct backup access to virtual container entries', async () => {
    upsertEntry({
      id: CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID,
      label: 'Continue — project MCP server files',
      path: '.continue/mcpServers/*.yaml',
      type: 'mcp-config',
      agent: 'continue',
      scope: 'project',
      source: 'user',
      enabled: true,
    });
    const res = await fetch(`${base()}/api/backups/${CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID}`);
    expect(res.status).toBe(400);
  });
});
