/** What a paths file would add. Built-in entries and known ids are skipped by the server. */
export interface IncomingPath {
  id: string;
  path: string;
  type: string;
}

export function incomingPaths(data: unknown, existingIds: ReadonlySet<string>): IncomingPath[] {
  const entries = (data as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) throw new Error('This file has no "entries" list.');
  return entries.flatMap((entry: unknown) => {
    const { id, path, type, source } = (entry ?? {}) as Record<string, unknown>;
    if (source === 'builtin' || existingIds.has(String(id))) return [];
    return [{ id: String(id), path: String(path), type: String(type) }];
  });
}
