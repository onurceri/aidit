import type { McpServer } from '../api/client';
import { getServerPreviewText } from './mcpPresentation';

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/** The server's command or URL, cut to `max` characters. */
export function commandPreview(server: McpServer, max: number): string {
  const text = getServerPreviewText(server);
  return text.length > max ? `${text.slice(0, max)}...` : text;
}
