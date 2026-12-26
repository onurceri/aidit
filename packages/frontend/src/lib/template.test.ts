import { describe, expect, it } from 'vitest';
import { fillParts, fillTemplate, missingVariables, templateVariables } from './template';

const TEXT = '{{branch}} dalını {{focus}} açısından incele. Sonuçta {{branch}} adını belirt.';
const VALUES = { branch: 'feature/payments', focus: 'hata yönetimi' };

describe('templates', () => {
  it('asks for a repeated name once and fills every place', () => {
    expect(templateVariables(TEXT)).toEqual(['branch', 'focus']);
    expect(fillTemplate(TEXT, VALUES)).toBe(
      'feature/payments dalını hata yönetimi açısından incele. Sonuçta feature/payments adını belirt.',
    );
  });

  it('does not read a value as a template or as a replacement pattern', () => {
    expect(fillTemplate('{{a}} {{b}}', { a: '{{b}} $& $1', b: 'B' })).toBe('{{b}} $& $1 B');
  });

  it('treats blank values as missing', () => {
    expect(missingVariables(TEXT, { ...VALUES, focus: '  ' })).toEqual(['focus']);
    expect(missingVariables(TEXT, VALUES)).toEqual([]);
  });

  it('marks only the typed values', () => {
    const marked = fillParts('Use {{language}} for {{ task }}.', { language: 'Go' });
    expect(marked.filter((part) => part.filled).map((part) => part.text)).toEqual(['Go']);
    expect(marked.map((part) => part.text).join('')).toBe('Use Go for {{ task }}.');
    expect(fillTemplate('{{constructor}}', {})).toBe('{{constructor}}');
  });

  it('knows Turkish names and leaves other braces alone', () => {
    expect(templateVariables('{{ dal_adı }} {x} {{1}} {{a b}} {{}}')).toEqual(['dal_adı']);
    expect(templateVariables('{{constructor}}')).toEqual(['constructor']);
    expect(missingVariables('{{constructor}}', Object.create(null))).toEqual(['constructor']);
  });
});
