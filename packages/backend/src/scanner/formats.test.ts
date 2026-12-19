import { describe, expect, it } from 'vitest';
import { detectFormat, parseContent, serializeContent } from './formats.js';

describe('detectFormat', () => {
  it('distinguishes strict JSON from JSONC files', () => {
    expect(detectFormat('/repo/package.json')).toBe('json');
    expect(detectFormat('/repo/opencode.jsonc')).toBe('jsonc');
    expect(detectFormat('/repo/.cursor/mcp.json')).toBe('jsonc');
    expect(detectFormat('/repo/.vscode/mcp.json')).toBe('jsonc');
    expect(detectFormat('/home/u/.config/zed/settings.json')).toBe('jsonc');
    expect(detectFormat('/home/u/.codebuddy/.mcp.json')).toBe('jsonc');
    expect(detectFormat('C:\\Users\\u\\.codebuddy\\.mcp.json')).toBe('jsonc');
    expect(detectFormat('/repo/.codebuddy/.mcp.json')).toBe('jsonc');
  });

  it('keeps strict .mcp.json files outside JSONC agents strict', () => {
    expect(detectFormat('/repo/.mcp.json')).toBe('json');
    expect(detectFormat('/repo/project/.mcp.json')).toBe('json');
    expect(detectFormat('C:\\Users\\u\\project\\.mcp.json')).toBe('json');
    expect(detectFormat('/repo/.other/.mcp.json')).toBe('json');
  });
});

describe('parseContent JSON vs JSONC', () => {
  it('rejects comments and trailing commas in strict JSON', () => {
    expect(parseContent('{\n  // comment\n  "a": 1\n}', 'json').error).toMatch(/Invalid JSON/);
    expect(parseContent('{ "a": 1, }', 'json').error).toMatch(/Invalid JSON/);
  });

  it('accepts comments and trailing commas in JSONC', () => {
    const { parsed, error } = parseContent(
      '{\n  // comment\n  "mcpServers": { "a": { "command": "a", }, },\n}',
      'jsonc',
    );
    expect(error).toBeNull();
    expect(parsed).toEqual({ mcpServers: { a: { command: 'a' } } });
  });

  it('rejects null, array and primitive roots', () => {
    for (const format of ['json', 'jsonc'] as const) {
      expect(parseContent('null', format).error).toMatch(/object at the top level/);
      expect(parseContent('[]', format).error).toMatch(/object at the top level/);
      expect(parseContent('"hello"', format).error).toMatch(/object at the top level/);
    }
    expect(parseContent('null', 'yaml').error).toMatch(/object at the top level/);
    expect(parseContent('~', 'yaml').error).toMatch(/object at the top level/);
    expect(parseContent('- a\n- b', 'yaml').error).toMatch(/object at the top level/);
  });

  it('keeps empty and comment-only configs usable', () => {
    expect(parseContent('', 'json')).toEqual({ parsed: {}, error: null });
    expect(parseContent('// only a comment', 'jsonc')).toEqual({ parsed: {}, error: null });
    expect(parseContent('# only a comment', 'yaml')).toEqual({ parsed: {}, error: null });
  });

  it('re-emits strict JSON without JSONC-only syntax', () => {
    const next = serializeContent('{"a":1}', { a: 1, b: { command: 'x' } }, 'json', [['b']]);
    expect(next).not.toContain('//');
    expect(parseContent(next, 'json')).toEqual({
      parsed: { a: 1, b: { command: 'x' } },
      error: null,
    });
  });

  it('preserves comments in structured JSONC edits', () => {
    const original = [
      '{',
      '  // CodeBuddy server config',
      '  "mcpServers": {',
      '    // existing server',
      '    "old": { "command": "old" }',
      '  }',
      '}',
      '',
    ].join('\n');
    const next = {
      mcpServers: {
        old: { command: 'old' },
        added: { command: 'added' },
      },
    };
    const serialized = serializeContent(original, next, 'jsonc', [['mcpServers', 'added']]);
    expect(serialized).toContain('// CodeBuddy server config');
    expect(serialized).toContain('// existing server');
    expect(parseContent(serialized, 'jsonc')).toEqual({ parsed: next, error: null });
  });
});
