import { describe, expect, it } from 'vitest';
import { incomingPaths } from './pathImport';

describe('incomingPaths', () => {
  it('lists only what would be added', () => {
    const file = {
      entries: [
        { id: 'new', path: '/tmp/a.json', type: 'mcp-config', source: 'user' },
        { id: 'known', path: '/tmp/b.json', type: 'mcp-config', source: 'user' },
        { id: 'shipped', path: '/tmp/c.json', type: 'mcp-config', source: 'builtin' },
      ],
    };
    expect(incomingPaths(file, new Set(['known']))).toEqual([
      { id: 'new', path: '/tmp/a.json', type: 'mcp-config' },
    ]);
  });

  it('rejects a file without entries', () => {
    expect(() => incomingPaths({}, new Set())).toThrow('entries');
  });
});
