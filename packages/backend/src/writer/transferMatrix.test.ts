import { describe, expect, it } from 'vitest';
import { AGENTS, type AgentInfo } from '../registry/agents.js';
import { BUILTIN_PATHS } from '../registry/builtins.js';
import type { NormalizedServer } from '../scanner/dialects.js';
import { detectFormat, parseContent } from '../scanner/formats.js';
import { extractMcp } from '../scanner/mcpExtractor.js';
import type { McpServer } from '../scanner/types.js';
import { applyServerOperation } from './mcpMutations.js';

/*
 * Copies a server between the config files of every two agents and reads it back with the
 * target's own reader, the way the compare page does it.
 */
interface ConfigFile {
  name: string;
  agent: AgentInfo;
  format: ReturnType<typeof detectFormat>;
}

const files: ConfigFile[] = AGENTS.flatMap((agent) => {
  const formats = new Set(
    BUILTIN_PATHS.filter((entry) => entry.agent === agent.id && entry.type === 'mcp-config').map(
      (entry) => detectFormat(entry.path),
    ),
  );
  return [...formats].map((format) => ({ name: `${agent.id} ${format}`, agent, format }));
});

const stdio: NormalizedServer = {
  name: 'srv',
  transport: 'stdio',
  command: 'npx',
  args: ['-y', 'pkg', '--token', 'secret://team/TOKEN'],
  env: { API_KEY: 'k', OTHER_KEY: 'secret://OTHER_KEY' },
  enabled: true,
};
const http: NormalizedServer = {
  name: 'srv',
  transport: 'http',
  url: 'https://x.test/mcp?key=secret://URL_KEY',
  headers: { Authorization: 'Bearer t', 'X-Key': 'secret://OTHER_KEY' },
  enabled: true,
};

function writeAndRead({ agent, format }: ConfigFile, server: NormalizedServer) {
  const empty = format === 'json' || format === 'jsonc' ? '{}' : '';
  const options = agent.dialectOptions ?? {};
  const text = applyServerOperation(
    empty,
    format,
    agent.dialect,
    options,
    { op: 'upsert', server },
    agent.id,
  );
  const { servers, capabilities } = extractMcp(
    parseContent(text, format).parsed!,
    agent.dialect,
    options,
  );
  expect(servers).toHaveLength(1);
  return { server: servers[0], capabilities: capabilities! };
}

const input = (server: McpServer) => server as NormalizedServer;

it('covers every agent that has an MCP config', () => {
  expect(new Set(files.map((file) => file.agent.id)).size).toBeGreaterThan(30);
});

describe.each(files)('from $name', (source) => {
  it('copies stdio and HTTP servers to every other config', () => {
    for (const target of files) {
      const pair = `${source.name} -> ${target.name}`;

      const fromStdio = writeAndRead(source, stdio);
      const toStdio = writeAndRead(target, input(fromStdio.server));
      expect(toStdio.server, pair).toMatchObject({
        name: 'srv',
        transport: 'stdio',
        command: 'npx',
        args: stdio.args,
      });
      const env = fromStdio.capabilities.stdio.env && toStdio.capabilities.stdio.env;
      expect(toStdio.server.env, pair).toEqual(env ? stdio.env : undefined);

      const fromHttp = writeAndRead(source, http);
      const toHttp = writeAndRead(target, input(fromHttp.server));
      expect(toHttp.server, pair).toMatchObject({ transport: 'http', url: http.url });
      const headers = fromHttp.capabilities.remote.headers && toHttp.capabilities.remote.headers;
      expect(toHttp.server.headers, pair).toEqual(headers ? http.headers : undefined);
    }
  });
});
