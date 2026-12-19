import type { ServerInput } from '../api/client';

export type TemplateCategory =
  'filesystem' | 'productivity' | 'database' | 'web' | 'remote' | 'custom';

export interface McpTemplate {
  id: string;
  name: string;
  description: string;
  category: TemplateCategory;
  server: ServerInput;
  notes?: string[];
}

export const MCP_TEMPLATES: McpTemplate[] = [
  {
    id: 'filesystem',
    name: 'Filesystem',
    description: 'Read and write files inside directories you explicitly allow.',
    category: 'filesystem',
    server: {
      name: 'filesystem',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', '/path/to/workspace'],
      env: {},
      enabled: true,
    },
    notes: ['Replace /path/to/workspace with the directory the agent may access.'],
  },
  {
    id: 'memory',
    name: 'Memory',
    description: 'Local knowledge graph memory for persistent notes across sessions.',
    category: 'productivity',
    server: {
      name: 'memory',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-memory'],
      env: {},
      enabled: true,
    },
  },
  {
    id: 'sequential-thinking',
    name: 'Sequential thinking',
    description: 'Structured multi-step reasoning scratchpad.',
    category: 'productivity',
    server: {
      name: 'sequential-thinking',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
      env: {},
      enabled: true,
    },
  },
  {
    id: 'github',
    name: 'GitHub',
    description: 'Repository, issue and pull request tools using a GitHub token.',
    category: 'web',
    server: {
      name: 'github',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      env: { GITHUB_PERSONAL_ACCESS_TOKEN: '${GITHUB_PERSONAL_ACCESS_TOKEN}' },
      enabled: true,
    },
    notes: ['The token stays a ${VAR} placeholder; diagnostics check whether it is set.'],
  },
  {
    id: 'fetch',
    name: 'Fetch',
    description: 'Fetch web pages and convert them to markdown (Python/uv).',
    category: 'web',
    server: {
      name: 'fetch',
      transport: 'stdio',
      command: 'uvx',
      args: ['mcp-server-fetch'],
      env: {},
      enabled: true,
    },
    notes: ['Requires uv/uvx on PATH.'],
  },
  {
    id: 'postgres',
    name: 'PostgreSQL',
    description: 'Read-only SQL queries against a PostgreSQL database.',
    category: 'database',
    server: {
      name: 'postgres',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-postgres', 'postgresql://localhost:5432/mydb'],
      env: {},
      enabled: true,
    },
    notes: ['Edit the connection URL; keep credentials in a local placeholder or env var.'],
  },
  {
    id: 'brave-search',
    name: 'Brave Search',
    description: 'Web search via the Brave Search API.',
    category: 'web',
    server: {
      name: 'brave-search',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-brave-search'],
      env: { BRAVE_API_KEY: '${BRAVE_API_KEY}' },
      enabled: true,
    },
  },
  {
    id: 'slack',
    name: 'Slack',
    description: 'Read channels and post messages through a Slack bot.',
    category: 'productivity',
    server: {
      name: 'slack',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-slack'],
      env: {
        SLACK_BOT_TOKEN: '${SLACK_BOT_TOKEN}',
        SLACK_TEAM_ID: '${SLACK_TEAM_ID}',
      },
      enabled: true,
    },
  },
  {
    id: 'remote-http',
    name: 'Remote HTTP',
    description: 'Generic streamable HTTP MCP endpoint with a bearer token placeholder.',
    category: 'remote',
    server: {
      name: 'remote-mcp',
      transport: 'http',
      url: 'https://mcp.example.com/mcp',
      headers: { Authorization: 'Bearer ${MCP_API_TOKEN}' },
      env: {},
      enabled: true,
    },
    notes: ['Replace the URL and token variable name for your provider.'],
  },
  {
    id: 'custom',
    name: 'Custom server',
    description: 'Start from a blank stdio or remote server definition.',
    category: 'custom',
    server: {
      name: 'my-server',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'my-mcp-server'],
      env: {},
      enabled: true,
    },
  },
];

export function getTemplate(id: string): McpTemplate | undefined {
  return MCP_TEMPLATES.find((template) => template.id === id);
}
