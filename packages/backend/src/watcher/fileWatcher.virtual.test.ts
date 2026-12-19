import chokidar from 'chokidar';
import { mkdirSync, mkdtempSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { broadcast } from './wsServer.js';
import { initializeWatcher, closeWatcher } from './fileWatcher.js';
import { replaceAll } from '../db/pathRegistry.js';
import { setSetting } from '../db/settings.js';
import {
  CLAUDE_LOCAL_PROJECT_ENTRY_ID,
  CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID,
  claudeLocalVirtualId,
  continueFileVirtualId,
} from '../scanner/virtualConfigs.js';

vi.mock('./wsServer.js', () => ({
  broadcast: vi.fn(),
}));

const broadcastMock = vi.mocked(broadcast);

function tempWorkspace(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aidit-watch-virtual-')));
  const workspace = join(root, 'workspace');
  mkdirSync(workspace);
  return workspace;
}

function broadcastIds(): string[] {
  return broadcastMock.mock.calls
    .map(([event]) => (event as { pathEntryId?: string }).pathEntryId)
    .filter((id): id is string => typeof id === 'string');
}

describe('file watcher virtual config events', () => {
  beforeEach(() => {
    replaceAll([]);
    broadcastMock.mockClear();
  });

  afterEach(async () => {
    await closeWatcher();
    setSetting('active_project_dir', null);
    replaceAll([]);
  });

  it('broadcasts both physical Claude entries and the active local projection id', async () => {
    const workspace = tempWorkspace();
    const claudeFile = join(workspace, 'claude.json');
    writeFileSync(
      claudeFile,
      JSON.stringify(
        { projects: { [workspace]: { mcpServers: { alpha: { command: 'echo' } } } } },
        null,
        2,
      ),
    );

    replaceAll([
      {
        id: CLAUDE_LOCAL_PROJECT_ENTRY_ID,
        label: 'Claude Code — local project MCP servers',
        path: claudeFile,
        type: 'mcp-config',
        agent: 'claude-code',
        scope: 'project',
        source: 'user',
        enabled: true,
      },
      {
        id: 'claude-code-user-mcp',
        label: 'Claude Code — user MCP servers',
        path: claudeFile,
        type: 'mcp-config',
        agent: 'claude-code',
        scope: 'global',
        source: 'user',
        enabled: true,
      },
    ]);
    setSetting('active_project_dir', workspace);

    initializeWatcher();
    await new Promise((resolve) => setTimeout(resolve, 250));

    writeFileSync(
      claudeFile,
      JSON.stringify(
        { projects: { [workspace]: { mcpServers: { alpha: { command: 'echo-updated' } } } } },
        null,
        2,
      ),
    );

    const virtualId = claudeLocalVirtualId(CLAUDE_LOCAL_PROJECT_ENTRY_ID, workspace);
    await vi.waitFor(
      () => {
        const events = broadcastMock.mock.calls.map(
          ([event]) => event as unknown as Record<string, unknown>,
        );
        const changedIds = events
          .filter((event) => event.event === 'config:changed')
          .map((event) => event.pathEntryId);
        expect(changedIds).toContain('claude-code-user-mcp');
        expect(changedIds).toContain(CLAUDE_LOCAL_PROJECT_ENTRY_ID);
        expect(changedIds).toContain(virtualId);
      },
      { timeout: 4000, interval: 100 },
    );
  });

  it('broadcasts add/change/unlink for Continue YAML glob matches with virtual ids', async () => {
    const workspace = tempWorkspace();
    const mcpDir = join(workspace, '.continue', 'mcpServers');
    mkdirSync(mcpDir, { recursive: true });
    // A non-matching file in the watched directory must not produce events.
    writeFileSync(join(mcpDir, 'ignore.txt'), 'not yaml');

    replaceAll([
      {
        id: CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID,
        label: 'Continue — project MCP server files',
        path: '.continue/mcpServers/*.yaml',
        type: 'mcp-config',
        agent: 'continue',
        scope: 'project',
        source: 'user',
        enabled: true,
      },
    ]);
    setSetting('active_project_dir', workspace);

    initializeWatcher();
    await new Promise((resolve) => setTimeout(resolve, 250));

    const file = join(mcpDir, 'alpha.yaml');
    const virtualId = continueFileVirtualId(CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID, file);
    writeFileSync(file, 'mcpServers:\n  - name: alpha\n    command: echo\n');

    await vi.waitFor(
      () => {
        const events = broadcastMock.mock.calls.map(
          ([event]) => event as unknown as Record<string, unknown>,
        );
        expect(
          events.some((event) => event.event === 'config:added' && event.pathEntryId === virtualId),
        ).toBe(true);
      },
      { timeout: 4000, interval: 100 },
    );
    expect(broadcastIds()).not.toContain(CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID);

    broadcastMock.mockClear();
    writeFileSync(file, 'mcpServers:\n  - name: alpha\n    command: echo-updated\n');
    await vi.waitFor(
      () => {
        const events = broadcastMock.mock.calls.map(
          ([event]) => event as unknown as Record<string, unknown>,
        );
        expect(
          events.some(
            (event) => event.event === 'config:changed' && event.pathEntryId === virtualId,
          ),
        ).toBe(true);
      },
      { timeout: 4000, interval: 100 },
    );

    broadcastMock.mockClear();
    unlinkSync(file);
    await vi.waitFor(
      () => {
        const events = broadcastMock.mock.calls.map(
          ([event]) => event as unknown as Record<string, unknown>,
        );
        expect(
          events.some(
            (event) => event.event === 'config:removed' && event.pathEntryId === virtualId,
          ),
        ).toBe(true);
      },
      { timeout: 4000, interval: 100 },
    );
  });
  it('watches narrow glob paths directly without watching the workspace root', async () => {
    const workspace = tempWorkspace();
    replaceAll([
      {
        id: CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID,
        label: 'Continue — project MCP server files',
        path: '.continue/mcpServers/*.yaml',
        type: 'mcp-config',
        agent: 'continue',
        scope: 'project',
        source: 'user',
        enabled: true,
      },
    ]);
    setSetting('active_project_dir', workspace);

    const watchSpy = vi.spyOn(chokidar, 'watch');
    try {
      initializeWatcher();
      expect(watchSpy).toHaveBeenCalled();
      const watchedPaths = watchSpy.mock.calls[0]?.[0] as string[];
      expect(watchedPaths).toEqual([join(workspace, '.continue', 'mcpServers', '*.yaml')]);
      expect(watchedPaths).not.toContain(workspace);
    } finally {
      await closeWatcher();
      watchSpy.mockRestore();
    }
  });

  it('skips invalid glob patterns without crashing startup', async () => {
    const workspace = tempWorkspace();
    replaceAll([
      {
        id: CONTINUE_PROJECT_MCP_SERVERS_ENTRY_ID,
        label: 'Continue — project MCP server files',
        path: '.continue/[z-a]/*.yaml',
        type: 'mcp-config',
        agent: 'continue',
        scope: 'project',
        source: 'user',
        enabled: true,
      },
    ]);
    setSetting('active_project_dir', workspace);

    const watchSpy = vi.spyOn(chokidar, 'watch');
    try {
      expect(() => initializeWatcher()).not.toThrow();
      const watchedPaths = (watchSpy.mock.calls[0]?.[0] ?? []) as string[];
      expect(watchedPaths).toEqual([]);
      expect(watchedPaths).not.toContain(workspace);
    } finally {
      await closeWatcher();
      watchSpy.mockRestore();
    }
  });

  it('treats bracketed directories literally when the raw entry has no glob', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'aidit-watch-brackets-')));
    const workspace = join(root, 'workspace[1]');
    mkdirSync(workspace);
    const configFile = join(workspace, 'mcp.json');
    writeFileSync(configFile, JSON.stringify({ mcpServers: {} }));

    replaceAll([
      {
        id: 'literal-bracket-entry',
        label: 'Literal bracket config',
        path: 'mcp.json',
        type: 'mcp-config',
        agent: 'claude-code',
        scope: 'project',
        source: 'user',
        enabled: true,
      },
    ]);
    setSetting('active_project_dir', workspace);

    const watchSpy = vi.spyOn(chokidar, 'watch');
    try {
      initializeWatcher();
      await new Promise((resolve) => setTimeout(resolve, 250));

      const watchedPaths = watchSpy.mock.calls[0]?.[0] as string[];
      expect(watchedPaths).toEqual([configFile]);

      writeFileSync(configFile, JSON.stringify({ mcpServers: { alpha: { command: 'echo' } } }));
      await vi.waitFor(
        () => {
          expect(broadcastIds()).toContain('literal-bracket-entry');
        },
        { timeout: 4000, interval: 100 },
      );
    } finally {
      await closeWatcher();
      watchSpy.mockRestore();
    }
  });
});
