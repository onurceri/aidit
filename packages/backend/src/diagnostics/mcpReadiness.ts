import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export type CheckStatus = 'ok' | 'warn' | 'error' | 'skipped';
export type CheckId = 'command' | 'env' | 'url' | 'transport' | 'reference';
export type ServerStatus = 'ok' | 'warn' | 'error';
export type FileProbe = 'executable' | 'exists-not-executable' | 'missing';

export interface DiagnosticServerInput {
  id: string;
  name: string;
  transport: string;
  command?: string;
  args: string[];
  env: Record<string, string>;
  url?: string;
  headers: Record<string, string>;
  enabled: boolean;
}

export interface ReadinessCheck {
  id: CheckId;
  status: CheckStatus;
  message: string;
  details?: string[];
}

export interface ServerReadiness {
  id: string;
  name: string;
  transport: string;
  enabled: boolean;
  status: ServerStatus;
  checks: ReadinessCheck[];
}

export interface ReadinessReport {
  checkedAt: string;
  offline: true;
  summary: { total: number; ok: number; warn: number; error: number };
  servers: ServerReadiness[];
}

export interface ReadinessOptions {
  env?: Record<string, string | undefined>;
  pathEnv?: string;
  pathExt?: string;
  platform?: NodeJS.Platform;
  homeDir?: string;
  probeFile?: (absolutePath: string) => FileProbe;
}

const MAX_SERVERS = 1000;
const MAX_ITEMS = 200;

const ENV_REF_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Z][A-Z0-9_]*)/g;
const SECRET_REF_RE = /(?<![A-Za-z0-9_])secret(?::\/\/|%3[Aa]%2[Ff]%2[Ff])[A-Za-z0-9_]/;
/** A whole value that is a reference, so there is no key in it to warn about. */
const ONLY_SECRET_REF_RE =
  /^(?:Bearer\s+)?secret(?::\/\/|%3[Aa]%2[Ff]%2[Ff])[A-Za-z0-9_][A-Za-z0-9_./-]*$/;
const PLACEHOLDER_RE =
  /^(?:<[^>]+>|your[_-][a-z0-9_-]+|replace[_-]?me|change[_-]?me|todo|xxx+|\*{3,})$/i;
const SENSITIVE_PARAM_RE =
  /(?:^|[-_.])(token|secret|key|apikey|password|passwd|pwd|auth|authorization|signature|sig|credential|cookie)(?:$|[-_.])/i;

/**
 * Names that usually hold a key. Same rules as `isSensitiveKey` in the frontend's
 * `lib/profile.ts`, which the Security tab uses; change both together.
 */
const KEY_NAME_RES = [
  /(token|secret|passw(or)?d|passwd|passphrase|pwd|api[_-]?key|access[_-]?key|private[_-]?key|credential|cookie|authorization)/i,
  /(^|[_\-.])auth($|[_\-.])/i,
  /(^|[_\-.])(key|pat|bearer|session)($|[_\-.](?!(path|file|dir)$))/i,
];

function findEnvRefs(value: string): string[] {
  const refs: string[] = [];
  ENV_REF_RE.lastIndex = 0;
  let match = ENV_REF_RE.exec(value);
  while (match) {
    refs.push(match[1] ?? match[2]);
    match = ENV_REF_RE.exec(value);
  }
  return refs;
}

function hasNonEmptyEnv(env: Record<string, string | undefined>, key: string): boolean {
  if (!Object.prototype.hasOwnProperty.call(env, key)) return false;
  const value = env[key];
  return typeof value === 'string' && value.trim().length > 0;
}

function defaultProbe(absolutePath: string, platform: NodeJS.Platform): FileProbe {
  try {
    const stats = statSync(absolutePath);
    if (!stats.isFile()) return 'missing';
    if (platform === 'win32') return 'executable';
    try {
      accessSync(absolutePath, constants.X_OK);
      return 'executable';
    } catch {
      return 'exists-not-executable';
    }
  } catch {
    return 'missing';
  }
}

function probe(candidate: string, options: ReadinessOptions): FileProbe {
  if (options.probeFile) return options.probeFile(candidate);
  return defaultProbe(candidate, options.platform ?? process.platform);
}

function expandHome(value: string, home: string): string {
  if (value === '~') return home;
  if (value.startsWith('~/') || value.startsWith(`~${path.sep}`)) {
    return path.join(home, value.slice(2));
  }
  return value;
}

function commandCheck(value: string | undefined, options: ReadinessOptions): ReadinessCheck {
  const command = (value ?? '').trim();
  if (!command) {
    return {
      id: 'command',
      status: 'error',
      message: 'No command configured for this stdio server',
    };
  }

  const platform = options.platform ?? process.platform;
  const home = options.homeDir ?? homedir();
  const expanded = expandHome(command, home);

  if (path.isAbsolute(expanded) || command.startsWith('~/')) {
    const result = probe(expanded, options);
    if (result === 'executable') {
      return { id: 'command', status: 'ok', message: `Command found at ${expanded}` };
    }
    if (result === 'exists-not-executable') {
      return {
        id: 'command',
        status: 'error',
        message: 'Command exists but is not executable',
        details: [expanded],
      };
    }
    return {
      id: 'command',
      status: 'error',
      message: 'Command path does not exist',
      details: [expanded],
    };
  }

  if (command.includes('/') || command.includes('\\')) {
    return {
      id: 'command',
      status: 'warn',
      message: 'Relative command paths are not resolved by aidit',
      details: [command],
    };
  }

  const rawPath = options.pathEnv ?? options.env?.PATH ?? process.env.PATH ?? '';
  const separator = platform === 'win32' ? ';' : ':';
  const dirs = rawPath
    .split(separator)
    .map((dir) => dir.trim())
    .filter(Boolean);
  if (dirs.length === 0) {
    return {
      id: 'command',
      status: 'error',
      message: `Could not search for "${command}" because PATH is empty`,
    };
  }

  const extensions =
    platform === 'win32'
      ? (options.pathExt ?? process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD')
          .split(';')
          .map((ext) => ext.trim())
          .filter(Boolean)
      : [''];
  const names = platform === 'win32' ? extensions.map((ext) => `${command}${ext}`) : [command];

  let notExecutablePath: string | null = null;
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      const result = probe(candidate, options);
      if (result === 'executable') {
        return {
          id: 'command',
          status: 'ok',
          message: `Command "${command}" found on PATH`,
          details: [candidate],
        };
      }
      if (result === 'exists-not-executable' && !notExecutablePath) {
        notExecutablePath = candidate;
      }
    }
  }

  if (notExecutablePath) {
    return {
      id: 'command',
      status: 'error',
      message: `Command "${command}" exists but is not executable`,
      details: [notExecutablePath],
    };
  }

  return {
    id: 'command',
    status: 'error',
    message: `Command "${command}" was not found on PATH`,
  };
}

function envCheck(server: DiagnosticServerInput, options: ReadinessOptions): ReadinessCheck {
  const processEnv = options.env ?? process.env;
  const serverEnv = server.env;
  const missing = new Map<string, string>();

  const addMissing = (name: string, reason: string) => {
    if (!missing.has(name)) missing.set(name, reason);
  };

  const resolves = (name: string, currentKey?: string): boolean => {
    if (hasNonEmptyEnv(processEnv, name)) return true;
    if (
      currentKey &&
      name !== currentKey &&
      Object.prototype.hasOwnProperty.call(serverEnv, name) &&
      serverEnv[name].trim().length > 0 &&
      !PLACEHOLDER_RE.test(serverEnv[name].trim())
    ) {
      return true;
    }
    return false;
  };

  const blank: string[] = [];
  for (const [key, rawValue] of Object.entries(serverEnv)) {
    const value = rawValue.trim();
    if (!value) {
      blank.push(key);
      continue;
    }
    if (PLACEHOLDER_RE.test(value)) {
      addMissing(key, `${key}: env value is still a placeholder`);
      continue;
    }
    for (const ref of findEnvRefs(rawValue)) {
      if (!resolves(ref, key)) addMissing(ref, `${ref}: referenced by env.${key}`);
    }
  }

  const scanField = (field: string, text: string | undefined) => {
    if (!text) return;
    for (const ref of findEnvRefs(text)) {
      if (!resolves(ref)) addMissing(ref, `${ref}: referenced by ${field}`);
    }
  };

  scanField('command', server.command);
  server.args.forEach((arg, index) => scanField(`args[${index}]`, arg));
  scanField('url', server.url);
  for (const [key, value] of Object.entries(server.headers)) {
    scanField(`headers.${key}`, value);
  }

  // An empty value can be deliberate, so it is only a warning when the name suggests a key.
  const byName = (a: string, b: string) => a.localeCompare(b);
  const empty = blank.filter((name) => !missing.has(name)).sort(byName);
  const emptyKeys = empty.filter((name) => KEY_NAME_RES.some((re) => re.test(name)));
  const emptyDetails = empty.map((name) =>
    emptyKeys.includes(name) ? `${name}: empty, may have been forgotten` : `${name}: left empty`,
  );
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

  if (missing.size > 0) {
    const names = [...missing.keys()].sort(byName);
    return {
      id: 'env',
      status: 'error',
      message: count(names.length, 'missing environment variable'),
      details: [...names.map((name) => missing.get(name) ?? name), ...emptyDetails],
    };
  }

  if (emptyKeys.length > 0) {
    return {
      id: 'env',
      status: 'warn',
      message: `${count(emptyKeys.length, 'key')} left empty, possibly forgotten`,
      details: emptyDetails,
    };
  }

  if (empty.length > 0) {
    return {
      id: 'env',
      status: 'skipped',
      message: `${count(empty.length, 'variable')} left empty`,
      details: emptyDetails,
    };
  }

  const hasAny =
    Object.keys(serverEnv).length > 0 ||
    findEnvRefs(server.command ?? '').length > 0 ||
    server.args.some((a) => findEnvRefs(a).length > 0) ||
    findEnvRefs(server.url ?? '').length > 0 ||
    Object.values(server.headers).some((v) => findEnvRefs(v).length > 0);
  return {
    id: 'env',
    status: hasAny ? 'ok' : 'skipped',
    message: hasAny
      ? 'All referenced environment variables are available'
      : 'No environment variables required',
  };
}

/** `secret://` references are recognised by notation only. Nothing is looked up. */
function secretReferenceCheck(server: DiagnosticServerInput): ReadinessCheck | null {
  const named = (kind: string, values: Record<string, string>) =>
    Object.entries(values)
      .filter(([, value]) => SECRET_REF_RE.test(value))
      .map(([name]) => `${kind}.${name}`);
  const fields = [
    ...named('env', server.env),
    ...named('headers', server.headers),
    ...(SECRET_REF_RE.test(server.url ?? '') ? ['url'] : []),
    ...server.args.flatMap((arg, index) => (SECRET_REF_RE.test(arg) ? [`args[${index}]`] : [])),
  ];
  if (fields.length === 0) return null;
  return {
    id: 'reference',
    status: 'warn',
    message: 'secret:// references were not verified; the tool must replace them at runtime',
    details: fields,
  };
}

function urlCheck(server: DiagnosticServerInput, options: ReadinessOptions): ReadinessCheck {
  const rawUrl = (server.url ?? '').trim();
  if (!rawUrl) {
    return {
      id: 'url',
      status: 'error',
      message: `No URL configured for this ${server.transport} server`,
    };
  }

  const refs = findEnvRefs(rawUrl);
  const processEnv = options.env ?? process.env;
  const unresolved = refs.filter(
    (ref) =>
      !hasNonEmptyEnv(processEnv, ref) &&
      !(
        Object.prototype.hasOwnProperty.call(server.env, ref) &&
        server.env[ref].trim().length > 0 &&
        !PLACEHOLDER_RE.test(server.env[ref].trim())
      ),
  );
  if (unresolved.length > 0) {
    return {
      id: 'url',
      status: 'warn',
      message: 'URL contains unresolved environment references; format was not verified',
      details: unresolved.map((ref) => `\${${ref}}`),
    };
  }

  if (refs.length > 0) {
    return {
      id: 'url',
      status: 'warn',
      message: 'URL uses environment references; reachability is not checked offline',
      details: refs.map((ref) => `\${${ref}}`),
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      id: 'url',
      status: 'error',
      message: 'URL is not a valid absolute URL',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      id: 'url',
      status: 'error',
      message: `URL uses unsupported protocol "${parsed.protocol}" (expected http or https)`,
    };
  }

  const warnings: string[] = [];
  const login = parsed.password || parsed.username;
  if (login && !ONLY_SECRET_REF_RE.test(login)) {
    warnings.push('URL contains embedded credentials; move them to headers or env');
  }
  const sensitiveParams = [...parsed.searchParams]
    .filter(([key, value]) => SENSITIVE_PARAM_RE.test(key) && !ONLY_SECRET_REF_RE.test(value))
    .map(([key]) => key);
  if (sensitiveParams.length > 0) {
    warnings.push(
      `URL query contains sensitive-looking parameter names: ${[...new Set(sensitiveParams)].join(', ')}`,
    );
  }
  if (
    parsed.protocol === 'http:' &&
    !['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname)
  ) {
    warnings.push('URL uses unencrypted http:// for a non-local host');
  }

  if (warnings.length > 0) {
    return {
      id: 'url',
      status: 'warn',
      message: `URL format is valid but has ${warnings.length} caveat${warnings.length === 1 ? '' : 's'}`,
      details: warnings,
    };
  }

  return {
    id: 'url',
    status: 'ok',
    message: `Valid ${parsed.protocol.replace(':', '')} URL (${parsed.host})`,
  };
}

function aggregateStatus(checks: ReadinessCheck[]): ServerStatus {
  if (checks.some((c) => c.status === 'error')) return 'error';
  if (checks.some((c) => c.status === 'warn')) return 'warn';
  return 'ok';
}

export function checkServerReadiness(
  server: DiagnosticServerInput,
  options: ReadinessOptions = {},
): ServerReadiness {
  const transport = server.transport.trim().toLowerCase();
  const checks: ReadinessCheck[] = [];

  const hasCommand = Boolean(server.command?.trim());
  const hasUrl = Boolean(server.url?.trim());

  if (transport === 'stdio') {
    checks.push(commandCheck(server.command, options));
  } else if (transport === 'sse' || transport === 'http') {
    checks.push(urlCheck(server, options));
  } else if (hasCommand) {
    checks.push(commandCheck(server.command, options));
    if (hasUrl) checks.push(urlCheck(server, options));
  } else if (hasUrl) {
    checks.push(urlCheck(server, options));
  } else {
    checks.push({
      id: 'transport',
      status: 'skipped',
      message: 'No command or URL to inspect (built-in or agent-managed server)',
    });
  }

  checks.push(envCheck(server, options));
  const references = secretReferenceCheck(server);
  if (references) checks.push(references);

  return {
    id: server.id,
    name: server.name,
    transport: server.transport,
    enabled: server.enabled,
    status: aggregateStatus(checks),
    checks,
  };
}

export function checkServersReadiness(
  servers: DiagnosticServerInput[],
  options: ReadinessOptions = {},
): ReadinessReport {
  const results = servers.map((server) => checkServerReadiness(server, options));
  const summary = {
    total: results.length,
    ok: results.filter((r) => r.status === 'ok').length,
    warn: results.filter((r) => r.status === 'warn').length,
    error: results.filter((r) => r.status === 'error').length,
  };
  return {
    checkedAt: new Date().toISOString(),
    offline: true,
    summary,
    servers: results,
  };
}

function readStringMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  const entries = Object.entries(value as Record<string, unknown>).slice(0, MAX_ITEMS);
  for (const [key, val] of entries) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (typeof key === 'string' && key.length > 0 && typeof val === 'string') {
      out[key] = val.slice(0, 4000);
    }
  }
  return out;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .slice(0, MAX_ITEMS)
    .map((item) => item.slice(0, 4000));
}

export function parseReadinessRequest(body: unknown): {
  servers?: DiagnosticServerInput[];
  error?: string;
} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object' };
  }
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record.servers)) {
    return { error: 'Request body must include "servers" as an array' };
  }
  if (record.servers.length > MAX_SERVERS) {
    return { error: `Too many servers (maximum ${MAX_SERVERS})` };
  }

  const servers: DiagnosticServerInput[] = [];
  for (let i = 0; i < record.servers.length; i++) {
    const raw = record.servers[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { error: `servers[${i}] must be an object` };
    }
    const item = raw as Record<string, unknown>;
    if (typeof item.name !== 'string' || item.name.trim().length === 0) {
      return { error: `servers[${i}].name must be a non-empty string` };
    }
    servers.push({
      id: typeof item.id === 'string' && item.id ? item.id.slice(0, 200) : `server-${i}`,
      name: item.name.slice(0, 200),
      transport: typeof item.transport === 'string' ? item.transport.slice(0, 50) : 'unknown',
      command: typeof item.command === 'string' ? item.command.slice(0, 4000) : undefined,
      args: readStringArray(item.args),
      env: readStringMap(item.env),
      url: typeof item.url === 'string' ? item.url.slice(0, 4000) : undefined,
      headers: readStringMap(item.headers),
      enabled: item.enabled !== false,
    });
  }
  return { servers };
}
