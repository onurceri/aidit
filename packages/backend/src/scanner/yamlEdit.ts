/**
 * Comment-preserving YAML editing. The `yaml` package supplies node positions; only
 * the text of changed nodes is replaced, so everything else survives byte for byte.
 */
import {
  Document,
  isCollection,
  isMap,
  isScalar,
  isSeq,
  parseDocument,
  visit,
  type Alias,
  type Pair,
  type Scalar,
  type YAMLMap,
  type YAMLSeq,
} from 'yaml';
import { load } from 'js-yaml';
import {
  applyTextEdits,
  deepEqual,
  deletionRange,
  detectRename,
  diffList,
  isRecord,
  lineEnd,
  lineStart,
  UnsupportedEdit,
  type Raw,
  type TextEdit,
} from './textEdit.js';

interface Ranged {
  range?: [number, number, number] | null;
}

interface Context {
  text: string;
  edits: TextEdit[];
  step: number;
  indentSeq: boolean;
  padding: boolean;
}

function rangeOf(node: unknown): [number, number, number] {
  const range = (node as Ranged | null)?.range;
  if (!range) throw new UnsupportedEdit('node without a source range');
  return range;
}

function trimmedEnd(text: string, start: number, end: number): number {
  let i = end;
  while (i > start && /\s/.test(text[i - 1])) i -= 1;
  return i;
}

/** End of the last meaningful character of a node, ignoring trailing comments. */
function contentEnd(ctx: Context, node: unknown): number {
  if (isMap(node) && !node.flow && node.items.length > 0) {
    return pairEnd(ctx, node.items[node.items.length - 1] as Pair);
  }
  if (isSeq(node) && !node.flow && node.items.length > 0) {
    return contentEnd(ctx, node.items[node.items.length - 1]);
  }
  const [start, end] = rangeOf(node);
  return trimmedEnd(ctx.text, start, end);
}

function pairEnd(ctx: Context, pair: Pair): number {
  const [start, end] = rangeOf(pair.key);
  const keyEnd = trimmedEnd(ctx.text, start, end);
  if (!pair.value) return keyEnd;
  const [valueStart, valueEnd] = rangeOf(pair.value);
  return valueEnd > valueStart ? Math.max(keyEnd, contentEnd(ctx, pair.value)) : keyEnd;
}

const column = (ctx: Context, pos: number): number => pos - lineStart(ctx.text, pos);

/** Position after an entry, including comment lines indented deeper than its siblings. */
function afterEntry(ctx: Context, end: number, indent: number): number {
  let pos = lineEnd(ctx.text, end);
  let result = pos;
  while (pos < ctx.text.length) {
    const next = lineEnd(ctx.text, pos);
    const line = ctx.text.slice(pos, next);
    if (line.trim() !== '') {
      if (!line.trim().startsWith('#') || line.length - line.trimStart().length <= indent) break;
      result = next;
    }
    pos = next;
  }
  return result;
}

/** Whether js-yaml (which reads these files) would read `value` as something else. */
function needsQuotes(value: string): boolean {
  try {
    return load(value) !== value;
  } catch {
    return true;
  }
}

/** A scalar or flow collection on a single line. */
function inline(ctx: Context, value: unknown): string {
  const doc = new Document(value, { aliasDuplicateObjects: false });
  visit(doc, {
    Scalar(_key, node) {
      if (typeof node.value === 'string' && needsQuotes(node.value)) node.type = 'QUOTE_DOUBLE';
    },
    Collection(_key, node) {
      node.flow = true;
    },
  });
  return doc.toString({ lineWidth: 0, flowCollectionPadding: ctx.padding }).replace(/\n$/, '');
}

/** Block style following the file's indentation (`yaml` can't express every variant). */
function render(ctx: Context, value: unknown): string {
  if (Array.isArray(value) && value.length > 0) {
    return value.map((item) => `- ${indentLines(render(ctx, item), 2, false)}`).join('\n');
  }
  if (!isRecord(value) || Object.keys(value).length === 0) return inline(ctx, value);
  return Object.entries(value)
    .filter(([, child]) => child !== undefined)
    .map(([key, child]) => {
      const name = inline(ctx, key);
      const list = Array.isArray(child) && child.length > 0;
      if (!list && !(isRecord(child) && Object.keys(child).length > 0)) {
        return `${name}: ${inline(ctx, child)}`;
      }
      const indent = list && !ctx.indentSeq ? 0 : ctx.step;
      return `${name}:\n${indentLines(render(ctx, child), indent)}`;
    })
    .join('\n');
}

function indentLines(text: string, indent: number, first = true): string {
  return text
    .split('\n')
    .map((line, i) => (line && (first || i > 0) ? ' '.repeat(indent) + line : line))
    .join('\n');
}

function insertLines(ctx: Context, pos: number, block: string): void {
  const lead = pos > 0 && ctx.text[pos - 1] !== '\n' ? '\n' : '';
  const existing = ctx.edits.find((e) => e.start === pos && e.end === pos);
  if (existing) existing.text += `${block}\n`;
  else ctx.edits.push({ start: pos, end: pos, text: `${lead}${block}\n` });
}

function replacePair(ctx: Context, pair: Pair, key: string, next: unknown): void {
  const [start] = rangeOf(pair.key);
  const flow = isCollection(pair.value) && !!pair.value.flow && pair.value.items.length > 0;
  let block: string;
  if (flow) block = `${inline(ctx, key)}: ${inline(ctx, next)}`;
  else block = render(ctx, { [key]: next });
  ctx.edits.push({
    start,
    end: pairEnd(ctx, pair),
    text: indentLines(block, column(ctx, start), false),
  });
}

function editScalar(ctx: Context, node: unknown, next: unknown): boolean {
  if (!isScalar(node) || (next !== null && typeof next === 'object')) return false;
  if (node.type === 'BLOCK_FOLDED' || node.type === 'BLOCK_LITERAL') return false;
  const [start, end] = rangeOf(node);
  if (end <= start) return false;
  let text: string;
  if (typeof next === 'string' && node.type === 'QUOTE_DOUBLE') text = JSON.stringify(next);
  else if (typeof next === 'string' && node.type === 'QUOTE_SINGLE' && !/[\n\r\t]/.test(next)) {
    text = `'${next.replace(/'/g, "''")}'`;
  } else text = inline(ctx, next);
  if (text.includes('\n')) return false;
  ctx.edits.push({ start, end, text });
  return true;
}

/** Runs a nested edit, undoing its partial edits if it can't be expressed. */
function attempt(ctx: Context, run: () => void): boolean {
  const snapshot = ctx.edits.map((e) => ({ ...e }));
  try {
    run();
    return true;
  } catch (err) {
    if (!(err instanceof UnsupportedEdit)) throw err;
    ctx.edits = snapshot;
    return false;
  }
}

function editPairValue(
  ctx: Context,
  pair: Pair,
  key: string,
  before: unknown,
  next: unknown,
): void {
  if (deepEqual(before, next)) return;
  const node = pair.value;
  if (isMap(node) && !node.flow && isRecord(before) && isRecord(next)) {
    if (Object.keys(next).length === 0) {
      if (emptyBlock(ctx, pair, node, '{}')) return;
    } else if (attempt(ctx, () => editMap(ctx, node, before, next))) return;
  }
  if (isSeq(node) && !node.flow && Array.isArray(before) && Array.isArray(next)) {
    if (next.length === 0) {
      if (emptyBlock(ctx, pair, node, '[]')) return;
    } else if (attempt(ctx, () => editSeq(ctx, node, before, next))) return;
  }
  if (isCollection(node) && node.flow && node.items.length === 0) {
    if (fillEmptyFlow(ctx, pair, node, next)) return;
  }
  if (editScalar(ctx, node, next)) return;
  replacePair(ctx, pair, key, next);
}

/** Empties a block collection while keeping the comment lines around its entries. */
function emptyBlock(ctx: Context, pair: Pair, node: YAMLMap | YAMLSeq, literal: string): boolean {
  if (node.anchor) return false;
  const colon = ctx.text.indexOf(':', rangeOf(pair.key)[1]) + 1;
  ctx.edits.push({ start: colon, end: colon, text: ` ${literal}` });
  for (const item of node.items) {
    const start = isMap(node) ? rangeOf((item as Pair).key)[0] : dashOf(ctx, item);
    const end = isMap(node) ? pairEnd(ctx, item as Pair) : contentEnd(ctx, item);
    ctx.edits.push(deletionRange(ctx.text, lineStart(ctx.text, start), lineEnd(ctx.text, end)));
  }
  return true;
}

/** Turns `key: {}` / `key: []` into a block collection, keeping the key line's comment. */
function fillEmptyFlow(ctx: Context, pair: Pair, node: unknown, next: unknown): boolean {
  if (!isRecord(next) && !Array.isArray(next)) return false;
  const [keyStart, keyEnd] = rangeOf(pair.key);
  const colon = ctx.text.indexOf(':', keyEnd) + 1;
  const end = rangeOf(node)[1];
  if (ctx.text.slice(colon, end).trim().length !== 2) return false;
  const offset = Array.isArray(next) && !ctx.indentSeq ? 0 : ctx.step;
  ctx.edits.push({ start: colon, end, text: '' });
  insertLines(
    ctx,
    lineEnd(ctx.text, end),
    indentLines(render(ctx, next), column(ctx, keyStart) + offset),
  );
  return true;
}

/** Renames a key, keeping the entry's body in place when it can be edited there. */
function renamePair(ctx: Context, pair: Pair, to: string, before: unknown, next: unknown): void {
  const [start, end] = rangeOf(pair.key);
  const rekey = (): void => {
    ctx.edits.push({ start, end, text: inline(ctx, to) });
  };
  if (deepEqual(before, next)) return rekey();
  const node = pair.value;
  const done =
    isMap(node) &&
    !node.flow &&
    isRecord(before) &&
    isRecord(next) &&
    Object.keys(next).length > 0 &&
    attempt(ctx, () => editMap(ctx, node, before, next));
  if (done) rekey();
  else replacePair(ctx, pair, to, next);
}

function editMap(ctx: Context, map: YAMLMap, before: Raw, next: Raw): void {
  const pairs = new Map<string, Pair>();
  for (const pair of map.items as Pair[]) {
    if (!isScalar(pair.key)) throw new UnsupportedEdit('complex mapping key');
    pairs.set(String((pair.key as Scalar).value), pair);
  }
  if (pairs.size === 0) throw new UnsupportedEdit('empty mapping');
  const has = (obj: Raw, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);
  const rename = detectRename(before, next);
  const additions: [string, unknown][] = [];
  const removals: Pair[] = [];

  if (rename) {
    const [from, to] = rename;
    const pair = pairs.get(from);
    if (!pair) throw new UnsupportedEdit('renamed key is not in this mapping');
    renamePair(ctx, pair, to, before[from], next[to]);
  }
  for (const key of Object.keys(before)) {
    if (key === rename?.[0]) continue;
    const pair = pairs.get(key);
    if (!has(next, key)) {
      // Keys merged in through `<<` have no pair of their own.
      if (!pair) throw new UnsupportedEdit('removed key is inherited');
      removals.push(pair);
    } else if (!deepEqual(before[key], next[key])) {
      if (pair) editPairValue(ctx, pair, key, before[key], next[key]);
      else additions.push([key, next[key]]);
    }
  }
  for (const key of Object.keys(next)) {
    if (!has(before, key) && key !== rename?.[1]) additions.push([key, next[key]]);
  }

  const items = map.items as Pair[];
  for (const pair of removals) {
    const start = rangeOf(pair.key)[0];
    const from = lineStart(ctx.text, start);
    if (ctx.text.slice(from, start).trim() === '') {
      ctx.edits.push(deletionRange(ctx.text, from, lineEnd(ctx.text, pairEnd(ctx, pair))));
      continue;
    }
    // First key of a list item: pull the next key up next to the dash.
    const following = items[items.indexOf(pair) + 1];
    if (!following || removals.includes(following)) throw new UnsupportedEdit('dash line');
    ctx.edits.push({ start, end: rangeOf(following.key)[0], text: '' });
  }
  if (additions.length > 0) {
    const indent = column(ctx, rangeOf(items[0].key)[0]);
    const block = additions
      .map(([key, value]) => indentLines(render(ctx, { [key]: value }), indent))
      .join('\n');
    insertLines(ctx, afterEntry(ctx, pairEnd(ctx, items[items.length - 1]), indent), block);
  }
}

/** Offset of the `-` that introduces a block sequence item. */
function dashOf(ctx: Context, item: unknown): number {
  let from = lineStart(ctx.text, rangeOf(item)[0]);
  for (;;) {
    const line = ctx.text.slice(from, lineEnd(ctx.text, from));
    const trimmed = line.trimStart();
    if (trimmed.startsWith('-')) return from + line.length - trimmed.length;
    if (from === 0) throw new UnsupportedEdit('sequence dash not found');
    from = lineStart(ctx.text, from - 1);
  }
}

function editSeq(ctx: Context, seq: YAMLSeq, before: unknown[], next: unknown[]): void {
  if (seq.items.length !== before.length || before.length === 0) {
    throw new UnsupportedEdit('sequence mismatch');
  }
  const diff = diffList(before, next);
  for (const [i, j] of diff.modified) {
    const node = seq.items[i];
    const prev = before[i];
    const value = next[j];
    if (
      isMap(node) &&
      !node.flow &&
      isRecord(prev) &&
      isRecord(value) &&
      Object.keys(value).length > 0 &&
      attempt(ctx, () => editMap(ctx, node, prev, value))
    ) {
      continue;
    }
    if (editScalar(ctx, node, value)) continue;
    const [start] = rangeOf(node);
    const flow = isCollection(node) && !!node.flow;
    ctx.edits.push({
      start,
      end: contentEnd(ctx, node),
      text: indentLines(flow ? inline(ctx, value) : render(ctx, value), column(ctx, start), false),
    });
  }
  for (const i of diff.removed) {
    const item = seq.items[i];
    ctx.edits.push(
      deletionRange(
        ctx.text,
        lineStart(ctx.text, dashOf(ctx, item)),
        lineEnd(ctx.text, contentEnd(ctx, item)),
      ),
    );
  }
  for (const { at, index } of diff.inserted) {
    const indent = column(ctx, dashOf(ctx, seq.items[0]));
    const block = indentLines(render(ctx, [next[index]]), indent);
    const pos =
      at < seq.items.length
        ? lineStart(ctx.text, dashOf(ctx, seq.items[at]))
        : afterEntry(ctx, contentEnd(ctx, seq.items[seq.items.length - 1]), indent);
    insertLines(ctx, pos, block);
  }
}

/** Replaces aliases of edited anchors with their old value, so they don't change too. */
function detachAliases(ctx: Context, doc: Document): void {
  const aliases: Alias[] = [];
  visit(doc, {
    Alias(_key, node) {
      aliases.push(node);
    },
  });
  const changes = [...ctx.edits];
  for (const alias of aliases) {
    const source = alias.resolve(doc);
    if (!source) continue;
    const from = rangeOf(source)[0];
    const to = lineEnd(ctx.text, contentEnd(ctx, source));
    // An insertion right after the anchored node still lands inside it.
    const touches = (e: TextEdit): boolean =>
      e.start === e.end ? e.start > from && e.start <= to : e.start < to && e.end > from;
    if (!changes.some(touches)) continue;
    const [start, end] = rangeOf(alias);
    if (changes.some((e) => e.start < end && e.end > start)) continue;
    ctx.edits.push({ start, end, text: inline(ctx, alias.toJS(doc)) });
  }
}

function detectStyle(text: string, doc: Document): { step: number; indentSeq: boolean } {
  let step: number | undefined;
  let indentSeq: boolean | undefined;
  visit(doc, {
    Pair(_key, pair) {
      const value = pair.value;
      if (!(isMap(value) || isSeq(value)) || value.flow || value.items.length === 0) return;
      if (!isScalar(pair.key) || !pair.key.range) return;
      const parent = pair.key.range[0] - lineStart(text, pair.key.range[0]);
      const first = value.items[0] as Pair | Ranged;
      const pos = isMap(value) ? ((first as Pair).key as Ranged).range?.[0] : value.range?.[0];
      if (pos === undefined) return;
      const child = pos - lineStart(text, pos);
      if (isSeq(value)) indentSeq ??= child > parent;
      else if (child > parent) step ??= child - parent;
    },
  });
  return { step: step ?? 2, indentSeq: indentSeq ?? true };
}

/** Rewrites only what differs between `before` (the parsed original) and `next`. */
export function editYaml(original: string, before: Raw, next: Raw): string {
  const bom = original.startsWith('\uFEFF') ? '\uFEFF' : '';
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const text = original.slice(bom.length);
  const doc = parseDocument(text, { merge: false, uniqueKeys: false });
  if (doc.errors.length > 0) throw new UnsupportedEdit(doc.errors[0].message);
  const ctx: Context = {
    text,
    edits: [],
    ...detectStyle(text, doc),
    padding: !/[[{][^\s\]}]/.test(text),
  };

  if (doc.contents === null || (isScalar(doc.contents) && doc.contents.value === null)) {
    if (Object.keys(before).length > 0) throw new UnsupportedEdit('unexpected empty document');
    insertLines(ctx, text.length, render(ctx, next));
  } else if (isMap(doc.contents) && !doc.contents.flow) {
    editMap(ctx, doc.contents, before, next);
    detachAliases(ctx, doc);
  } else {
    throw new UnsupportedEdit('root is not a block mapping');
  }

  // Inserted text is built with `\n`; match the file's line endings.
  const edits = ctx.edits.map((e) => ({ ...e, text: e.text.replace(/\r?\n/g, eol) }));
  return bom + applyTextEdits(text, edits);
}
