import { describe, expect, it } from 'vitest';
import { Redactor } from './redact.js';

describe('Redactor', () => {
  it.each([
    ['Authorization: Bearer abcdefgh12345678', 'abcdefgh12345678'],
    ['curl -H "X-Api-Key: hunter2hunter2"', 'hunter2hunter2'],
    ['export OPENAI_KEY=hunter2hunter2', 'hunter2hunter2'],
    ['"password": "short"', 'short'],
    ['run --token hunter2hunter2 now', 'hunter2hunter2'],
    ['https://me:hunter2@host.test/x', 'hunter2'],
    ['https://host.test/x?anything=hunter2#frag', 'hunter2'],
    ['use ghp_abcdefghijklmnop1234 here', 'ghp_abcdefghijklmnop1234'],
    ['-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----', 'abc'],
  ])('hides the value in %s', (text, secret) => {
    expect(new Redactor().text(text)).not.toContain(secret);
  });

  it.each([
    '# Review\n\nRead the key points, then author: Jane. See src/lib/session-store.ts',
    'API_KEY=${API_KEY}',
    'https://example.test/docs/page',
  ])('leaves %s alone', (text) => {
    expect(new Redactor().text(text)).toBe(text);
  });

  it('numbers values so a replaced one still shows', () => {
    const redactor = new Redactor();
    const [first, second, again] = ['TOKEN=aaaa', 'TOKEN=bbbb', 'TOKEN=aaaa'].map((text) =>
      redactor.text(text),
    );
    expect(first).not.toBe(second);
    expect(again).toBe(first);
  });
});
