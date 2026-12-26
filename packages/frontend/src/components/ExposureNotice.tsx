import { AlertTriangle } from 'lucide-react';
import type { ServerInput } from '../api/client';
import { copiedExposureFields } from '../lib/exposure';
import { SecretReferenceNote } from './SecretReferenceNote';

/** Says which copied fields may hold a plain text key, where they would go, and which are references. */
export function ExposureNotice({
  copies,
}: {
  copies: {
    server: Pick<ServerInput, 'name' | 'args' | 'env' | 'headers' | 'url'>;
    target: string;
  }[];
}) {
  const affected = new Map<string, { server: string; fields: string[]; targets: Set<string> }>();
  for (const { server, target } of copies) {
    const fields = copiedExposureFields(server);
    if (fields.length === 0) continue;
    const known = affected.get(server.name) ?? { server: server.name, fields, targets: new Set() };
    known.targets.add(target);
    affected.set(server.name, known);
  }
  const references = <SecretReferenceNote servers={copies.map((copy) => copy.server)} />;
  if (affected.size === 0) return references;

  return (
    <>
      <div
        role="note"
        className="mt-3 flex items-start gap-2 rounded-md border border-border-strong bg-surface-2 p-2.5 text-xs text-fg"
      >
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
        <div className="min-w-0 space-y-1 break-words">
          <p>These fields may hold a key in plain text. The copy writes them as they are:</p>
          <ul className="space-y-0.5">
            {[...affected.values()].map(({ server, fields, targets }) => (
              <li key={server}>
                <span className="font-medium">{server}</span>: {fields.join(', ')}, to{' '}
                {[...targets].join(', ')}
              </li>
            ))}
          </ul>
          <p className="text-fg-2">
            Backups and the write history keep old values too. aidit does not clean them up.
          </p>
        </div>
      </div>
      {references}
    </>
  );
}
