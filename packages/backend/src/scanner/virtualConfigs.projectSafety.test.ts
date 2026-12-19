import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initializeRegistry } from '../registry/pathRegistry.js';
import { scan } from './index.js';
import {
  CLAUDE_LOCAL_PROJECT_ENTRY_ID,
  CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID,
  resolveConfigLocation,
} from './virtualConfigs.js';
import {
  applyServerChange,
  listBackups,
  restoreBackup,
  safeWrite,
  SafeWriteError,
} from '../writer/index.js';
import { canonicalizePath } from '../canonicalPath.js';
import { getHistory } from '../db/writeLog.js';
import { createServer } from '../server.js';

const home = mkdtempSync(join(tmpdir(), 'aidit-virtual-home-'));
const projectA = mkdtempSync(join(tmpdir(), 'aidit-virtual-a-'));
const projectB = mkdtempSync(join(tmpdir(), 'aidit-virtual-b-'));
const claudeConfig = join(home, '.claude.json');

function writeClaudeConfig(value: unknown): void {
  writeFileSync(claudeConfig, JSON.stringify(value, null, 2) + '\n');
}

function readClaudeConfig(): Record<string, unknown> {
  return JSON.parse(readFileSync(claudeConfig, 'utf-8')) as Record<string, unknown>;
}

function continueYaml(serverName: string): string {
  return [
    `name: ${serverName} block`,
    'version: 0.0.1',
    'schema: v1',
    'mcpServers:',
    `  - name: ${serverName}`,
    `    command: npx`,
    '    args: []',
    '',
  ].join('\n');
}

let server: http.Server;
let port: number;

beforeAll(async () => {
  process.env.HOME = home;
  process.env.XDG_CONFIG_HOME = join(home, '.config');

  writeClaudeConfig({
    mcpServers: { 'global-server': { command: 'global' } },
    otherTopLevel: { keep: true },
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
          'b-server': { command: 'node', args: ['b.js'] },
        },
      },
    },
  });

  mkdirSync(join(projectA, '.continue', 'mcpServers'), { recursive: true });
  mkdirSync(join(projectB, '.continue', 'mcpServers'), { recursive: true });
  writeFileSync(join(projectA, '.continue', 'mcpServers', 'alpha.yaml'), continueYaml('alpha'));
  writeFileSync(join(projectA, '.continue', 'mcpServers', 'beta.yaml'), continueYaml('beta'));
  writeFileSync(join(projectB, '.continue', 'mcpServers', 'gamma.yaml'), continueYaml('gamma'));

  initializeRegistry();
  ({ httpServer: server } = createServer());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe('Claude Code local projects[active workspace].mcpServers', () => {
  it('scans only the active workspace projection and never unrelated projects', () => {
    const result = scan({ cwd: projectA, triggeredBy: 'manual' });
    const claude = result.agents.find((agent) => agent.id === 'claude-code');
    expect(claude?.found).toBe(true);

    const local = claude?.configs.find((c) =>
      c.pathEntryId.startsWith(`${CLAUDE_LOCAL_PROJECT_ENTRY_ID}-`),
    );
    expect(local).toBeDefined();
    expect(local?.pathEntryId).not.toBe(CLAUDE_LOCAL_PROJECT_ENTRY_ID);
    expect(local?.absolutePath).toContain(`#projects[${projectA}]`);
    expect(local?.scope).toBe('project');
    expect(local?.mcpServers.map((s) => s.name)).toEqual(['a-server']);
    expect(local?.raw).not.toContain('b-server');
    expect(local?.raw).not.toContain('global-server');

    const allServers = claude?.configs.flatMap((c) => c.mcpServers.map((s) => s.name)) ?? [];
    expect(allServers).toContain('global-server');
    expect(allServers).not.toContain('b-server');
    expect(result.projectConfigs.some((c) => c.raw.includes('b-server'))).toBe(false);
  });

  it('edits only the active project section and preserves unrelated entries', () => {
    const result = scan({ cwd: projectA, triggeredBy: 'manual' });
    const local = result.agents
      .find((agent) => agent.id === 'claude-code')
      ?.configs.find((c) => c.pathEntryId.startsWith(`${CLAUDE_LOCAL_PROJECT_ENTRY_ID}-`));
    expect(local).toBeDefined();
    if (!local) return;

    const applied = applyServerChange(
      local.pathEntryId,
      {
        op: 'upsert',
        server: { name: 'a-added', transport: 'stdio', command: 'echo', enabled: true },
      },
      'user_form',
      projectA,
    );
    expect(applied.mcpServers.map((s) => s.name)).toEqual(['a-server', 'a-added']);

    const physical = readClaudeConfig() as {
      mcpServers: Record<string, unknown>;
      otherTopLevel: unknown;
      projects: Record<string, Record<string, unknown>>;
    };
    expect(Object.keys(physical.mcpServers)).toEqual(['global-server']);
    expect(physical.otherTopLevel).toEqual({ keep: true });
    expect(physical.projects[projectB]).toEqual({
      custom: 42,
      mcpServers: { 'b-server': { command: 'node', args: ['b.js'] } },
    });
    expect(physical.projects[projectA].allowedTools).toEqual(['Bash']);
    expect(Object.keys(physical.projects[projectA].mcpServers as Record<string, unknown>)).toEqual([
      'a-server',
      'a-added',
    ]);

    // Raw editor writes are projection-scoped too.
    const rewritten = safeWrite(
      local.pathEntryId,
      JSON.stringify({ mcpServers: { 'a-raw': { command: 'raw' } } }, null, 2) + '\n',
      'user_json',
      projectA,
    );
    expect(rewritten.mcpServers.map((s) => s.name)).toEqual(['a-raw']);
    const afterRaw = readClaudeConfig() as {
      projects: Record<string, Record<string, unknown>>;
    };
    expect(afterRaw.projects[projectB]).toMatchObject({
      mcpServers: { 'b-server': { command: 'node' } },
    });
    expect(afterRaw.projects[projectA].allowedTools).toEqual(['Bash']);
  });

  it('rejects cross-project, parent-entry and stale-target virtual writes', () => {
    const before = readFileSync(claudeConfig, 'utf-8');
    const result = scan({ cwd: projectA, triggeredBy: 'manual' });
    const local = result.agents
      .find((agent) => agent.id === 'claude-code')
      ?.configs.find((c) => c.pathEntryId.startsWith(`${CLAUDE_LOCAL_PROJECT_ENTRY_ID}-`));
    expect(local).toBeDefined();
    if (!local) return;

    expect(() =>
      applyServerChange(local.pathEntryId, { op: 'delete', name: 'a-raw' }, 'user_form', projectB),
    ).toThrow(SafeWriteError);
    expect(readFileSync(claudeConfig, 'utf-8')).toBe(before);

    expect(() =>
      safeWrite(
        CLAUDE_LOCAL_PROJECT_ENTRY_ID,
        JSON.stringify({ mcpServers: {} }),
        'user_json',
        projectA,
      ),
    ).toThrow(SafeWriteError);
    expect(readFileSync(claudeConfig, 'utf-8')).toBe(before);

    expect(resolveConfigLocation(CLAUDE_LOCAL_PROJECT_ENTRY_ID, projectA).ok).toBe(false);
    expect(
      resolveConfigLocation(`${CLAUDE_LOCAL_PROJECT_ENTRY_ID}-0000000000000000`, projectA).ok,
    ).toBe(false);
  });

  it('scopes backups to the physical ~/.claude.json and rejects cross-workspace restore', () => {
    const result = scan({ cwd: projectA, triggeredBy: 'manual' });
    const local = result.agents
      .find((agent) => agent.id === 'claude-code')
      ?.configs.find((c) => c.pathEntryId.startsWith(`${CLAUDE_LOCAL_PROJECT_ENTRY_ID}-`));
    expect(local).toBeDefined();
    if (!local) return;

    const physicalTarget = canonicalizePath(claudeConfig);
    const backups = listBackups(local.pathEntryId, physicalTarget);
    expect(backups.length).toBeGreaterThan(0);
    expect(getHistory(local.pathEntryId, physicalTarget).length).toBeGreaterThan(0);

    const before = readFileSync(claudeConfig, 'utf-8');
    expect(() => restoreBackup(local.pathEntryId, backups[0].filename, projectB)).toThrow(
      SafeWriteError,
    );
    expect(readFileSync(claudeConfig, 'utf-8')).toBe(before);
  });
});

describe('Continue .continue/mcpServers/*.yaml', () => {
  it('discovers each YAML file with a unique non-glob path entry id', () => {
    const result = scan({ cwd: projectA, triggeredBy: 'manual' });
    const cont = result.agents.find((agent) => agent.id === 'continue');
    const files = (cont?.configs ?? []).filter((c) => c.absolutePath.includes('/mcpServers/'));
    expect(files.map((c) => c.absolutePath.split('/').pop()).sort()).toEqual([
      'alpha.yaml',
      'beta.yaml',
    ]);
    expect(new Set(files.map((c) => c.pathEntryId)).size).toBe(2);
    for (const file of files) {
      expect(file.pathEntryId).not.toBe(CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID);
      expect(file.pathEntryId).not.toContain('*');
      expect(file.pathEntryId).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
    }
    expect(files.flatMap((f) => f.mcpServers.map((s) => s.name)).sort()).toEqual(['alpha', 'beta']);
  });

  it('edits one matched YAML file and never touches sibling files or the glob literal', () => {
    const result = scan({ cwd: projectA, triggeredBy: 'manual' });
    const cont = result.agents.find((agent) => agent.id === 'continue');
    const alpha = cont?.configs.find((c) => c.absolutePath.endsWith('/alpha.yaml'));
    const betaPath = join(projectA, '.continue', 'mcpServers', 'beta.yaml');
    const alphaPath = join(projectA, '.continue', 'mcpServers', 'alpha.yaml');
    expect(alpha).toBeDefined();
    if (!alpha) return;
    const betaBefore = readFileSync(betaPath, 'utf-8');

    const updated = applyServerChange(
      alpha.pathEntryId,
      {
        op: 'upsert',
        server: { name: 'alpha-added', transport: 'stdio', command: 'echo', enabled: true },
      },
      'user_form',
      projectA,
    );
    expect(updated.mcpServers.map((s) => s.name)).toEqual(['alpha', 'alpha-added']);
    expect(readFileSync(alphaPath, 'utf-8')).toContain('alpha-added');
    expect(readFileSync(betaPath, 'utf-8')).toBe(betaBefore);
    expect(existsSync(join(projectA, '.continue', 'mcpServers', '*.yaml'))).toBe(false);

    expect(() =>
      safeWrite(CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID, continueYaml('bad'), 'user_json', projectA),
    ).toThrow(SafeWriteError);
    expect(existsSync(join(projectA, '.continue', 'mcpServers', '*.yaml'))).toBe(false);
  });

  it('rejects a virtual file id from another workspace and scopes backups physically', () => {
    const result = scan({ cwd: projectA, triggeredBy: 'manual' });
    const cont = result.agents.find((agent) => agent.id === 'continue');
    const beta = cont?.configs.find((c) => c.absolutePath.endsWith('/beta.yaml'));
    const alpha = cont?.configs.find((c) => c.absolutePath.endsWith('/alpha.yaml'));
    expect(beta).toBeDefined();
    expect(alpha).toBeDefined();
    if (!beta || !alpha) return;
    const betaPath = join(projectA, '.continue', 'mcpServers', 'beta.yaml');
    const alphaPath = join(projectA, '.continue', 'mcpServers', 'alpha.yaml');
    const beforeAlpha = readFileSync(alphaPath, 'utf-8');
    const beforeBeta = readFileSync(betaPath, 'utf-8');

    expect(() => safeWrite(beta.pathEntryId, continueYaml('cross'), 'user_json', projectB)).toThrow(
      SafeWriteError,
    );
    expect(readFileSync(alphaPath, 'utf-8')).toBe(beforeAlpha);
    expect(readFileSync(betaPath, 'utf-8')).toBe(beforeBeta);

    safeWrite(beta.pathEntryId, continueYaml('beta-edited'), 'user_json', projectA);
    const target = canonicalizePath(betaPath);
    expect(listBackups(beta.pathEntryId, target)).toHaveLength(1);
    expect(getHistory(beta.pathEntryId, target)).toHaveLength(1);
    expect(getHistory(alpha.pathEntryId, canonicalizePath(alphaPath)).length).toBeGreaterThan(0);
  });
});

describe('virtual config routes', () => {
  it('reads and patches virtual Claude and Continue configs via unique ids', async () => {
    const scanRes = await fetch(
      `http://127.0.0.1:${port}/api/scan?cwd=${encodeURIComponent(projectA)}`,
    );
    expect(scanRes.status).toBe(200);
    const scanBody = (await scanRes.json()) as {
      agents: { id: string; configs: { pathEntryId: string; absolutePath: string }[] }[];
    };
    const claudeLocal = scanBody.agents
      .find((a) => a.id === 'claude-code')
      ?.configs.find((c) => c.pathEntryId.startsWith(`${CLAUDE_LOCAL_PROJECT_ENTRY_ID}-`));
    const continueAlpha = scanBody.agents
      .find((a) => a.id === 'continue')
      ?.configs.find((c) => c.absolutePath.endsWith('/alpha.yaml'));
    expect(claudeLocal).toBeDefined();
    expect(continueAlpha).toBeDefined();
    if (!claudeLocal || !continueAlpha) return;

    const claudeGet = await fetch(
      `http://127.0.0.1:${port}/api/config/${claudeLocal.pathEntryId}?cwd=${encodeURIComponent(projectA)}`,
    );
    expect(claudeGet.status).toBe(200);
    const claudeBody = (await claudeGet.json()) as { raw: string; mcpServers: { name: string }[] };
    expect(claudeBody.mcpServers.map((s) => s.name)).toEqual(['a-raw']);
    expect(claudeBody.raw).not.toContain('b-server');

    const continueGet = await fetch(
      `http://127.0.0.1:${port}/api/config/${continueAlpha.pathEntryId}?cwd=${encodeURIComponent(projectA)}`,
    );
    expect(continueGet.status).toBe(200);

    const parentGet = await fetch(
      `http://127.0.0.1:${port}/api/config/${CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID}?cwd=${encodeURIComponent(projectA)}`,
    );
    expect(parentGet.status).toBe(400);
    const parentPatch = await fetch(
      `http://127.0.0.1:${port}/api/config/${CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID}?cwd=${encodeURIComponent(projectA)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: continueYaml('bad') }),
      },
    );
    expect(parentPatch.status).toBe(400);
    expect(existsSync(join(projectA, '.continue', 'mcpServers', '*.yaml'))).toBe(false);
  });
});
