/**
 * Comment-preserving TOML editing. The file is split into table headers and
 * key/value statements with their source ranges; only statements and values that
 * differ from the intended object are rewritten.
 */
import { parse, stringify } from 'smol-toml';
import {
  applyTextEdits,
  deepEqual,
  deletionRange,
  detectRename,
  diffList,
  isBlankLine,
  isRecord,
  lineEnd,
  lineStart,
  UnsupportedEdit,
  type Raw,
  type TextEdit,
} from './textEdit.js';

type Path = (string | number)[];

interface Segment {
  start: number;
  end: number;
  /** Index of this key within the statement's resolved path. */
  depth: number;
}

interface Statement {
  kind: 'header' | 'kv';
  path: Path;
  segments: Segment[];
  /** Resolved path of the table the statement lives in (its own path for headers). */
  table: Path;
  start: number;
  end: number;
  valueStart: number;
  valueEnd: number;
}

// ── scanning ─────────────────────────────────────────────────────────────────

function skipSpaces(text: string, i: number): number {
  while (text[i] === ' ' || text[i] === '\t') i += 1;
  return i;
}

/** Offset just past the string that opens at `i`. */
function skipString(text: string, i: number): number {
  const quote = text[i];
  const triple = text.startsWith(quote.repeat(3), i);
  let j = i + (triple ? 3 : 1);
  while (j < text.length) {
    if (quote === '"' && text[j] === '\\') {
      j += 2;
      continue;
    }
    if (!triple && text[j] === quote) return j + 1;
    if (triple && text.startsWith(quote.repeat(3), j)) {
      // Up to two quotes may precede the closing delimiter.
      while (text[j + 3] === quote) j += 1;
      return j + 3;
    }
    j += 1;
  }
  throw new UnsupportedEdit('unterminated string');
}

function scanKey(
  text: string,
  i: number,
): { names: string[]; spans: [number, number][]; end: number } {
  const names: string[] = [];
  const spans: [number, number][] = [];
  let pos = skipSpaces(text, i);
  for (;;) {
    let end = pos;
    if (text[pos] === '"' || text[pos] === "'") end = skipString(text, pos);
    else while (end < text.length && !/[\s.=\]#]/.test(text[end])) end += 1;
    if (end === pos) throw new UnsupportedEdit('invalid key');
    const raw = text.slice(pos, end);
    names.push(raw[0] === '"' || raw[0] === "'" ? Object.keys(parse(`${raw}=0`))[0] : raw);
    spans.push([pos, end]);
    pos = skipSpaces(text, end);
    if (text[pos] !== '.') return { names, spans, end: pos };
    pos = skipSpaces(text, pos + 1);
  }
}

/** End of the value starting at `i`, excluding trailing spaces and comments. */
function scanValue(text: string, i: number): number {
  let depth = 0;
  let end = i;
  let pos = i;
  while (pos < text.length) {
    const c = text[pos];
    if (c === '"' || c === "'") {
      pos = skipString(text, pos);
      end = pos;
      continue;
    }
    if (c === '#') {
      if (depth === 0) break;
      pos = lineEnd(text, pos);
      continue;
    }
    if (c === '\n' && depth === 0) break;
    if (c === '[' || c === '{') depth += 1;
    else if (c === ']' || c === '}') depth -= 1;
    pos += 1;
    if (!/\s/.test(c)) end = pos;
  }
  return end;
}

function scan(text: string): Statement[] {
  const statements: Statement[] = [];
  const arrays = new Map<string, number>();
  let table: Path = [];

  // Inserts the current element index after every array-of-tables prefix.
  const resolve = (names: string[], base: Path): { path: Path; depths: number[] } => {
    const path: Path = [...base];
    const depths: number[] = [];
    names.forEach((name, i) => {
      depths.push(path.length);
      path.push(name);
      const count = arrays.get(JSON.stringify(path));
      if (count !== undefined && i < names.length - 1) path.push(count - 1);
    });
    return { path, depths };
  };

  let start = 0;
  while (start < text.length) {
    let pos = skipSpaces(text, start);
    if (isBlankLine(text, start) || text[pos] === '#') {
      start = lineEnd(text, start);
      continue;
    }
    const header = text[pos] === '[';
    const array = header && text[pos + 1] === '[';
    if (header) pos += array ? 2 : 1;
    const key = scanKey(text, pos);
    const { path, depths } = resolve(key.names, header ? [] : table);
    const segments = key.spans.map(([s, e], i) => ({ start: s, end: e, depth: depths[i] }));
    let valueStart = 0;
    let valueEnd = 0;
    let end: number;
    if (header) {
      if (array) {
        const id = JSON.stringify(path);
        const index = arrays.get(id) ?? 0;
        arrays.set(id, index + 1);
        path.push(index);
      }
      table = path;
      end = lineEnd(text, key.end);
    } else {
      if (text[key.end] !== '=') throw new UnsupportedEdit('expected "="');
      valueStart = skipSpaces(text, key.end + 1);
      valueEnd = scanValue(text, valueStart);
      end = lineEnd(text, valueEnd);
    }
    statements.push({
      kind: header ? 'header' : 'kv',
      path,
      segments,
      table,
      start,
      end,
      valueStart,
      valueEnd,
    });
    start = end;
  }
  return statements;
}

// ── rendering ────────────────────────────────────────────────────────────────

function formatKey(key: string | number): string {
  const name = String(key);
  return /^[A-Za-z0-9_-]+$/.test(name) ? name : formatString(name);
}

function formatString(value: string, literal = false): string {
  // eslint-disable-next-line no-control-regex
  if (literal && !/['\u0000-\u0008\u000a-\u001f\u007f]/.test(value)) return `'${value}'`;
  return JSON.stringify(value).replace(/\u007f/g, '\\u007f');
}

function formatValue(value: unknown, literal = false): string {
  if (typeof value === 'string') return formatString(value, literal);
  if (Array.isArray(value)) return `[${value.map((v) => formatValue(v, literal)).join(', ')}]`;
  if (isRecord(value)) {
    const body = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${formatKey(k)} = ${formatValue(v, literal)}`);
    return body.length > 0 ? `{ ${body.join(', ')} }` : '{}';
  }
  return stringify({ v: value }).trim().slice('v = '.length);
}

/** Renders a replacement value in the style of the text it replaces. */
function restyle(previous: string, value: unknown): string {
  const literal = /(^|[[{=,]\s*)'(?!'')/.test(previous);
  if (Array.isArray(value) && value.length > 0 && previous.startsWith('[') && /\n/.test(previous)) {
    const indent = previous.match(/\n([ \t]*)\S/)?.[1] || '  ';
    const items = value.map((v) => `${indent}${formatValue(v, literal)},`);
    return `[\n${items.join('\n')}\n]`;
  }
  return formatValue(value, literal);
}

function renderTables(path: string[], value: Raw, inline: boolean, array = false): string[] {
  const own: string[] = [];
  const nested: string[] = [];
  for (const [key, child] of Object.entries(value)) {
    if (child === undefined) continue;
    // Direct children of a collection (server entries) are always tables.
    const collection = path.length === 1 && !array;
    if (isRecord(child) && (collection || (!inline && Object.keys(child).length > 0))) {
      nested.push(...renderTables([...path, key], child, inline));
    } else own.push(`${formatKey(key)} = ${formatValue(child)}`);
  }
  if (own.length === 0 && nested.length > 0 && !array) return nested;
  const name = path.map(formatKey).join('.');
  const header = array ? `[[${name}]]` : `[${name}]`;
  return [[header, ...own].join('\n'), ...nested];
}

// ── editing ──────────────────────────────────────────────────────────────────

const startsWith = (path: Path, prefix: Path): boolean =>
  prefix.length <= path.length && prefix.every((part, i) => path[i] === part);

const samePath = (a: Path, b: Path): boolean => a.length === b.length && startsWith(a, b);

class Editor {
  private readonly statements: Statement[];
  private readonly values: TextEdit[] = [];
  private readonly removed = new Set<Statement>();
  private readonly lines = new Map<number, string[]>();
  private readonly tables = new Map<number, string[]>();
  private readonly newHeaders = new Map<string, { pos: number; block: string[] }>();
  private readonly inline: boolean;

  constructor(private readonly text: string) {
    this.statements = scan(text);
    // Follow the file's habit for nested tables such as `env`.
    this.inline = this.statements.some(
      (s) => s.kind === 'kv' && s.path.length >= 3 && text[s.valueStart] === '{',
    );
  }

  private under(path: Path): Statement[] {
    return this.statements.filter((s) => startsWith(s.path, path));
  }

  private push(map: Map<number, string[]>, pos: number, block: string): void {
    map.set(pos, [...(map.get(pos) ?? []), block]);
  }

  private remove(path: Path): void {
    for (const statement of this.under(path)) this.removed.add(statement);
  }

  /** Where the comment block belonging to the statement at `pos` begins. */
  private beforeComments(pos: number): number {
    let from = pos;
    while (from > 0) {
      const prev = lineStart(this.text, from - 1);
      if (!this.text.slice(prev, from).trim().startsWith('#')) break;
      from = prev;
    }
    return from;
  }

  /** Where a new table goes after `last`: before the next statement's own comments. */
  private afterSection(last: Statement | undefined): number {
    if (!last) return this.text.length;
    const rest = this.statements.slice(this.statements.indexOf(last) + 1);
    // Never split a section: its remaining keys must stay above the new header.
    const next = rest.findIndex((s) => s.kind === 'header');
    if (next < 0) return this.text.length;
    const floor = next > 0 ? rest[next - 1].end : last.end;
    let pos = rest[next].start;
    while (pos > floor) {
      const prev = lineStart(this.text, pos - 1);
      if (this.text.slice(prev, pos).trim() === '') return pos;
      pos = prev;
    }
    return floor;
  }

  diffRecord(path: Path, before: Raw, next: Raw): void {
    for (const key of Object.keys(before)) {
      if (next[key] === undefined) this.remove([...path, key]);
      else this.diffValue([...path, key], before[key], next[key]);
    }
    for (const [key, value] of Object.entries(next)) {
      if (!Object.prototype.hasOwnProperty.call(before, key) && value !== undefined) {
        this.add(path, key, value);
      }
    }
  }

  private diffValue(path: Path, before: unknown, next: unknown): void {
    if (deepEqual(before, next)) return;
    const key = path[path.length - 1];
    const parent = path.slice(0, -1);
    const exact = this.statements.find((s) => s.kind === 'kv' && samePath(s.path, path));
    if (exact) {
      const emptied =
        path.length === 1 &&
        typeof before === 'object' &&
        before !== null &&
        Object.keys(before).length === 0 &&
        (isRecord(next) || (Array.isArray(next) && next.every(isRecord)));
      if (emptied) {
        // `mcp_servers = {}` / `[]` can't be extended by tables; replace it.
        this.removed.add(exact);
        this.add(parent, key, next);
        return;
      }
      const previous = this.text.slice(exact.valueStart, exact.valueEnd);
      this.values.push({
        start: exact.valueStart,
        end: exact.valueEnd,
        text: restyle(previous, next),
      });
      return;
    }
    const header = this.statements.some((s) => s.kind === 'header' && samePath(s.path, path));
    if (isRecord(before) && isRecord(next)) {
      if (Object.keys(next).length === 0 && !header) {
        this.remove(path);
        const block = `[${path.map(formatKey).join('.')}]`;
        this.push(this.tables, this.afterSection(this.under(path).at(-1)), block);
      } else this.diffRecord(path, before, next);
    } else if (Array.isArray(before) && Array.isArray(next)) {
      this.diffArray(path, before, next);
    } else {
      this.remove(path);
      this.add(parent, key, next);
    }
  }

  /** Arrays of tables, e.g. `[[mcp_servers]]`. */
  private diffArray(path: Path, before: unknown[], next: unknown[]): void {
    if (next.length === 0) {
      this.remove(path);
      this.add(path.slice(0, -1), path[path.length - 1], next);
      return;
    }
    const diff = diffList(before, next);
    for (const [i, j] of diff.modified) this.diffValue([...path, i], before[i], next[j]);
    for (const i of diff.removed) this.remove([...path, i]);
    for (const { at, index } of diff.inserted) {
      const value = next[index];
      if (at !== before.length || !isRecord(value)) throw new UnsupportedEdit('array insert');
      const blocks = renderTables(path.map(String), value, this.inline, true);
      this.push(this.tables, this.afterSection(this.under(path).at(-1)), blocks.join('\n\n'));
    }
  }

  private add(parent: Path, key: string | number, value: unknown): void {
    const path = [...parent, key];
    const names = path.map(String);
    if (path.length === 1 && Array.isArray(value) && value.length > 0 && value.every(isRecord)) {
      const blocks = value.flatMap((v) => renderTables(names, v as Raw, this.inline, true));
      this.push(this.tables, this.text.length, blocks.join('\n\n'));
      return;
    }
    if (path.length <= 2 && isRecord(value) && path.every((p) => typeof p === 'string')) {
      const blocks = renderTables(names, value, this.inline);
      this.push(this.tables, this.afterSection(this.under([path[0]]).at(-1)), blocks.join('\n\n'));
      return;
    }

    const line = (keys: Path): string => `${keys.map(formatKey).join('.')} = ${formatValue(value)}`;
    const header = this.statements.find((s) => s.kind === 'header' && samePath(s.path, parent));
    if (header || parent.length === 0) {
      const own = this.statements.filter((s) => s.kind === 'kv' && samePath(s.table, parent));
      const last = own.at(-1) ?? header;
      const first = this.statements[0];
      const pos = last ? last.end : first ? this.beforeComments(first.start) : this.text.length;
      this.push(this.lines, pos, line([key]));
      return;
    }
    const dotted = this.statements
      .filter(
        (s) => s.kind === 'kv' && startsWith(s.path, parent) && parent.length > s.table.length,
      )
      .at(-1);
    if (dotted) {
      this.push(this.lines, dotted.end, line(path.slice(dotted.table.length)));
      return;
    }
    // The table only exists through its subtables; give it a header of its own.
    const first = this.under(parent)[0];
    if (!first || parent.some((p) => typeof p !== 'string')) {
      throw new UnsupportedEdit('no place for the new key');
    }
    const id = JSON.stringify(parent);
    const entry = this.newHeaders.get(id) ?? {
      pos: this.beforeComments(first.start),
      block: [`[${parent.map(formatKey).join('.')}]`],
    };
    entry.block.push(line([key]));
    this.newHeaders.set(id, entry);
  }

  result(eol: string): string {
    const edits: TextEdit[] = [...this.values];

    // Adjacent removed statements take the comments between them along. New text ends the
    // range: it goes between a table's old keys and its removed subtables.
    let range: [number, number] | null = null;
    for (const statement of [...this.statements, null]) {
      if (statement && this.removed.has(statement)) {
        range = [range ? range[0] : statement.start, statement.end];
        if (this.lines.has(statement.end)) {
          edits.push({ start: range[0], end: range[1], text: '' });
          range = null;
        }
      } else if (range) {
        edits.push(deletionRange(this.text, range[0], range[1]));
        range = null;
      }
    }

    for (const { pos, block } of this.newHeaders.values()) {
      this.push(this.tables, pos, block.join('\n'));
    }
    const positions = new Set([...this.lines.keys(), ...this.tables.keys()]);
    for (const pos of positions) {
      let text = (this.lines.get(pos) ?? []).map((l) => `${l}\n`).join('');
      const tables = this.tables.get(pos);
      const atLineStart = pos === 0 || this.text[pos - 1] === '\n';
      if (tables) {
        const blankBefore =
          pos === 0 || (atLineStart && isBlankLine(this.text, lineStart(this.text, pos - 1)));
        if (text || !blankBefore) text += '\n';
        text += `${tables.join('\n\n')}\n`;
        if (pos < this.text.length && !isBlankLine(this.text, pos)) text += '\n';
      }
      edits.push({ start: pos, end: pos, text: atLineStart ? text : `\n${text}` });
    }

    return applyTextEdits(
      this.text,
      edits.map((e) => ({ ...e, text: e.text.replace(/\r?\n/g, eol) })),
    );
  }
}

/** Renames a `[collection.entry]` key everywhere it is spelled out. */
function renameEntries(text: string, before: Raw, next: Raw): { text: string; before: Raw } {
  let output = text;
  const renamed: Raw = { ...before };
  for (const [collection, entries] of Object.entries(before)) {
    const target = next[collection];
    if (!isRecord(entries) || !isRecord(target)) continue;
    const rename = detectRename(entries, target);
    if (!rename) continue;
    const [from, to] = rename;
    const edits = scan(output)
      .filter((s) => startsWith(s.path, [collection, from]))
      .flatMap((s) => s.segments.filter((segment) => segment.depth === 1))
      .map(({ start, end }) => ({ start, end, text: formatKey(to) }));
    if (edits.length === 0) continue;
    output = applyTextEdits(output, edits);
    renamed[collection] = Object.fromEntries(
      Object.entries(entries).map(([k, v]) => [k === from ? to : k, v]),
    );
  }
  return { text: output, before: renamed };
}

/** Rewrites only what differs between `before` (the parsed original) and `next`. */
export function editToml(original: string, before: Raw, next: Raw): string {
  const bom = original.startsWith('\uFEFF') ? '\uFEFF' : '';
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const renamed = renameEntries(original.slice(bom.length), before, next);
  const editor = new Editor(renamed.text);
  editor.diffRecord([], renamed.before, next);
  return bom + editor.result(eol);
}
