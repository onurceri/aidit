import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { McpServer } from '../../api/client';
import {
  getServerBadgeClass,
  getServerBadgeLabel,
  getServerPreviewText,
} from '../../lib/mcpPresentation';

interface ServerSummaryProps {
  server: McpServer;
  /** Replaces the command or URL line. */
  detail?: ReactNode;
  note?: string;
  error?: string;
  children?: ReactNode;
}

/** One server on the compare page, with its actions on the right. */
export function ServerSummary({ server, detail, note, error, children }: ServerSummaryProps) {
  return (
    <div className="flex items-center gap-4 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium text-fg">{server.name}</span>
          <span className={getServerBadgeClass(server)}>{getServerBadgeLabel(server)}</span>
          {!server.enabled ? <span className="badge-outline">disabled</span> : null}
        </div>
        {detail ? (
          <p className="mt-0.5 text-xs text-fg-2">{detail}</p>
        ) : (
          <p className="mt-0.5 truncate font-mono text-xs text-fg-2">
            {getServerPreviewText(server)}
            {server.args?.length ? ` ${server.args.join(' ')}` : ''}
          </p>
        )}
        {note ? <p className="mt-1 text-xs text-fg-2">{note}</p> : null}
        {error ? (
          <p role="alert" className="mt-1 flex items-start gap-1.5 text-xs text-fg">
            <AlertTriangle className="mt-0.5 h-3 w-3 flex-shrink-0" />
            {error}
          </p>
        ) : null}
      </div>
      {children ? <div className="flex flex-shrink-0 items-center gap-2">{children}</div> : null}
    </div>
  );
}
