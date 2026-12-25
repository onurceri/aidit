/** Shared helpers for the comment-preserving YAML and TOML editors. */

export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

/** Thrown when an edit cannot be expressed surgically; callers re-emit instead. */
export class UnsupportedEdit extends Error {}

export type Raw = Record<string, unknown>;

export function isRecord(value: unknown): value is Raw {
  return !!value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);
}

/** Semantic equality of parsed config values. Key order is irrelevant. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.toISOString() === b.toISOString();
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => deepEqual(item, b[i]))
    );
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]))
  );
}

/** A single removed and a single added key with table values is a rename. */
export function detectRename(before: Raw, after: Raw): [string, string] | null {
  const removed = Object.keys(before).filter(
    (k) => !Object.prototype.hasOwnProperty.call(after, k),
  );
  const added = Object.keys(after).filter((k) => !Object.prototype.hasOwnProperty.call(before, k));
  if (removed.length !== 1 || added.length !== 1) return null;
  return isRecord(before[removed[0]]) && isRecord(after[added[0]]) ? [removed[0], added[0]] : null;
}

export interface ListDiff {
  /** [old index, new index] of elements changed in place. */
  modified: [number, number][];
  removed: number[];
  /** New indexes to insert before old index `at` (`at === before.length` appends). */
  inserted: { at: number; index: number }[];
}

/** Locates the changed elements of a list by trimming the common prefix and suffix. */
export function diffList(before: unknown[], after: unknown[]): ListDiff {
  let start = 0;
  const max = Math.min(before.length, after.length);
  while (start < max && deepEqual(before[start], after[start])) start += 1;
  let tail = 0;
  while (tail < max - start && deepEqual(before.at(-1 - tail), after.at(-1 - tail))) tail += 1;
  const oldEnd = before.length - tail;
  const newEnd = after.length - tail;
  const diff: ListDiff = { modified: [], removed: [], inserted: [] };
  const paired = Math.min(oldEnd, newEnd) - start;
  for (let i = start; i < start + paired; i += 1) diff.modified.push([i, i]);
  for (let i = start + paired; i < oldEnd; i += 1) diff.removed.push(i);
  for (let i = start + paired; i < newEnd; i += 1) diff.inserted.push({ at: oldEnd, index: i });
  return diff;
}

export function lineStart(text: string, pos: number): number {
  return pos <= 0 ? 0 : text.lastIndexOf('\n', pos - 1) + 1;
}

/** Offset just past the newline that terminates the line containing `pos`. */
export function lineEnd(text: string, pos: number): number {
  const i = text.indexOf('\n', pos);
  return i < 0 ? text.length : i + 1;
}

export function isBlankLine(text: string, start: number): boolean {
  return text.slice(start, lineEnd(text, start)).trim() === '';
}

/** Widens a whole-line deletion so it doesn't leave doubled or dangling blank lines. */
export function deletionRange(text: string, start: number, end: number): TextEdit {
  let from = start;
  let to = end;
  if (from === 0 || isBlankLine(text, lineStart(text, from - 1))) {
    while (to < text.length && isBlankLine(text, to)) to = lineEnd(text, to);
  }
  if (to === text.length) {
    while (from > 0 && isBlankLine(text, lineStart(text, from - 1))) {
      from = lineStart(text, from - 1);
    }
  }
  return { start: from, end: to, text: '' };
}

/** Applies non-overlapping edits; insertions at a position precede a replacement there. */
export function applyTextEdits(text: string, edits: TextEdit[]): string {
  const ordered = [...edits].sort(
    (a, b) => a.start - b.start || Number(a.end > a.start) - Number(b.end > b.start),
  );
  let out = '';
  let cursor = 0;
  for (const edit of ordered) {
    if (edit.start < cursor) throw new UnsupportedEdit('overlapping edits');
    out += text.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return out + text.slice(cursor);
}
