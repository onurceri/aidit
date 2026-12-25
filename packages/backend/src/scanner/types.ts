import type {
  AgentResult as SharedAgentResult,
  ConfigResult as SharedConfigResult,
  McpServer as SharedMcpServer,
  McpServerControl as SharedMcpServerControl,
  ScanResult as SharedScanResult,
} from '../../../shared/scan.js';
import type { DialectId } from './dialects.js';

export type {
  ConfigFormat,
  DialectCapabilities,
  McpTransport,
  ScanError,
  SkillFile,
  SkillsDirResult,
} from '../../../shared/scan.js';

export type ScanResult = SharedScanResult<DialectId>;
export type AgentResult = SharedAgentResult<DialectId>;
export type ConfigResult = SharedConfigResult<DialectId>;
export type McpServer = SharedMcpServer<DialectId>;
export type McpServerControl = SharedMcpServerControl<DialectId>;
