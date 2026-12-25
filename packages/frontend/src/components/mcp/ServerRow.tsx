import { Loader, PenLine, ToggleLeft, ToggleRight, Trash2 } from 'lucide-react';
import type { McpServer } from '../../api/client';
import { commandPreview } from '../../lib/format';
import {
  getServerBadgeLabel,
  getServerPreviewText,
  isBuiltInServer,
} from '../../lib/mcpPresentation';

export function ServerRow({
  server,
  isSelected,
  onSelect,
  hasParseError,
  onEdit,
  onToggleEnabled,
  onDelete,
  toggling,
}: {
  server: McpServer;
  isSelected: boolean;
  onSelect: () => void;
  hasParseError: boolean;
  onEdit: () => void;
  onToggleEnabled: () => void;
  onDelete: () => void;
  toggling: boolean;
}) {
  const isBuiltIn = isBuiltInServer(server);

  return (
    // The row click is a mouse shortcut; keyboard users get the name button below.
    <div
      className={`group flex items-center gap-3 px-4 py-3 cursor-pointer transition-colors ${
        isSelected ? 'bg-surface-2' : 'hover:bg-hover'
      }`}
      onClick={onSelect}
      onDoubleClick={server.control.canEdit ? onEdit : undefined}
    >
      <span
        className={`status-dot ${
          hasParseError ? 'status-err' : server.enabled ? 'status-ok' : 'status-off'
        }`}
        title={server.enabled ? 'Enabled' : 'Disabled'}
      />

      <button type="button" className="flex-1 min-w-0 text-left" aria-pressed={isSelected}>
        <span className="flex items-center gap-2">
          <span
            className={`text-sm font-medium truncate ${server.enabled ? 'text-fg' : 'text-fg-2'}`}
          >
            {server.name}
          </span>
          <span className={isBuiltIn ? 'badge-outline' : 'badge'}>
            {getServerBadgeLabel(server)}
          </span>
          {server.env && Object.keys(server.env).length > 0 ? (
            <span className="badge-outline">{Object.keys(server.env).length} env</span>
          ) : null}
          {server.headers && Object.keys(server.headers).length > 0 ? (
            <span className="badge-outline">{Object.keys(server.headers).length} hdr</span>
          ) : null}
        </span>
        <span
          className="block mt-0.5 text-xs text-fg-2 font-mono truncate"
          title={getServerPreviewText(server)}
        >
          {commandPreview(server, 60)}
          {server.args && server.args.length > 0 ? (
            <span className="text-fg-3"> {server.args.join(' ')}</span>
          ) : null}
        </span>
      </button>

      <div
        className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {server.control.canEdit ? (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onEdit();
            }}
            className="btn-icon"
            title="Edit server"
            aria-label="Edit server"
          >
            <PenLine className="w-3.5 h-3.5" />
          </button>
        ) : null}
        {server.control.canDelete ? (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="btn-icon"
            title="Delete server"
            aria-label="Delete server"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        ) : null}
        {server.control.canToggle ? (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onToggleEnabled();
            }}
            disabled={toggling}
            className="ml-1 px-1.5 py-1 rounded-md text-fg-2 hover:bg-hover hover:text-fg transition-colors"
            title={server.enabled ? 'Disable server' : 'Enable server'}
            aria-label={server.enabled ? 'Disable server' : 'Enable server'}
          >
            {toggling ? (
              <Loader className="w-4 h-4 animate-spin" />
            ) : server.enabled ? (
              <ToggleRight className="w-5 h-5 text-fg" strokeWidth={1.5} />
            ) : (
              <ToggleLeft className="w-5 h-5" strokeWidth={1.5} />
            )}
          </button>
        ) : null}
      </div>
    </div>
  );
}
