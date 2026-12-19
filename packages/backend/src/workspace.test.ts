import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type http from 'node:http';
import { createServer } from './server.js';
import { initializeRegistry, getEnabledPaths } from './registry/pathRegistry.js';
import { scan } from './scanner/index.js';
import { resolvePath } from './scanner/pathResolver.js';
import { getLatestRun } from './db/scanRuns.js';
import { setSetting } from './db/settings.js';
import { applyServerChange } from './writer/safeWriter.js';
import {
  ACTIVE_PROJECT_DIR_KEY,
  PROJECT_SCAN_DIRS_KEY,
  getActiveProjectDir,
  getWorkspaceDir,
} from './workspace.js';
import { closeWatcher } from './watcher/fileWatcher.js';
import { BACKUP_BASE } from './dataDir.js';

const home = mkdtempSync(join(tmpdir(), 'aidit-ws-home-'));
const projectA = mkdtempSync(join(tmpdir(), 'aidit-ws-a-'));
const projectB = mkdtempSync(join(tmpdir(), 'aidit-ws-b-'));
const countProject = mkdtempSync(join(tmpdir(), 'aidit-ws-count-'));
const outsideFile = join(mkdtempSync(join(tmpdir(), 'aidit-ws-file-')), 'not-a-dir.txt');

let server: http.Server;
let port: number;

function writeCursorMcp(dir: string, servers: Record<string, { command: string }>): void {
  mkdirSync(join(dir, '.cursor'), { recursive: true });
  writeFileSync(join(dir, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: servers }, null, 2));
}

function writeCodexConfig(dir: string, serverName: string): void {
  mkdirSync(join(dir, '.codex'), { recursive: true });
  writeFileSync(
    join(dir, '.codex', 'config.toml'),
    `[mcp_servers.${serverName}]\ncommand = "node"\n`,
  );
}

async function putSetting(
  key: string,
  value: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`http://127.0.0.1:${port}/api/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, value }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function getSettings(): Promise<Record<string, unknown>> {
  const res = await fetch(`http://127.0.0.1:${port}/api/settings`);
  expect(res.status).toBe(200);
  return (await res.json()) as Record<string, unknown>;
}

beforeAll(async () => {
  process.env.HOME = home;
  process.env.XDG_CONFIG_HOME = join(home, '.config');

  writeFileSync(outsideFile, 'x');
  writeCodexConfig(home, 'global-docs');
  writeCodexConfig(countProject, 'project-codex');
  writeCursorMcp(countProject, {
    one: { command: 'one' },
    two: { command: 'two' },
  });

  writeCursorMcp(projectA, { fromA: { command: 'a' } });
  writeCursorMcp(projectB, { fromB: { command: 'b' } });
  mkdirSync(join(projectB, '.cursor', 'skills', 'b-skill'), { recursive: true });
  writeFileSync(
    join(projectB, '.cursor', 'skills', 'b-skill', 'SKILL.md'),
    '---\nname: b-skill\ndescription: Project B skill\n---\n# b-skill\n',
  );

  initializeRegistry();
  setSetting(ACTIVE_PROJECT_DIR_KEY, null);
  setSetting(PROJECT_SCAN_DIRS_KEY, []);

  ({ httpServer: server } = createServer());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await closeWatcher();
  server.closeAllConnections();
  server.close();
});

describe('scan totals', () => {
  it('does not double count project configs owned by an agent', () => {
    setSetting(ACTIVE_PROJECT_DIR_KEY, countProject);
    scan({ triggeredBy: 'manual' });

    // codex global (1) + codex project (1) + cursor project (2)
    expect(getLatestRun()?.mcp_total).toBe(4);
  });
});

describe('settings validation and persistence', () => {
  it('returns defaults and the actual backup directory', async () => {
    const settings = await getSettings();
    expect(settings.backup_dir).toBe(BACKUP_BASE);
    expect(settings.ui_port).toBeUndefined();
    expect(settings.api_port).toBe(3001);
    expect(settings.backup_retention).toBe(10);
  });

  it('rejects invalid values and non-editable keys', async () => {
    for (const value of [0, 65536, 1.5, '3001']) {
      expect((await putSetting('api_port', value)).status).toBe(400);
    }
    for (const value of [0, -1, 1.5, 1001, '5']) {
      expect((await putSetting('backup_retention', value)).status).toBe(400);
    }
    expect((await putSetting('ui_port', 3000)).status).toBe(400);
    expect((await putSetting('backup_dir', '/tmp/elsewhere')).status).toBe(400);
    expect((await putSetting('project_scan_dirs', 'not-an-array')).status).toBe(400);
    expect((await putSetting('project_scan_dirs', ['/does/not/exist'])).status).toBe(400);
    expect((await putSetting('active_project_dir', '/does/not/exist')).status).toBe(400);
    expect((await putSetting('active_project_dir', outsideFile)).status).toBe(400);
  });

  it('validates and persists api_port and backup_retention', async () => {
    expect((await putSetting('api_port', 4123)).status).toBe(200);
    expect((await putSetting('backup_retention', 7)).status).toBe(200);
    const settings = await getSettings();
    expect(settings.api_port).toBe(4123);
    expect(settings.backup_retention).toBe(7);
  });

  it('normalizes and deduplicates project_scan_dirs', async () => {
    const res = await putSetting(PROJECT_SCAN_DIRS_KEY, [projectA, projectB, projectA]);
    expect(res.status).toBe(200);
    expect(res.body.project_scan_dirs).toEqual([projectA, projectB]);
    const settings = await getSettings();
    expect(settings.project_scan_dirs).toEqual([projectA, projectB]);
  });
});

describe('persistent active workspace', () => {
  it('defaults to process.cwd when no active workspace is selected', async () => {
    expect((await putSetting(ACTIVE_PROJECT_DIR_KEY, null)).status).toBe(200);
    expect(getActiveProjectDir()).toBeNull();
    expect(getWorkspaceDir()).toBe(process.cwd());
    expect(resolvePath('.cursor/mcp.json')).toBe(join(process.cwd(), '.cursor/mcp.json'));
  });

  it('drives scanner, resolver, skills, watcher paths and writer from the active workspace', async () => {
    expect((await putSetting(ACTIVE_PROJECT_DIR_KEY, projectB)).status).toBe(200);

    expect(getWorkspaceDir()).toBe(projectB);
    expect(resolvePath('.cursor/mcp.json')).toBe(join(projectB, '.cursor', 'mcp.json'));
    expect(getEnabledPaths().find((entry) => entry.id === 'cursor-project-mcp')?.resolvedPath).toBe(
      join(projectB, '.cursor', 'mcp.json'),
    );

    const result = scan({ triggeredBy: 'manual' });
    expect(result.workingDirectory).toBe(projectB);
    const cursor = result.agents.find((agent) => agent.id === 'cursor');
    expect(cursor?.configs[0].absolutePath).toBe(join(projectB, '.cursor', 'mcp.json'));
    expect(cursor?.configs[0].mcpServers.map((s) => s.name)).toEqual(['fromB']);

    const skillsRes = await fetch(`http://127.0.0.1:${port}/api/skills`);
    expect(skillsRes.status).toBe(200);
    const skills = (await skillsRes.json()) as {
      project: { absolutePath: string; skills: { name: string }[] }[];
    };
    expect(
      skills.project.some((group) => group.absolutePath === join(projectB, '.cursor', 'skills')),
    ).toBe(true);

    applyServerChange(
      'cursor-project-mcp',
      {
        op: 'upsert',
        server: { name: 'added', transport: 'stdio', command: 'echo', enabled: true },
      },
      'user_form',
    );
    expect(readFileSync(join(projectB, '.cursor', 'mcp.json'), 'utf-8')).toContain('"added"');
    expect(readFileSync(join(projectA, '.cursor', 'mcp.json'), 'utf-8')).not.toContain('"added"');

    expect((await putSetting(ACTIVE_PROJECT_DIR_KEY, projectA)).status).toBe(200);
    expect(getWorkspaceDir()).toBe(projectA);
    expect(resolvePath('.cursor/mcp.json')).toBe(join(projectA, '.cursor', 'mcp.json'));
  });

  it('clears active when its directory is removed from project_scan_dirs', async () => {
    expect((await putSetting(ACTIVE_PROJECT_DIR_KEY, projectA)).status).toBe(200);
    expect((await putSetting(PROJECT_SCAN_DIRS_KEY, [projectB])).status).toBe(200);
    expect(getActiveProjectDir()).toBeNull();
    expect(getWorkspaceDir()).toBe(process.cwd());
    const settings = await getSettings();
    expect(settings.active_project_dir).toBeNull();
  });

  it('auto-adds a selected workspace to project_scan_dirs', async () => {
    setSetting(PROJECT_SCAN_DIRS_KEY, [projectA]);
    const res = await putSetting(ACTIVE_PROJECT_DIR_KEY, projectB);
    expect(res.status).toBe(200);
    expect(res.body.active_project_dir).toBe(projectB);
    expect((await getSettings()).project_scan_dirs).toEqual([projectA, projectB]);
  });

  it('falls back to process.cwd when a persisted active directory disappears', () => {
    const gone = mkdtempSync(join(tmpdir(), 'aidit-ws-gone-'));
    setSetting(ACTIVE_PROJECT_DIR_KEY, gone);
    // Setting was persisted directly; remove it from disk afterwards.
    rmSync(gone, { recursive: true, force: true });
    expect(getActiveProjectDir()).toBeNull();
    expect(getWorkspaceDir()).toBe(process.cwd());
  });
});
