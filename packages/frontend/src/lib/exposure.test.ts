import { describe, expect, it } from 'vitest';
import type { ScanResult } from '../api/client';
import {
  buildExposureReport,
  checkServer,
  copiedExposureFields,
  maskSecrets,
  secretReferenceFields,
} from './exposure';

const CANARY = 'CANARY7f3a9b2c4d';
const TOKEN = `sk-${CANARY}xyz123`;
const fields = (server: Parameters<typeof checkServer>[0]) =>
  checkServer(server).exposures.map((e) => `${e.field}: ${e.reason}`);

describe('checkServer', () => {
  it('names plain values in env, headers and URL parameters', () => {
    expect(
      fields({
        env: { OPENAI_API_KEY: CANARY, NOTE: `use ${TOKEN}`, DB: `postgres://u:${CANARY}@h/d` },
        headers: { Authorization: `Bearer ${CANARY}`, 'X-Team': 'web' },
        url: `https://u:${CANARY}@x.dev/mcp?api_key=${CANARY}&page=2#token=${CANARY}`,
      }),
    ).toEqual([
      'env OPENAI_API_KEY: name',
      'env NOTE: value',
      'env DB: value',
      'header Authorization: name',
      'URL parameter api_key: address',
      'URL parameter token: address',
      'URL login or path: address',
    ]);
  });

  it.each([
    '${API_KEY}',
    '$API_KEY',
    '${env:API_KEY}',
    '${input:api-key}',
    '{env:API_KEY}',
    '{file:~/.keys/api}',
    '${API_KEY:-}',
    'Bearer ${API_KEY}',
  ])('counts %s as a reference, not as a key', (value) => {
    expect(checkServer({ env: { API_KEY: value } })).toEqual({ exposures: [], references: 1 });
  });

  it.each(['secret://API_KEY', 'Bearer secret://team/API_KEY'])('does not count %s', (value) => {
    expect(checkServer({ env: { API_KEY: value } })).toEqual({ exposures: [], references: 0 });
  });

  it('keeps references in addresses apart from keys', () => {
    for (const value of ['${KEY}', 'secret://KEY', 'secret%3A%2F%2FKEY', '{env:KEY}']) {
      expect(fields({ url: `https://x.dev/mcp?key=${value}` })).toEqual([]);
    }
  });

  it('still reports a key that hides behind a reference', () => {
    expect(fields({ env: { API_KEY: `secret://${TOKEN}` } })).toHaveLength(1);
    expect(fields({ env: { API_KEY: `\${KEY:-${CANARY}}` } })).toHaveLength(1);
    expect(fields({ env: { API_KEY: `\${KEY}${CANARY}` } })).toHaveLength(1);
  });

  it.each([
    ['API_KEY', ''],
    ['API_KEY', '   '],
    ['API_KEY', '<your key>'],
    ['PATH', '/usr/bin:/bin'],
    ['MONKEY', 'banana'],
    ['KEY_PATH', '/keys/id'],
    ['PRIVATE_KEY_PATH', '/srv/keys/id'],
    ['GOOGLE_APPLICATION_CREDENTIALS', '/srv/account.json'],
    ['SSH_KEY', '~/.ssh/id_ed25519'],
    ['MAX_TOKENS', '4096'],
    ['USE_AUTH', 'true'],
    ['TOKEN_URL', 'https://x.dev/oauth/token'],
  ])('leaves %s=%s alone', (name, value) => {
    expect(checkServer({ env: { [name]: value } })).toEqual({ exposures: [], references: 0 });
  });

  it.each([
    ['PASSWORD', '123456'],
    ['API_KEY', '/aB3dE/fGh1jKlMnOpQ+rS'],
    ['TOKEN_URL', `https://x.dev/?token=${CANARY}`],
    ['API_TOKEN', `https://${CANARY}`],
  ])('does not take the value of %s for a harmless one', (name, value) => {
    expect(fields({ env: { [name]: value } })).toHaveLength(1);
  });
});

it('names the argument that a copy would carry along', () => {
  expect(copiedExposureFields({ args: ['-y', '--token', CANARY], env: { A_KEY: CANARY } })).toEqual(
    ['env A_KEY', 'argument 3'],
  );
  expect(copiedExposureFields({ args: ['--token', '${TOKEN}'] })).toEqual([]);
});

it('names the fields with a secret:// reference, not the reference', () => {
  expect(
    secretReferenceFields({
      env: { A_KEY: 'secret://team/A', B_KEY: '${B}' },
      headers: { Authorization: 'Bearer secret://C' },
      url: 'https://x.dev?key=secret%3A%2F%2FD',
      args: ['-y', '--token=secret://E'],
    }),
  ).toEqual(['env A_KEY', 'header Authorization', 'URL', 'argument 2']);
});

it('never puts a value into the report, even when it was pasted as a name', () => {
  const config = (path: string, extra: object) => ({
    pathEntryId: path,
    absolutePath: path,
    scope: 'global',
    parseError: null,
    mcpServers: [],
    ...extra,
  });
  const scan = {
    agents: [
      {
        label: 'Cursor',
        configs: [
          config('/a.json', {
            mcpServers: [
              {
                name: TOKEN,
                env: { [TOKEN]: TOKEN, API_KEY: CANARY },
                url: `https://x.dev/${TOKEN}?${TOKEN}&${TOKEN}=${TOKEN}`,
              },
              { name: 'ok', env: { API_KEY: 'secret://API_KEY' } },
            ],
          }),
          config('/broken.json', { parseError: `Unexpected ${CANARY}` }),
        ],
      },
    ],
    projectConfigs: [],
  } as unknown as ScanResult;
  const report = buildExposureReport(scan);
  expect(report.findings.length).toBeGreaterThanOrEqual(4);
  expect(report).toMatchObject({
    serverCount: 2,
    references: 0,
    secretReferences: [{ agent: 'Cursor', server: 'ok', fields: ['env API_KEY'] }],
    uncheckedPaths: ['/broken.json'],
  });
  expect(JSON.stringify(report)).not.toContain('CANARY');
});

describe('maskSecrets', () => {
  it('covers keys wherever a config format keeps them', () => {
    const masked = JSON.stringify(
      maskSecrets({
        command: ['npx', '--token', CANARY, `--api-key=${CANARY}`],
        args: ['-e', `API_KEY=${CANARY}`, `https://x.dev?key=${CANARY}`],
        env: { API_KEY: CANARY, NOTE: `x ${TOKEN}`, PASSPHRASE: CANARY },
        requestOptions: { headers: { Authorization: `Bearer ${CANARY}` } },
        url: `https://u:${CANARY}@x.dev/mcp?token=${CANARY}&page=2`,
        oauth: { clientSecret: CANARY },
      }),
    );
    expect(masked).not.toContain('CANARY');
    expect(masked).toContain('x.dev/mcp');
    expect(masked).toContain('page=2');
  });

  it('shows references and ordinary settings as they are', () => {
    const entry = {
      command: 'npx',
      args: ['-y', 'server', '--token', '${TOKEN}'],
      env: { API_KEY: 'secret://API_KEY', REGION: 'eu', KEY_PATH: '/k' },
      url: 'https://x.dev/mcp?key={env:KEY}',
      enabled: true,
    };
    expect(maskSecrets(entry)).toEqual(entry);
  });
});
