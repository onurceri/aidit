import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import { isConflictError } from './errors';
import { nextFocusIndex } from './focusTrap';
import { commandPreview, formatBytes } from './format';
import type { McpServer } from '../api/client';

describe('nextFocusIndex', () => {
  it('wraps both ways and enters from outside', () => {
    expect(nextFocusIndex(3, 2, false)).toBe(0);
    expect(nextFocusIndex(3, 0, true)).toBe(2);
    expect(nextFocusIndex(3, -1, false)).toBe(0);
    expect(nextFocusIndex(3, -1, true)).toBe(2);
    expect(nextFocusIndex(0, -1, false)).toBe(-1);
  });
});

describe('shared helpers', () => {
  it('tells a stale write from a duplicate name', () => {
    expect(isConflictError(new ApiError(409, 'conflict', 'File changed on disk'))).toBe(true);
    expect(isConflictError(new ApiError(409, 'conflict', 'A server "a" already exists'))).toBe(
      false,
    );
    expect(isConflictError(new ApiError(400, 'conflict', 'changed'))).toBe(false);
  });

  it('formats sizes and previews', () => {
    expect([0, 512, 2048].map(formatBytes)).toEqual(['0 B', '512 B', '2.0 KB']);
    expect(commandPreview({ command: 'abcdef' } as McpServer, 3)).toBe('abc...');
  });
});
