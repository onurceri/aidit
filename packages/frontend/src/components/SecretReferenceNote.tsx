import { Link2 } from 'lucide-react';
import type { ServerInput } from '../api/client';
import { secretReferenceFields } from '../lib/exposure';

type ReferenceSource = Pick<ServerInput, 'name' | 'args' | 'env' | 'headers' | 'url'>;

/** Says which `secret://` references are passed on as text, and what that depends on. */
export function SecretReferenceNote({ servers }: { servers: ReferenceSource[] }) {
  const found = new Map<string, string>();
  for (const server of servers) {
    const fields = secretReferenceFields(server);
    if (fields.length > 0) found.set(server.name, fields.join(', '));
  }
  if (found.size === 0) return null;

  return (
    <div
      role="note"
      className="mt-3 flex items-start gap-2 rounded-md border border-border bg-surface-2 p-2.5 text-xs text-fg"
    >
      <Link2 className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
      <div className="min-w-0 space-y-1 break-words">
        <p>
          These <code className="code">secret://</code> references stay as they are, not verified:
        </p>
        <ul className="space-y-0.5">
          {[...found].map(([server, fields]) => (
            <li key={server}>
              <span className="font-medium">{server}</span>: {fields}
            </li>
          ))}
        </ul>
        <p className="text-fg-2">
          They only work if the target tool, or the program that starts it, replaces them with the
          key at runtime. Otherwise the server receives the reference as plain text.
        </p>
      </div>
    </div>
  );
}
