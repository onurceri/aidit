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
  /(token|secret|passw(or)?d|passwd|pwd|api[_-]?key|access[_-]?key|private[_-]?key|credential|cookie|authorization)/i;
const SENSITIVE_AUTH_RE = /(^|[_\-.])auth($|[_\-.])/i;
const ENV_REF_ONLY_RE = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$|^\$([A-Z][A-Z0-9_]*)$/;
const ENV_REF_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Z_][A-Z0-9_]*)/g;
const SECRET_VALUE_PATTERNS: RegExp[] = [
  /^(?:Bearer|Basic)\s+\S+/i,
  /^(?:sk|pk|rk)-[A-Za-z0-9_-]{10,}/,
  /^(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{8,}/,
  /^xox[baprs]-/,
  /^AKIA[0-9A-Z]{16}$/,
  /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/,
  /^-----BEGIN [A-Z ]+PRIVATE KEY-----/,
];

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_RE.test(key) || SENSITIVE_AUTH_RE.test(key);
}

function looksLikeSecret(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return SECRET_VALUE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function containsSecretPattern(value: string): boolean {
  if (looksLikeSecret(value)) return true;
  return /(?:Bearer|Basic)\s+[A-Za-z0-9._~+/-]{8,}/i.test(value);
}

function isEnvRefOnly(value: string): boolean {
  return ENV_REF_ONLY_RE.test(value.trim());
}

function placeholderFor(key: string): string {
  const normalized = key
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  return `\${${normalized || 'SECRET'}}`;
}

function redactStringValue(
  raw: string,
  placeholderSource: string,
): { value: string; changed: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: raw, changed: false };
  if (isEnvRefOnly(trimmed)) return { value: raw, changed: false };
  const hasRefs = trimmed.includes('${') || /\$[A-Z_]/.test(trimmed);
  if (hasRefs) {
    const withoutRefs = trimmed.replace(ENV_REF_RE, '');
    if (!looksLikeSecret(withoutRefs.trim()) && !containsSecretPattern(withoutRefs.trim())) {
      return { value: raw, changed: false };
    }
  }
  if (
    isSensitiveKey(placeholderSource) ||
    looksLikeSecret(trimmed) ||
    containsSecretPattern(trimmed)
  ) {
    return { value: placeholderFor(placeholderSource), changed: true };
  }
  return { value: raw, changed: false };
}

function redactUrl(raw: string): { value: string; changed: boolean } {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('${')) return { value: raw, changed: false };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { value: raw, changed: false };
  }
  let changed = false;
  if (parsed.username || parsed.password) {
    parsed.username = '';
    parsed.password = '';
    changed = true;
  }
  let query = '';
  const hashIndex = parsed.hash ? trimmed.indexOf('#') : -1;
  const withoutHash = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const questionIndex = withoutHash.indexOf('?');
  if (questionIndex >= 0) {
    const rawQuery = withoutHash.slice(questionIndex + 1);
    const pairs = rawQuery.split('&').map((pair) => {
      if (!pair) return pair;
      const eq = pair.indexOf('=');
      if (eq < 0) return pair;
      const rawKey = pair.slice(0, eq);
      const rawValue = pair.slice(eq + 1);
      let key = rawKey;
      let value = rawValue;
      try {
        key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
        value = decodeURIComponent(rawValue.replace(/\+/g, ' '));
      } catch {
        // Keep raw pieces when percent-encoding is malformed.
      }
      if (isSensitiveKey(key) && value && !isEnvRefOnly(value)) {
        changed = true;
        return `${rawKey}=REDACTED`;
      }
      return pair;
    });
    query = pairs.join('&');
  }
  if (!changed) return { value: raw, changed: false };
  const base = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  return {
    value: `${base}${query ? `?${query}` : ''}${parsed.hash}`,
    changed: true,
  };
}

function redactArgs(args: string[]): { args: string[]; changedIndexes: number[] } {
  const changedIndexes: number[] = [];
  let pendingSensitiveFlag: string | null = null;
  const out = args.map((arg, index) => {
    const trimmed = arg.trim();
    const eqMatch = /^(-{1,2}[A-Za-z0-9_-]+)=(.+)$/.exec(trimmed);
    if (eqMatch && isSensitiveKey(eqMatch[1])) {
      if (!isEnvRefOnly(eqMatch[2])) {
        changedIndexes.push(index);
        return `${eqMatch[1]}=${placeholderFor(eqMatch[1])}`;
      }
      return arg;
    }
    if (/^-{1,2}[A-Za-z0-9_-]+$/.test(trimmed)) {
      pendingSensitiveFlag = isSensitiveKey(trimmed) ? trimmed : null;
      return arg;
    }
    if (pendingSensitiveFlag) {
      const flag = pendingSensitiveFlag;
      pendingSensitiveFlag = null;
      if (
        !isEnvRefOnly(trimmed) &&
        (looksLikeSecret(trimmed) || valueForFlagLooksSensitive(flag, trimmed))
      ) {
        changedIndexes.push(index);
        return placeholderFor(flag);
      }
      return arg;
    }
    if (looksLikeSecret(trimmed) || containsSecretPattern(trimmed)) {
      changedIndexes.push(index);
      return '${REDACTED}';
    }
    return arg;
  });
  return { args: out, changedIndexes };
}

function valueForFlagLooksSensitive(flag: string, value: string): boolean {
  if (isSensitiveKey(flag)) {
    // Flags like --token are usually followed by a value even when it looks opaque.
    return value.length > 0 && !value.startsWith('-');
  }
  return false;
}

function redactServerFields(input: ProfileServer): {
  server: ProfileServer;
  redactedFields: string[];
} {
  const redactedFields: string[] = [];

  let command = input.command;
  if (command && looksLikeSecret(command)) {
    command = '${REDACTED}';
    redactedFields.push('command');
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
    const result = redactUrl(url);
    url = result.value;
    if (result.changed) redactedFields.push('url');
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
