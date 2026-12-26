/**
 * Finds MCP settings that may hold a key in plain text. The rules are the ones profiles are
 * redacted with. Results name fields and never contain a value or any part of one.
 */
import type { ConfigResult, ScanResult } from '../api/client';
import {
  hasSecretReference,
  hasTokenShape,
  isReferenceOnly,
  isSensitiveKey,
  redactArgs,
  redactParams,
  redactStringValue,
  redactUrl,
} from './profile';

export type ExposureReason = 'name' | 'value' | 'address';

export interface Exposure {
  /** For example `env OPENAI_API_KEY`. */
  field: string;
  reason: ExposureReason;
}

export interface ServerFields {
  env?: Record<string, string>;
  headers?: Record<string, string>;
  url?: string;
}

export const REASON_TEXT: Record<ExposureReason, string> = {
  name: 'The name suggests a credential, and the value is plain text.',
  value: 'The value is written like a known kind of key, or contains a login.',
  address: 'This part of the address usually carries a credential.',
};

/** `{env:NAME}` and `${NAME:-}` count as references next to `${NAME}` and `secret://NAME`. */
function normalizeReferences(value: string): string {
  const reference = (match: string) => (hasTokenShape(match) ? match : '${REFERENCE}');
  return value
    .replace(/\$?\{(?:env|file|input):[^{}\s]+\}/g, reference)
    .replace(/\$\{[A-Za-z_]\w*:-\}/g, reference);
}

/** Settings around a credential that are not one: a switch, a limit, a file or an address. */
function isHarmless(name: string, value: string): boolean {
  if (/^(?:true|false|yes|no|on|off|none|null)$/i.test(value) || /^<[^<>]+>$/.test(value)) {
    return true;
  }
  if (/^\d+$/.test(value)) return /tokens|max|min|limit|count|ttl|timeout|expir|age/i.test(name);
  if (hasTokenShape(value)) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(value)) {
    return /(?:url|uri|endpoint|host|server)$/i.test(name) && redactUrl(value) === value;
  }
  const isPath = /^(?:~|\.{1,2})?[\\/][^\s]/.test(value) || /^[A-Za-z]:[\\/]/.test(value);
  return (
    isPath &&
    (/(?:path|file|dir)$/i.test(name) ||
      /^(?:~|\.)|^[A-Za-z]:|\.[A-Za-z]{2,5}$/.test(value) ||
      /^\/(?:Users|home|root|etc|var|opt|usr|tmp|run|mnt|private|Library)\//.test(value))
  );
}

function checkValue(name: string, raw: string): ExposureReason | 'reference' | null {
  const value = normalizeReferences(raw).trim();
  if (!value) return null;
  const sensitive = isSensitiveKey(name);
  if (isReferenceOnly(value)) return sensitive ? 'reference' : null;
  if (sensitive && !isHarmless(name, value)) return 'name';
  return redactStringValue(value, '').changed ? 'value' : null;
}

/** A name can itself be a pasted key. */
const safeName = (name: string) =>
  hasTokenShape(name) || name.length > 80 ? '(name hidden)' : name;

function checkUrl(raw: string): Exposure[] {
  const url = normalizeReferences(raw.trim());
  if (redactUrl(url) === url) return [];
  const [, base, query = '', hash = ''] = /^([^?#]*)(\?[^#]*)?(#[\s\S]*)?$/.exec(url) ?? ['', url];
  const found: Exposure[] = [];
  for (const pair of [query, hash].flatMap((part) => part.slice(1).split('&'))) {
    if (!pair || redactParams(pair) === pair) continue;
    const name = pair.includes('=') ? pair.slice(0, pair.indexOf('=')) : '';
    found.push({
      field: name ? `URL parameter ${safeName(name)}` : 'URL parameter',
      reason: 'address',
    });
  }
  if (redactUrl(base) !== base || found.length === 0) {
    found.push({ field: 'URL login or path', reason: 'address' });
  }
  return found;
}

export function checkServer(server: ServerFields): { exposures: Exposure[]; references: number } {
  const exposures: Exposure[] = [];
  let references = 0;
  const check = (kind: string, values: Record<string, string> | undefined) => {
    for (const [name, value] of Object.entries(values ?? {})) {
      const result = checkValue(name, String(value ?? ''));
      if (result === 'reference') references += hasSecretReference(String(value)) ? 0 : 1;
      else if (result) exposures.push({ field: `${kind} ${safeName(name)}`, reason: result });
    }
  };
  check('env', server.env);
  check('header', server.headers);
  if (server.url) exposures.push(...checkUrl(server.url));
  return { exposures, references };
}

/** What a copy carries along. Unlike the report, this includes command arguments. */
export function copiedExposureFields(server: ServerFields & { args?: string[] }): string[] {
  const { changedIndexes } = redactArgs((server.args ?? []).map(normalizeReferences));
  return [
    ...checkServer(server).exposures.map((exposure) => exposure.field),
    ...changedIndexes.map((index) => `argument ${index + 1}`),
  ];
}

/** Fields with a `secret://` reference. aidit knows the notation and nothing about the key. */
export function secretReferenceFields(server: ServerFields & { args?: string[] }): string[] {
  const named = (kind: string, values: Record<string, string> | undefined) =>
    Object.entries(values ?? {})
      .filter(([, value]) => hasSecretReference(String(value ?? '')))
      .map(([name]) => `${kind} ${safeName(name)}`);
  return [
    ...named('env', server.env),
    ...named('header', server.headers),
    ...(server.url && hasSecretReference(server.url) ? ['URL'] : []),
    ...(server.args ?? []).flatMap((arg, i) =>
      hasSecretReference(arg) ? [`argument ${i + 1}`] : [],
    ),
  ];
}

export interface SecretReferences {
  key: string;
  agent: string;
  server: string;
  fields: string[];
  path: string;
}

export interface ExposureFinding extends Exposure {
  key: string;
  agent: string;
  server: string;
  scope: 'global' | 'project';
  path: string;
}

export interface ExposureReport {
  findings: ExposureFinding[];
  serverCount: number;
  /** Fields with a reference other than `secret://`, such as `${NAME}`. */
  references: number;
  secretReferences: SecretReferences[];
  /** Files that could not be parsed, so nothing in them was checked. */
  uncheckedPaths: string[];
}

export function buildExposureReport(scan: ScanResult): ExposureReport {
  const report: ExposureReport = {
    findings: [],
    serverCount: 0,
    references: 0,
    secretReferences: [],
    uncheckedPaths: [],
  };
  const seen = new Set<string>();
  const add = (config: ConfigResult, agent: string) => {
    const file = `${config.pathEntryId}::${config.absolutePath}`;
    if (seen.has(file)) return;
    seen.add(file);
    if (config.parseError) report.uncheckedPaths.push(config.absolutePath);
    for (const server of config.mcpServers) {
      const { exposures, references } = checkServer(server);
      report.serverCount += 1;
      report.references += references;
      const fields = secretReferenceFields(server);
      if (fields.length > 0) {
        report.secretReferences.push({
          key: String(report.secretReferences.length),
          agent,
          server: safeName(server.name),
          fields,
          path: config.absolutePath,
        });
      }
      exposures.forEach((exposure) =>
        report.findings.push({
          ...exposure,
          key: String(report.findings.length),
          agent,
          server: safeName(server.name),
          scope: config.scope,
          path: config.absolutePath,
        }),
      );
    }
  };
  for (const agent of scan.agents) agent.configs.forEach((config) => add(config, agent.label));
  scan.projectConfigs.forEach((config) => add(config, 'Project config'));
  return report;
}

const MASK = '••••••';
const MASKED_KEY_RE = /(passphrase|bearer|session)/i;

function maskString(value: string, key: string): string {
  const normalized = normalizeReferences(value);
  if (!value.trim() || isReferenceOnly(normalized)) return value;
  if (isSensitiveKey(key) || MASKED_KEY_RE.test(key)) return MASK;
  const url = redactUrl(value);
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\/\S+$/.test(value) && redactUrl(normalized) !== normalized) {
    return url.replaceAll('REDACTED', MASK);
  }
  return redactStringValue(normalized, '').changed ? MASK : value;
}

/** Copies a config entry for display, with everything that may be a credential covered. */
export function maskSecrets(value: unknown, key = ''): unknown {
  if (typeof value === 'string') return maskString(value, key);
  if (Array.isArray(value)) {
    if (value.every((item): item is string => typeof item === 'string')) {
      // The whole list matters: `--token` says what the next argument is.
      const { changedIndexes } = redactArgs(value.map(normalizeReferences));
      return value.map((item, index) =>
        changedIndexes.includes(index) ? MASK : maskString(item, key),
      );
    }
    return value.map((item) => maskSecrets(item, key));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, maskSecrets(item, name)]),
    );
  }
  return value;
}
