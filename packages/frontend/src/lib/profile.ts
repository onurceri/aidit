import type { McpServer, ServerInput } from '../api/client';
import { toServerInput } from '../api/client';

export const PROFILE_FORMAT = 'aidit-mcp-profile';
export const PROFILE_VERSION = 1;
const STORAGE_KEY = 'aidit.mcp-profiles.v1';

export interface ProfileServer {
  name: string;
  transport: 'stdio' | 'sse' | 'http';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled: boolean;
}

export interface McpProfile {
  format: typeof PROFILE_FORMAT;
  version: typeof PROFILE_VERSION;
  name: string;
  description?: string;
  exportedAt: string;
  servers: ProfileServer[];
}

export interface CreatedProfile {
  profile: McpProfile;
  redactedFields: string[];
}

export interface ParsedProfile {
  profile: McpProfile;
  redactedFields: string[];
  warnings: string[];
}

export interface StoredProfile {
  id: string;
  updatedAt: string;
  profile: McpProfile;
}

export interface ProfileParseFailure {
  ok: false;
  error: string;
}

export type ProfileParseResult = ({ ok: true } & ParsedProfile) | ProfileParseFailure;

const SENSITIVE_KEY_RE =
  /(token|secret|passw(or)?d|passwd|passphrase|pwd|api[_-]?key|access[_-]?key|private[_-]?key|credential|cookie|authorization)/i;
const SENSITIVE_AUTH_RE = /(^|[_\-.])auth($|[_\-.])/i;
/**
 * Names such as OPENAI_KEY, GITHUB_PAT, BEARER or X-Session-Id. Matched as whole
 * words so PATH or MONKEY stay, and KEY_PATH and friends name a file, not a secret.
 */
const SENSITIVE_WORD_RE = /(^|[_\-.])(key|pat|bearer|session)($|[_\-.](?!(path|file|dir)$))/i;
/** Query parameter names that carry credentials in URLs but are too generic elsewhere. */
const SENSITIVE_QUERY_KEY_RE = /^(key|sig|signature|jwt)$/i;
const ENV_REF_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Z_][A-Z0-9_]*)/g;
/** `secret://NAME`, also percent-encoded in URLs. aidit never resolves it. */
const SECRET_REF = String.raw`(?<![A-Za-z0-9_])secret(?:://|%3[Aa]%2[Ff]%2[Ff])[A-Za-z0-9_][A-Za-z0-9_./-]*`;
/** Every reference syntax we keep, including `${env:VAR}`, `${input:id}` and `secret://NAME`. */
const ANY_REF_RE = new RegExp(
  String.raw`\$\{(?:(?:env|input):)?[A-Za-z_][A-Za-z0-9_-]*\}|\$[A-Z_][A-Z0-9_]*|${SECRET_REF}`,
  'g',
);
/** Token formats distinctive enough to be recognised anywhere inside a string. */
const TOKEN_SHAPES: RegExp[] = [
  /(?<![A-Za-z0-9_-])(?:sk|pk|rk)-(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{10,}/,
  /(?<![A-Za-z0-9_-])(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/,
  /(?<![A-Za-z0-9_-])(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{8,}/,
  /(?<![A-Za-z0-9_-])glpat-[A-Za-z0-9_-]{16,}/,
  /(?<![A-Za-z0-9_-])xox[baprs]-[A-Za-z0-9-]{8,}/,
  /(?<![A-Za-z0-9_-])AKIA[0-9A-Z]{16}(?![A-Za-z0-9])/,
  /(?<![A-Za-z0-9_-])AIza[A-Za-z0-9_-]{35}/,
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{4,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];
/** A quoted string, or everything up to the next shell or query delimiter. */
const INLINE_VALUE = String.raw`("[^"]*"|'[^']*'|[^\s"'&;,]+)`;
const ASSIGNMENT_RE = new RegExp(String.raw`(?<![\w?&#-])(([A-Za-z_]\w*)=)${INLINE_VALUE}`, 'g');
const INLINE_FLAG_RE = new RegExp(
  String.raw`((--[A-Za-z0-9_-]+)(?:\s+|=))(?!-)${INLINE_VALUE}`,
  'g',
);
const URL_IN_TEXT_RE = /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s"'<>]+/g;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_RE.test(key) || SENSITIVE_AUTH_RE.test(key) || SENSITIVE_WORD_RE.test(key);
}

export function hasTokenShape(value: string): boolean {
  return TOKEN_SHAPES.some((pattern) => pattern.test(value));
}

function containsSecretPattern(value: string): boolean {
  return (
    hasTokenShape(value) ||
    /^\s*(?:Bearer|Basic)\s+\S+/i.test(value) ||
    /(?:Bearer|Basic)\s+[A-Za-z0-9._~+/-]{8,}/i.test(value)
  );
}

/** Takes references out, except one that has a real key pasted into it. */
function stripReferences(value: string): string {
  return value.replace(ANY_REF_RE, (match) => (hasTokenShape(match) ? match : ''));
}

export function hasSecretReference(value: string): boolean {
  return new RegExp(SECRET_REF).test(value);
}

/**
 * True when nothing literal is left besides references and the harmless syntax
 * around them, e.g. `Bearer ${TOKEN}` or `session=${SESSION}`.
 */
export function isReferenceOnly(value: string): boolean {
  const rest = stripReferences(value);
  if (rest === value) return false;
  return !/[A-Za-z0-9]/.test(rest.replace(/\b(?:Bearer|Basic|Token|ApiKey)\b|[A-Za-z_-]+=/gi, ''));
}

/** A literal that must not be kept when it sits where a secret is expected. */
function isLiteralSecret(value: string): boolean {
  return !!value && value !== 'REDACTED' && !isReferenceOnly(value);
}

function placeholderFor(key: string): string {
  const normalized = key
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  return `\${${normalized || 'SECRET'}}`;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    // Keep the raw text when percent-encoding is malformed.
    return value;
  }
}

export function redactParams(params: string): string {
  return params
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      const rawValue = pair.slice(eq + 1);
      const value = safeDecode(rawValue);
      const key = eq < 0 ? '' : safeDecode(pair.slice(0, eq));
      const sensitive =
        eq >= 0 && (isSensitiveKey(key) || SENSITIVE_QUERY_KEY_RE.test(key))
          ? isLiteralSecret(value)
          : hasTokenShape(value);
      return sensitive ? `${pair.slice(0, eq + 1)}REDACTED` : pair;
    })
    .join('&');
}

function keepUserinfo(userinfo: string): boolean {
  const colon = userinfo.indexOf(':');
  // `git@host` is the conventional SSH user, not a credential.
  if (colon < 0) return userinfo === 'git' || isReferenceOnly(userinfo);
  return isReferenceOnly(userinfo.slice(colon + 1)) && !hasTokenShape(userinfo.slice(0, colon));
}

/** Edits the URL text in place, so references and formatting survive untouched. */
export function redactUrl(raw: string): string {
  // The scheme is optional so that `${BASE_URL}/path?token=...` is covered too.
  const match = /^((?:[A-Za-z][A-Za-z0-9+.-]*:\/\/)?)([^/?#]*)([^?#]*)(\?[^#]*)?(#[\s\S]*)?$/.exec(
    raw,
  );
  if (!match) return raw;
  const [, scheme, authority, path, query, hash] = match;
  const at = authority.lastIndexOf('@');
  // A password containing an unescaped `/`, `?` or `#` cuts the authority short,
  // leaving something that is not a valid port after the colon.
  if (at < 0 && /:(?!(?:\d*|\$\{\w+\})$)[^\]]*$/.test(authority) && raw.includes('@')) {
    return redactUrl(scheme + raw.slice(raw.lastIndexOf('@') + 1));
  }
  const userinfo = authority.slice(0, Math.max(at, 0));
  const host = at < 0 || keepUserinfo(userinfo) ? authority : authority.slice(at + 1);
  const safePath = path
    .split('/')
    .map((segment) => (hasTokenShape(safeDecode(segment)) ? 'REDACTED' : segment))
    .join('/');
  const safeQuery = query ? `?${redactParams(query.slice(1))}` : '';
  const safeHash = hash ? `#${redactParams(hash.slice(1))}` : '';
  return scheme + host + safePath + safeQuery + safeHash;
}

/**
 * Redacts the secrets that can be located precisely inside a longer string:
 * URL credentials, `KEY=value` assignments, `--flag value` pairs, JSON members
 * and `Header: value` text.
 */
function redactInline(raw: string): string {
  const replace = (match: string, prefix: string, key: string, value: string) => {
    const quote = /^["']/.test(value) ? value[0] : '';
    const literal = quote ? value.slice(1, -1) : value;
    return isSensitiveKey(key) && isLiteralSecret(literal)
      ? `${prefix}${quote}${placeholderFor(key)}${quote}`
      : match;
  };

  const header = /^(\s*([A-Za-z][A-Za-z0-9-]*):\s*)(?![/\s])([\s\S]+)$/.exec(raw);
  if (header && isSensitiveKey(header[2])) return replace(raw, header[1], header[2], header[3]);

  return raw
    .replace(URL_IN_TEXT_RE, redactUrl)
    .replace(ASSIGNMENT_RE, replace)
    .replace(INLINE_FLAG_RE, replace)
    .replace(/("([A-Za-z0-9_-]+)"\s*:\s*")([^"]+)/g, replace);
}

/** `KEY=value` passed as one argument: everything after `=` is the value. */
function redactEnvArg(arg: string, allowSpaces: boolean): string {
  const match = /^([A-Za-z_]\w*)=([\s\S]+)$/.exec(arg);
  if (!match || !isSensitiveKey(match[1]) || (!allowSpaces && /\s/.test(match[2]))) {
    return redactArg(arg);
  }
  return isLiteralSecret(match[2]) ? `${match[1]}=${placeholderFor(match[1])}` : arg;
}

export function redactStringValue(
  raw: string,
  placeholderSource: string,
): { value: string; changed: boolean } {
  const whole = { value: placeholderFor(placeholderSource), changed: true };
  const unchanged = { value: raw, changed: false };
  if (!raw.trim() || isReferenceOnly(raw)) return unchanged;
  if (isSensitiveKey(placeholderSource)) return whole;
  const value = redactInline(raw);
  if (containsSecretPattern(stripReferences(value))) return whole;
  return { value, changed: value !== raw };
}

/** Redacts one argument or command string that no preceding flag has claimed. */
function redactArg(arg: string): string {
  const flag = /^(-{1,2}[A-Za-z0-9_-]+)=([\s\S]+)$/.exec(arg.trim());
  if (flag) {
    const [, name, value] = flag;
    if (isSensitiveKey(name)) {
      return isLiteralSecret(value) ? `${name}=${placeholderFor(name)}` : arg;
    }
    const safe = redactEnvArg(value, name === '--env');
    return safe === value ? arg : `${name}=${safe}`;
  }
  const value = redactInline(arg);
  return containsSecretPattern(stripReferences(value)) ? '${REDACTED}' : value;
}

export function redactArgs(args: string[]): { args: string[]; changedIndexes: number[] } {
  let pendingSensitiveFlag: string | null = null;
  const out = args.map((arg, index) => {
    const trimmed = arg.trim();
    if (/^-{1,2}[A-Za-z0-9_-]+$/.test(trimmed)) {
      pendingSensitiveFlag = isSensitiveKey(trimmed) ? trimmed : null;
      return arg;
    }
    const flag = pendingSensitiveFlag;
    pendingSensitiveFlag = null;
    // Flags like --token are followed by their value even when it looks opaque.
    if (flag && !trimmed.startsWith('-')) {
      return isLiteralSecret(trimmed) ? placeholderFor(flag) : arg;
    }
    return redactEnvArg(arg, args[index - 1] === '-e' || args[index - 1] === '--env');
  });
  return { args: out, changedIndexes: out.flatMap((arg, i) => (arg === args[i] ? [] : [i])) };
}

function redactServerFields(input: ProfileServer): {
  server: ProfileServer;
  redactedFields: string[];
} {
  const redactedFields: string[] = [];

  let command = input.command;
  if (command) {
    const safe = redactArg(command);
    if (safe !== command) redactedFields.push('command');
    command = safe;
  }

  let args = input.args;
  if (args) {
    const result = redactArgs(args);
    args = result.args;
    result.changedIndexes.forEach((index) => redactedFields.push(`args[${index}]`));
  }

  let env: Record<string, string> | undefined;
  if (input.env) {
    env = {};
    for (const [key, value] of Object.entries(input.env)) {
      const result = redactStringValue(value, key);
      env[key] = result.value;
      if (result.changed) redactedFields.push(`env.${key}`);
    }
  }

  let url = input.url;
  if (url) {
    const trimmed = url.trim();
    const safe = redactUrl(trimmed);
    if (safe !== trimmed) {
      redactedFields.push('url');
      url = safe;
    }
  }

  let headers: Record<string, string> | undefined;
  if (input.headers) {
    headers = {};
    for (const [key, value] of Object.entries(input.headers)) {
      const result = redactStringValue(value, key);
      headers[key] = result.value;
      if (result.changed) redactedFields.push(`headers.${key}`);
    }
  }

  return {
    server: {
      name: input.name,
      transport: input.transport,
      command: input.transport === 'stdio' ? command : undefined,
      args: input.transport === 'stdio' ? args : undefined,
      env,
      url: input.transport === 'stdio' ? undefined : url,
      headers: input.transport === 'stdio' ? undefined : headers,
      enabled: input.enabled,
    },
    redactedFields,
  };
}

export function profileServerFromInput(input: ServerInput): ProfileServer {
  return {
    name: input.name,
    transport: input.transport,
    command: input.command,
    args: input.args,
    env: input.env,
    url: input.url,
    headers: input.headers,
    enabled: input.enabled,
  };
}

export function profileServerFromMcp(server: McpServer): ProfileServer | null {
  const input = toServerInput(server);
  return input ? profileServerFromInput(input) : null;
}

export function createProfile(input: {
  name: string;
  description?: string;
  servers: ProfileServer[];
}): CreatedProfile {
  const name = input.name.trim();
  if (!name) throw new Error('Profile name is required');
  if (input.servers.length === 0) throw new Error('Select at least one server for the profile');

  const seen = new Set<string>();
  const servers: ProfileServer[] = [];
  const redactedFields: string[] = [];
  for (const raw of input.servers) {
    const serverName = raw.name.trim();
    if (!serverName) continue;
    if (seen.has(serverName)) continue;
    seen.add(serverName);
    const result = redactServerFields({ ...raw, name: serverName });
    servers.push(result.server);
    for (const field of result.redactedFields) {
      redactedFields.push(`servers.${serverName}.${field}`);
    }
  }
  if (servers.length === 0) throw new Error('Select at least one named server for the profile');

  return {
    profile: {
      format: PROFILE_FORMAT,
      version: PROFILE_VERSION,
      name,
      description: input.description?.trim() || undefined,
      exportedAt: new Date().toISOString(),
      servers,
    },
    redactedFields,
  };
}

export function redactProfile(profile: McpProfile): CreatedProfile {
  const redactedFields: string[] = [];
  const servers = profile.servers.map((server) => {
    const result = redactServerFields(server);
    for (const field of result.redactedFields) {
      redactedFields.push(`servers.${server.name}.${field}`);
    }
    return result.server;
  });
  return {
    profile: { ...profile, servers },
    redactedFields,
  };
}

export function profileToServerInput(server: ProfileServer): ServerInput {
  const base: ServerInput = {
    name: server.name,
    transport: server.transport,
    enabled: server.enabled,
  };
  if (server.transport === 'stdio') {
    return {
      ...base,
      command: server.command,
      args: server.args ?? [],
      env: server.env ?? {},
    };
  }
  return {
    ...base,
    url: server.url,
    headers: server.headers ?? {},
    env: server.env ?? {},
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readStringRecord(value: unknown, field: string): Record<string, string> {
  if (value === undefined || value === null) return {};
  if (!isRecord(value)) throw new Error(`${field} must be an object of strings`);
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (typeof val !== 'string') throw new Error(`${field}.${key} must be a string`);
    out[key] = val;
  }
  return out;
}

function parseProfileServer(raw: unknown, index: number): ProfileServer {
  if (!isRecord(raw)) throw new Error(`servers[${index}] must be an object`);
  if (typeof raw.name !== 'string' || !raw.name.trim()) {
    throw new Error(`servers[${index}].name must be a non-empty string`);
  }
  const transport = raw.transport;
  if (transport !== 'stdio' && transport !== 'sse' && transport !== 'http') {
    throw new Error(`servers[${index}].transport must be stdio, sse or http`);
  }
  const name = raw.name.trim();
  const enabled = raw.enabled !== false;
  const env = readStringRecord(raw.env, `servers[${index}].env`);
  if (transport === 'stdio') {
    if (typeof raw.command !== 'string' || !raw.command.trim()) {
      throw new Error(`servers[${index}].command is required for stdio`);
    }
    if (raw.args !== undefined && !Array.isArray(raw.args)) {
      throw new Error(`servers[${index}].args must be an array of strings`);
    }
    const args = Array.isArray(raw.args)
      ? raw.args.map((arg, argIndex) => {
          if (typeof arg !== 'string') {
            throw new Error(`servers[${index}].args[${argIndex}] must be a string`);
          }
          return arg;
        })
      : [];
    return {
      name,
      transport,
      command: raw.command.trim(),
      args,
      env,
      enabled,
    };
  }

  if (typeof raw.url !== 'string' || !raw.url.trim()) {
    throw new Error(`servers[${index}].url is required for ${transport}`);
  }
  const headers = readStringRecord(raw.headers, `servers[${index}].headers`);
  return {
    name,
    transport,
    url: raw.url.trim(),
    headers,
    env,
    enabled,
  };
}

export function parseProfileJson(text: string): ProfileParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}`,
    };
  }
  if (!isRecord(raw)) return { ok: false, error: 'Profile must be a JSON object' };
  if (raw.format !== PROFILE_FORMAT) {
    return { ok: false, error: `Unsupported profile format (expected "${PROFILE_FORMAT}")` };
  }
  if (raw.version !== PROFILE_VERSION) {
    return { ok: false, error: `Unsupported profile version (expected ${PROFILE_VERSION})` };
  }
  if (typeof raw.name !== 'string' || !raw.name.trim()) {
    return { ok: false, error: 'Profile name must be a non-empty string' };
  }
  if (raw.description !== undefined && typeof raw.description !== 'string') {
    return { ok: false, error: 'Profile description must be a string' };
  }
  if (raw.exportedAt !== undefined && typeof raw.exportedAt !== 'string') {
    return { ok: false, error: 'Profile exportedAt must be a string' };
  }
  if (!Array.isArray(raw.servers) || raw.servers.length === 0) {
    return { ok: false, error: 'Profile must include at least one server' };
  }

  const servers: ProfileServer[] = [];
  const names = new Set<string>();
  try {
    raw.servers.forEach((entry, index) => {
      const server = parseProfileServer(entry, index);
      if (names.has(server.name)) {
        throw new Error(`Duplicate server name "${server.name}"`);
      }
      names.add(server.name);
      servers.push(server);
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid profile server' };
  }

  const parsed: McpProfile = {
    format: PROFILE_FORMAT,
    version: PROFILE_VERSION,
    name: raw.name.trim(),
    description:
      typeof raw.description === 'string' ? raw.description.trim() || undefined : undefined,
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : new Date().toISOString(),
    servers,
  };
  const redacted = redactProfile(parsed);
  const warnings: string[] = [];
  if (redacted.redactedFields.length > 0) {
    warnings.push(
      `${redacted.redactedFields.length} sensitive value${redacted.redactedFields.length === 1 ? '' : 's'} were redacted on import. Fill in placeholders after applying.`,
    );
  }
  return {
    ok: true,
    profile: redacted.profile,
    redactedFields: redacted.redactedFields,
    warnings,
  };
}

export function normalizeServerForCompare(server: ServerInput): Record<string, unknown> {
  const name = server.name.trim();
  const base = {
    name,
    transport: server.transport,
    enabled: server.enabled,
    env: sortRecord(server.env ?? {}),
  };
  if (server.transport === 'stdio') {
    return {
      ...base,
      command: (server.command ?? '').trim(),
      args: [...(server.args ?? [])],
    };
  }
  return {
    ...base,
    url: (server.url ?? '').trim(),
    headers: sortRecord(server.headers ?? {}),
  };
}

function sortRecord(record: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
}

export function serverInputSignature(server: ServerInput): string {
  return JSON.stringify(normalizeServerForCompare(server));
}

export function profileFingerprint(servers: ProfileServer[]): string {
  return JSON.stringify(
    [...servers]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((server) => normalizeServerForCompare(profileToServerInput(server))),
  );
}

export function loadStoredProfiles(): StoredProfile[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: StoredProfile[] = [];
    for (const item of parsed) {
      if (!isRecord(item)) continue;
      if (typeof item.id !== 'string' || typeof item.updatedAt !== 'string') continue;
      if (!isRecord(item.profile)) continue;
      const profileResult = parseProfileJson(JSON.stringify(item.profile));
      if (!profileResult.ok) continue;
      out.push({
        id: item.id,
        updatedAt: item.updatedAt,
        profile: profileResult.profile,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function saveStoredProfiles(profiles: StoredProfile[]): StoredProfile[] {
  const safe = profiles.map((stored) => {
    const redacted = redactProfile(stored.profile);
    return {
      ...stored,
      profile: redacted.profile,
    };
  });
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(safe));
  } catch {
    // Storage may be unavailable (private mode); the profile stays in memory for this tab.
  }
  return safe;
}

export function upsertStoredProfile(
  profiles: StoredProfile[],
  profile: McpProfile,
): StoredProfile[] {
  const redacted = redactProfile(profile).profile;
  const existing = profiles.find((p) => p.profile.name === redacted.name);
  const next: StoredProfile = {
    id: existing?.id ?? `profile-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    updatedAt: new Date().toISOString(),
    profile: redacted,
  };
  return saveStoredProfiles(
    existing ? profiles.map((p) => (p.id === existing.id ? next : p)) : [...profiles, next],
  );
}

export function deleteStoredProfile(profiles: StoredProfile[], id: string): StoredProfile[] {
  return saveStoredProfiles(profiles.filter((p) => p.id !== id));
}

export function profileJson(profile: McpProfile): string {
  return JSON.stringify(redactProfile(profile).profile, null, 2);
}

export function uniqueEnvRefsInProfile(profile: McpProfile): string[] {
  const names = new Set<string>();
  const visit = (value: string | undefined) => {
    if (!value) return;
    ENV_REF_RE.lastIndex = 0;
    let match = ENV_REF_RE.exec(value);
    while (match) {
      names.add(match[1] ?? match[2]);
      match = ENV_REF_RE.exec(value);
    }
  };
  for (const server of profile.servers) {
    visit(server.command);
    visit(server.url);
    server.args?.forEach(visit);
    Object.values(server.env ?? {}).forEach(visit);
    Object.values(server.headers ?? {}).forEach(visit);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}
