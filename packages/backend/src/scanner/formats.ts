import { extname, basename } from 'node:path';
import {
  parse as parseJsonc,
  printParseErrorCode,
  modify,
  applyEdits,
  type ParseError,
  type FormattingOptions,
} from 'jsonc-parser';
import { load as parseYaml, dump as dumpYaml } from 'js-yaml';
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import type { ConfigFormat } from './types.js';
import { deepEqual } from './textEdit.js';
import { editToml } from './tomlEdit.js';
import { editYaml } from './yamlEdit.js';

export function detectFormat(filePath: string): ConfigFormat {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.jsonc') return 'jsonc';
  if (ext === '.yaml' || ext === '.yml') return 'yaml';
  if (ext === '.toml') return 'toml';
  // VS Code-family config files allow comments even with a .json extension.
  const lower = filePath.toLowerCase().replace(/\\/g, '/');
  if (basename(filePath) === 'settings.json') return 'jsonc';
  if (/(^|\/)\.(cursor|vscode)\/mcp\.json$/.test(lower)) return 'jsonc';
  if (/(^|\/)\.codebuddy\/\.mcp\.json$/.test(lower)) return 'jsonc';
  if (/\/code\/user\/mcp\.json$/.test(lower)) return 'jsonc';
  return 'json';
}

export interface ParsedContent {
  parsed: Record<string, unknown> | null;
  error: string | null;
}

function yamlHasContent(content: string): boolean {
  return content.split(/\r?\n/).some((line) => {
    const trimmed = line.trim();
    return trimmed !== '' && !trimmed.startsWith('#') && trimmed !== '---' && trimmed !== '...';
  });
}

/** Parses config text. Empty files parse to `{}` so new entries can be added. */
export function parseContent(content: string, format: ConfigFormat): ParsedContent {
  if (content.trim() === '') return { parsed: {}, error: null };

  let value: unknown;
  try {
    if (format === 'yaml') {
      value = parseYaml(content);
    } else if (format === 'toml') {
      // smol-toml rejects a byte order mark.
      value = parseToml(content.replace(/^\uFEFF/, ''));
    } else {
      const errors: ParseError[] = [];
      const isJsonc = format === 'jsonc';
      value = parseJsonc(content, errors, {
        disallowComments: !isJsonc,
        allowTrailingComma: isJsonc,
        allowEmptyContent: true,
      });
      if (errors.length > 0) {
        const details = errors
          .map((e) => `${printParseErrorCode(e.error)} at offset ${e.offset}`)
          .join('; ');
        return { parsed: null, error: `Invalid JSON: ${details}` };
      }
    }
  } catch (err) {
    const label = format === 'yaml' ? 'YAML' : format === 'toml' ? 'TOML' : 'JSON';
    return {
      parsed: null,
      error: `Invalid ${label}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  // Comment-only YAML documents parse to null/undefined; an explicit null root is invalid.
  if (value === undefined) return { parsed: {}, error: null };
  if (value === null && format === 'yaml' && !yamlHasContent(content)) {
    return { parsed: {}, error: null };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { parsed: null, error: 'Config must be an object at the top level' };
  }
  return { parsed: value as Record<string, unknown>, error: null };
}

function detectIndent(text: string): FormattingOptions {
  const match = text.match(/^([ \t]+)\S/m);
  const indent = match?.[1] ?? '  ';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return indent.startsWith('\t')
    ? { insertSpaces: false, tabSize: 1, eol }
    : { insertSpaces: true, tabSize: indent.length, eol };
}

function reemit(next: Record<string, unknown>, format: 'yaml' | 'toml'): string {
  return format === 'yaml'
    ? dumpYaml(next, { lineWidth: -1, noRefs: true })
    : stringifyToml(next) + '\n';
}

export interface SerializedContent {
  text: string;
  /**
   * True when a YAML/TOML file could not be edited in place and was re-emitted
   * from data, losing its comments and formatting.
   */
  reemitted: boolean;
}

/** Edits YAML/TOML in place, accepting the result only if it parses back to `next`. */
function preserve(
  original: string,
  next: Record<string, unknown>,
  format: 'yaml' | 'toml',
): SerializedContent {
  if (original.trim() === '') return { text: reemit(next, format), reemitted: false };
  try {
    const before = parseContent(original, format).parsed;
    if (before) {
      if (deepEqual(before, next)) return { text: original, reemitted: false };
      const edit = format === 'yaml' ? editYaml : editToml;
      const text = edit(original, before, next);
      const check = parseContent(text, format).parsed;
      if (check && deepEqual(check, next)) return { text, reemitted: false };
    }
  } catch {
    // Any editor failure falls through to the full re-emit.
  }
  return { text: reemit(next, format), reemitted: true };
}

/**
 * Serializes `next` for a file that previously contained `original`.
 *
 * All formats are edited surgically so that comments, key order and formatting
 * outside the changed entries survive. `changedPaths` drives JSON/JSONC; YAML and
 * TOML are diffed against the original.
 */
export function serializeContentDetailed(
  original: string,
  next: Record<string, unknown>,
  format: ConfigFormat,
  changedPaths: (string | number)[][] = [],
): SerializedContent {
  if (format === 'yaml' || format === 'toml') return preserve(original, next, format);
  return { text: serializeJson(original, next, changedPaths), reemitted: false };
}

/** {@link serializeContentDetailed} without the re-emit flag. */
export function serializeContent(
  original: string,
  next: Record<string, unknown>,
  format: ConfigFormat,
  changedPaths: (string | number)[][] = [],
): string {
  return serializeContentDetailed(original, next, format, changedPaths).text;
}

function serializeJson(
  original: string,
  next: Record<string, unknown>,
  changedPaths: (string | number)[][],
): string {
  if (original.trim() === '' || changedPaths.length === 0) {
    return JSON.stringify(next, null, 2) + '\n';
  }

  const formattingOptions = detectIndent(original);
  let text = original;
  for (const path of changedPaths) {
    let value: unknown = next;
    for (const key of path) {
      value =
        value && typeof value === 'object'
          ? (value as Record<string | number, unknown>)[key]
          : undefined;
    }
    text = applyEdits(text, modify(text, path, value, { formattingOptions }));
  }
  return text;
}
