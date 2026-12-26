import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';

// Env (AIDIT_DATA_DIR, AIDIT_DB_PATH) is set by src/test/setup.ts before any import.
const { createServer } = await import('./server.js');
const { errorHandler } = await import('./errorHandlers.js');

const servers: http.Server[] = [];
let dist: string;

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function call(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const text = await res.text();
  expect(res.headers.get('content-type')).toContain('application/json');
  expect(text).not.toMatch(/node_modules|\.[jt]s:\d+|<html/);
  return { status: res.status, body: JSON.parse(text) as Record<string, unknown> };
}

function post(body: string, headers: Record<string, string> = {}): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body };
}

describe('API errors', () => {
  let base: string;

  beforeAll(async () => {
    dist = mkdtempSync(join(tmpdir(), 'aidit-dist-'));
    writeFileSync(join(dist, 'index.html'), '<html></html>');
    base = await listen(createServer({ frontendDistPath: dist }).httpServer);
  });

  afterAll(async () => {
    await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
    rmSync(dist, { recursive: true, force: true });
  });

  it.each([
    ['invalid JSON', post('{"a":'), 400, 'invalid_json'],
    ['a body over the limit', post(`"${'a'.repeat(6 * 1024 * 1024)}"`), 413, 'payload_too_large'],
    [
      'an unsupported charset',
      post('{}', { 'Content-Type': 'application/json; charset=latin1' }),
      415,
      'unsupported_media_type',
    ],
    [
      'an unsupported encoding',
      post('{}', { 'Content-Encoding': 'compress' }),
      415,
      'unsupported_media_type',
    ],
    ['a corrupt gzip body', post('nope', { 'Content-Encoding': 'gzip' }), 400, 'bad_request'],
  ])('answers %s with JSON', async (_name, init, status, error) => {
    const res = await call(`${base}/api/paths/test`, init);
    expect(res).toMatchObject({ status, body: { error } });
    expect(res.body.message).toBeTruthy();
  });

  it('answers a malformed URI with JSON', async () => {
    for (const path of ['/api/backups/%E0%A4%A', '/%E0%A4%A']) {
      expect(await call(`${base}${path}`)).toMatchObject({
        status: 400,
        body: { error: 'invalid_uri' },
      });
    }
  });

  it('returns a JSON 404 for unknown API routes', async () => {
    for (const [path, method] of [
      ['/api', 'GET'],
      ['/api/nope', 'GET'],
      ['/api/scan/nope/deeper', 'DELETE'],
    ]) {
      expect(await call(`${base}${path}`, { method })).toMatchObject({
        status: 404,
        body: { error: 'not_found' },
      });
    }
  });

  it('hides unexpected errors and logs them', async () => {
    const app = express();
    app.get('/boom', () => {
      throw new Error('secret detail in /home/someone/file.ts');
    });
    app.use(errorHandler);
    const url = await listen(http.createServer(app));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await call(`${url}/boom`);

    expect(res).toEqual({
      status: 500,
      body: { error: 'internal_error', message: 'Internal server error' },
    });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});

describe('production routing', () => {
  let base: string;
  let root: string;

  beforeAll(async () => {
    // `npx aidit` runs from ~/.npm/_npx, so the dashboard must load from under a dot folder.
    root = mkdtempSync(join(tmpdir(), 'aidit-dot-'));
    const hidden = join(root, '.npm', 'dist');
    mkdirSync(hidden, { recursive: true });
    writeFileSync(join(hidden, 'index.html'), '<html></html>');
    base = await listen(createServer({ frontendDistPath: hidden }).httpServer);
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it.each(['/', '/mcp/claude-code', '/settings/paths'])('serves the app at %s', async (path) => {
    const res = await fetch(`${base}${path}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<html>');
  });

  it.each([
    ['PUT', '/api/settings'],
    ['PUT', '/api/paths'],
    ['POST', '/api/paths/test'],
    ['POST', '/api/paths/import'],
    ['POST', '/api/diagnostics/readiness'],
  ])('rejects %s %s without a body as a client error', async (method, path) => {
    const res = await fetch(`${base}${path}`, {
      method,
    });
    expect(res.status).toBe(400);
  });
});
