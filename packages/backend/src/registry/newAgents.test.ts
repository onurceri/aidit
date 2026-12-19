import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENTS, getAgentInfo } from './agents.js';
import { BUILTIN_PATHS } from './builtins.js';
import { initializeRegistry } from './pathRegistry.js';
import { scan } from '../scanner/index.js';
import { applyServerChange } from '../writer/safeWriter.js';

const NEW_AGENT_IDS = ['pi', 'hermes', 'qoder', 'codebuddy', 'openclaw'] as const;

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function writeSkill(dir: string, name: string): void {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
}

describe('new agent catalog entries', () => {
  it('registers docs, dialects and toggles', () => {
    expect(getAgentInfo('pi')).toMatchObject({
      label: 'Pi',
      homepage: 'https://docs.pi.dev/latest/mcp',
      dialect: 'pi',
      dialectOptions: { toggle: true },
    });
    expect(getAgentInfo('hermes')).toMatchObject({
      label: 'Hermes Agent',
      homepage: 'https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp/',
      dialect: 'hermes',
      dialectOptions: { toggle: true },
    });
    expect(getAgentInfo('qoder')).toMatchObject({
      label: 'Qoder CLI',
      homepage: 'https://docs.qoder.com/cli/mcp-reference',
      dialect: 'mcp-servers',
      dialectOptions: { toggle: true },
    });
    expect(getAgentInfo('codebuddy')).toMatchObject({
      label: 'Tencent CodeBuddy',
      homepage: 'https://www.codebuddy.ai/docs/cli/mcp',
      dialect: 'mcp-servers',
    });
    expect(getAgentInfo('codebuddy')?.dialectOptions).toBeUndefined();
    expect(getAgentInfo('openclaw')).toMatchObject({
      label: 'OpenClaw',
      homepage: 'https://docs.openclaw.ai/concepts/agent',
    });
  });

  it('declares only the documented paths', () => {
    const pathsFor = (agent: string) =>
      BUILTIN_PATHS.filter((entry) => entry.agent === agent).map((entry) => [
        entry.path,
        entry.type,
        entry.scope,
      ]);

    expect(pathsFor('pi')).toEqual([
      ['~/.pi/agent/mcp.json', 'mcp-config', 'global'],
      ['.pi/mcp.json', 'mcp-config', 'project'],
      ['~/.pi/agent/skills', 'skills-dir', 'global'],
      ['.pi/skills', 'skills-dir', 'project'],
    ]);
    expect(pathsFor('hermes')).toEqual([
      ['~/.hermes/config.yaml', 'mcp-config', 'global'],
      ['~/.hermes/skills', 'skills-dir', 'global'],
      ['.hermes/skills', 'skills-dir', 'project'],
    ]);
    expect(pathsFor('qoder')).toEqual([
      ['~/.qoder/settings.json', 'mcp-config', 'global'],
      ['.qoder/settings.json', 'mcp-config', 'project'],
      ['.qoder/settings.local.json', 'mcp-config', 'project'],
      ['~/.qoder/skills', 'skills-dir', 'global'],
      ['.qoder/skills', 'skills-dir', 'project'],
    ]);
    expect(pathsFor('codebuddy')).toEqual([
      ['~/.codebuddy/.mcp.json', 'mcp-config', 'global'],
      ['~/.codebuddy/skills', 'skills-dir', 'global'],
      ['.codebuddy/skills', 'skills-dir', 'project'],
    ]);
    expect(pathsFor('openclaw')).toEqual([
      ['~/.openclaw/skills', 'skills-dir', 'global'],
      ['~/.openclaw/workspace/skills', 'skills-dir', 'global'],
    ]);
    expect(BUILTIN_PATHS.some((e) => e.agent === 'codebuddy' && e.path === '.mcp.json')).toBe(
      false,
    );
  });
});

describe('new agents scan and write in an isolated home and workspace', () => {
  const root = mkdtempSync(join(tmpdir(), 'aidit-new-agents-'));
  const home = join(root, 'home');
  const project = join(root, 'project');
  const previousHome = process.env.HOME;
  const previousXdg = process.env.XDG_CONFIG_HOME;

  beforeAll(() => {
    process.env.HOME = home;
    process.env.XDG_CONFIG_HOME = join(home, '.config');

    writeJson(join(home, '.pi', 'agent', 'mcp.json'), {
      mcpServers: { 'pi-docs': { command: 'npx', args: ['-y', 'pi-mcp'] } },
    });
    writeJson(join(project, '.pi', 'mcp.json'), {
      mcpServers: { 'pi-project': { command: 'npx', args: ['-y', 'pi-project-mcp'] } },
    });
    writeSkill(join(home, '.pi', 'agent', 'skills'), 'pi-skill');
    writeSkill(join(project, '.pi', 'skills'), 'pi-project-skill');

    mkdirSync(join(home, '.hermes'), { recursive: true });
    writeFileSync(
      join(home, '.hermes', 'config.yaml'),
      [
        'mcp_servers:',
        '  hermes-docs:',
        '    command: npx',
        '    args:',
        '      - "-y"',
        '      - hermes-mcp',
        '',
      ].join('\n'),
    );
    writeSkill(join(home, '.hermes', 'skills'), 'hermes-skill');
    writeSkill(join(project, '.hermes', 'skills'), 'hermes-project-skill');

    writeJson(join(home, '.qoder', 'settings.json'), {
      mcpServers: { 'qoder-global': { command: 'npx', args: ['-y', 'qoder-mcp'] } },
    });
    writeJson(join(project, '.qoder', 'settings.json'), {
      mcpServers: { 'qoder-project': { command: 'npx', args: ['-y', 'qoder-project-mcp'] } },
    });
    writeJson(join(project, '.qoder', 'settings.local.json'), {
      mcpServers: { 'qoder-local': { command: 'npx', args: ['-y', 'qoder-local-mcp'] } },
    });
    writeSkill(join(home, '.qoder', 'skills'), 'qoder-skill');
    writeSkill(join(project, '.qoder', 'skills'), 'qoder-project-skill');

    writeJson(join(home, '.codebuddy', '.mcp.json'), {
      mcpServers: { 'codebuddy-global': { command: 'npx', args: ['-y', 'codebuddy-mcp'] } },
    });
    writeSkill(join(home, '.codebuddy', 'skills'), 'codebuddy-global-skill');
    writeSkill(join(project, '.codebuddy', 'skills'), 'codebuddy-skill');

    writeSkill(join(home, '.openclaw', 'skills'), 'openclaw-skill');
    writeSkill(join(home, '.openclaw', 'workspace', 'skills'), 'openclaw-workspace-skill');

    initializeRegistry();
  });

  afterAll(() => {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    if (previousXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previousXdg;
    rmSync(root, { recursive: true, force: true });
  });

  it('scans all five agents in the isolated environment', () => {
    for (const id of NEW_AGENT_IDS) expect(AGENTS.some((agent) => agent.id === id)).toBe(true);

    const result = scan({ cwd: project });
    expect(result.errors).toEqual([]);
    const byId = new Map(result.agents.map((agent) => [agent.id, agent]));

    const pi = byId.get('pi');
    expect(pi).toMatchObject({ found: true, label: 'Pi' });
    expect(pi?.configs.map((config) => config.pathEntryId).sort()).toEqual([
      'pi-global-mcp',
      'pi-project-mcp',
    ]);
    expect(pi?.configs.every((config) => config.dialect === 'pi')).toBe(true);
    expect(pi?.configs.every((config) => config.canToggleServers)).toBe(true);
    expect(pi?.configs.flatMap((config) => config.mcpServers.map((s) => s.name)).sort()).toEqual([
      'pi-docs',
      'pi-project',
    ]);
    expect(pi?.skillsDirs.flatMap((dir) => dir.skills.map((s) => s.name)).sort()).toEqual([
      'pi-project-skill',
      'pi-skill',
    ]);
    expect(pi?.configs.every((config) => !config.absolutePath.includes('~'))).toBe(true);

    const hermes = byId.get('hermes');
    expect(hermes).toMatchObject({ found: true, label: 'Hermes Agent' });
    expect(hermes?.configs).toHaveLength(1);
    expect(hermes?.configs[0]).toMatchObject({
      pathEntryId: 'hermes-global-config',
      format: 'yaml',
      dialect: 'hermes',
      canToggleServers: true,
    });
    expect(hermes?.configs[0].mcpServers[0]).toMatchObject({
      name: 'hermes-docs',
      command: 'npx',
      args: ['-y', 'hermes-mcp'],
    });
    expect(hermes?.skillsDirs.flatMap((dir) => dir.skills.map((s) => s.name)).sort()).toEqual([
      'hermes-project-skill',
      'hermes-skill',
    ]);

    const qoder = byId.get('qoder');
    expect(qoder).toMatchObject({ found: true, label: 'Qoder CLI' });
    expect(qoder?.configs.map((config) => config.pathEntryId).sort()).toEqual([
      'qoder-global-settings',
      'qoder-project-local-settings',
      'qoder-project-settings',
    ]);
    expect(qoder?.configs.every((config) => config.dialect === 'mcp-servers')).toBe(true);
    expect(qoder?.configs.every((config) => config.canToggleServers)).toBe(true);
    expect(qoder?.skillsDirs.flatMap((dir) => dir.skills.map((s) => s.name)).sort()).toEqual([
      'qoder-project-skill',
      'qoder-skill',
    ]);

    const codebuddy = byId.get('codebuddy');
    expect(codebuddy).toMatchObject({ found: true, label: 'Tencent CodeBuddy' });
    expect(codebuddy?.configs).toHaveLength(1);
    expect(codebuddy?.configs[0]).toMatchObject({
      pathEntryId: 'codebuddy-global-mcp',
      format: 'jsonc',
      dialect: 'mcp-servers',
      canToggleServers: false,
    });
    expect(codebuddy?.configs[0].mcpServers[0]).toMatchObject({
      name: 'codebuddy-global',
      control: { canToggle: false },
    });
    expect(codebuddy?.skillsDirs.flatMap((dir) => dir.skills.map((s) => s.name)).sort()).toEqual([
      'codebuddy-global-skill',
      'codebuddy-skill',
    ]);

    const openclaw = byId.get('openclaw');
    expect(openclaw).toMatchObject({ found: true, label: 'OpenClaw' });
    expect(openclaw?.configs).toEqual([]);
    expect(openclaw?.skillsDirs.map((dir) => dir.scope)).toEqual(['global', 'global']);
    expect(openclaw?.skillsDirs.flatMap((dir) => dir.skills.map((s) => s.name)).sort()).toEqual([
      'openclaw-skill',
      'openclaw-workspace-skill',
    ]);
  });

  it('writes structured edits in each MCP-bearing agent format', () => {
    const pi = applyServerChange(
      'pi-global-mcp',
      { op: 'toggle', name: 'pi-docs', enabled: false },
      'user_form',
      project,
    );
    expect(pi.mcpServers[0].enabled).toBe(false);
    const piParsed = JSON.parse(readFileSync(join(home, '.pi', 'agent', 'mcp.json'), 'utf-8')) as {
      mcpServers: Record<string, Record<string, unknown>>;
    };
    expect(piParsed.mcpServers['pi-docs']).toMatchObject({
      command: 'npx',
      args: ['-y', 'pi-mcp'],
    });
    expect(piParsed.mcpServers['pi-docs'].enabled).toBe(false);
    expect(piParsed.mcpServers['pi-docs']).not.toHaveProperty('disabled');

    const hermes = applyServerChange(
      'hermes-global-config',
      {
        op: 'upsert',
        server: {
          name: 'hermes-extra',
          transport: 'stdio',
          command: 'npx',
          args: ['-y', 'hermes-extra-mcp'],
          enabled: true,
        },
      },
      'user_form',
      project,
    );
    expect(hermes.mcpServers.map((s) => s.name).sort()).toEqual(['hermes-docs', 'hermes-extra']);
    const hermesText = readFileSync(join(home, '.hermes', 'config.yaml'), 'utf-8');
    expect(hermesText).toContain('mcp_servers:');
    expect(hermesText).toContain('hermes-extra');

    const qoderLocal = applyServerChange(
      'qoder-project-local-settings',
      {
        op: 'upsert',
        server: {
          name: 'qoder-extra',
          transport: 'stdio',
          command: 'npx',
          args: ['-y', 'qoder-extra-mcp'],
          enabled: true,
        },
      },
      'user_form',
      project,
    );
    expect(qoderLocal.mcpServers.map((s) => s.name).sort()).toEqual(['qoder-extra', 'qoder-local']);
    const qoderGlobal = applyServerChange(
      'qoder-global-settings',
      { op: 'toggle', name: 'qoder-global', enabled: false },
      'user_form',
      project,
    );
    expect(qoderGlobal.mcpServers[0].enabled).toBe(false);
    expect(
      JSON.parse(readFileSync(join(project, '.qoder', 'settings.local.json'), 'utf-8')),
    ).toMatchObject({
      mcpServers: {
        'qoder-extra': { command: 'npx', args: ['-y', 'qoder-extra-mcp'] },
      },
    });

    const codebuddy = applyServerChange(
      'codebuddy-global-mcp',
      {
        op: 'upsert',
        server: {
          name: 'codebuddy-extra',
          transport: 'stdio',
          command: 'npx',
          args: ['-y', 'codebuddy-extra-mcp'],
          enabled: true,
        },
      },
      'user_form',
      project,
    );
    expect(codebuddy.mcpServers.map((s) => s.name).sort()).toEqual([
      'codebuddy-extra',
      'codebuddy-global',
    ]);
    expect(() =>
      applyServerChange(
        'codebuddy-global-mcp',
        { op: 'toggle', name: 'codebuddy-global', enabled: false },
        'user_form',
        project,
      ),
    ).toThrow(/no enable\/disable flag/i);
    expect(JSON.parse(readFileSync(join(home, '.codebuddy', '.mcp.json'), 'utf-8'))).toMatchObject({
      mcpServers: {
        'codebuddy-global': { command: 'npx', args: ['-y', 'codebuddy-mcp'] },
        'codebuddy-extra': { command: 'npx', args: ['-y', 'codebuddy-extra-mcp'] },
      },
    });
  });
});
