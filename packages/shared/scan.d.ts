/**
 * Shared scan contract for backend and frontend.
 *
 * `D` is the agent-specific dialect identifier. Backend uses its exact
 * `DialectId` union while the frontend defaults to `string`.
 */

export interface ScanResult<D extends string = string> {
  scannedAt: string;
  workingDirectory: string;
  /** User home directory, so the UI can display paths as `~/…`. */
  homeDir: string;
  os: 'macos' | 'linux' | 'windows-wsl';
  agents: AgentResult<D>[];
  projectConfigs: ConfigResult<D>[];
  errors: ScanError[];
}

export interface AgentResult<D extends string = string> {
  id: string;
  label: string;
  homepage?: string;
  found: boolean;
  configs: ConfigResult<D>[];
  skillsDirs: SkillsDirResult[];
}

export interface ConfigResult<D extends string = string> {
  pathEntryId: string;
  absolutePath: string;
  scope: 'global' | 'project';
  format: ConfigFormat;
  raw: string;
  parsed: object | null;
  /** MCP layout detected for this file, or null when it holds no MCP servers. */
  dialect: D | null;
  /** Whether aidit can add servers to this file through the structured editor. */
  canAddServers: boolean;
  /** Whether servers in this file can be enabled/disabled without deleting them. */
  canToggleServers: boolean;
  mcpServers: McpServer<D>[];
  parseError: string | null;
  lastModified: string;
  sizeBytes: number;
  firstSeenAt?: string;
}

export type ConfigFormat = 'json' | 'jsonc' | 'yaml' | 'toml';

export type McpTransport = 'stdio' | 'sse' | 'http' | 'unknown';

export interface McpServer<D extends string = string> {
  name: string;
  transport: McpTransport;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled: boolean;
  control: McpServerControl<D>;
  raw: object;
}

export interface McpServerControl<D extends string = string> {
  dialect: D;
  collectionPath: string;
  canToggle: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export interface SkillsDirResult {
  absolutePath: string;
  scope: 'global' | 'project';
  /** Owning agent, when the directory belongs to one. */
  agentId?: string | null;
  agentLabel?: string;
  skills: SkillFile[];
}

export interface SkillFile {
  /** Skill name from SKILL.md frontmatter, falling back to the folder name. */
  name: string;
  description: string;
  filename: string;
  absolutePath: string;
  sizeBytes: number;
  lastModified: string;
  previewLines: string[];
  /** Canonical file path with every symlink resolved; equal for skills that are the same file. */
  realPath?: string;
  /** True when the skill is reached through a symlink at or below its skills directory. */
  isSymlink?: boolean;
  /** True when writing this skill changes a global skill (GET /api/skills only). */
  requiresGlobalConfirm?: boolean;
}

export interface ScanError {
  pathEntryId?: string;
  absolutePath?: string;
  message: string;
}
