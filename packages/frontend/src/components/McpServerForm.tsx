import { useState, useEffect, useRef } from 'react';
import { Plus, X, Loader, Eye, EyeOff } from 'lucide-react';
import type { McpServer, ServerInput, ServerOAuthInput } from '../api/client';

interface KeyValue {
  key: string;
  value: string;
}

interface FormData {
  name: string;
  transport: 'stdio' | 'sse' | 'http';
  command: string;
  args: string[];
  env: KeyValue[];
  url: string;
  headers?: Record<string, string>;
  /** Editable header rows. Kept alongside `headers` for backwards compatibility. */
  headerEntries?: KeyValue[];
  oauthClientId: string;
  oauthCallbackPort: string;
  opencodeOAuthMode: 'default' | 'disabled' | 'custom';
  opencodeOAuthClientId: string;
  opencodeOAuthScope: string;
  enabled: boolean;
}

interface FieldError {
  field: string;
  message: string;
}

interface McpServerFormProps {
  server: McpServer | null;
  /** Owning agent id; enables agent-specific OAuth controls when supported. */
  agentId?: string | null;
  saving?: boolean;
  apiErrors?: FieldError[] | null;
  onSave: (data: FormData) => void;
  onCancel: () => void;
  /** Whether the target config has an enable/disable flag. */
  canToggle?: boolean;
  /** Called when the form transitions between clean and dirty. */
  onDirtyChange?: (dirty: boolean) => void;
}

const SECRET_KEY_RE =
  /(secret|token|password|passwd|passphrase|api[-_]?key|apikey|authorization|cookie|credential|private[-_]?key|access[-_]?key|bearer|session)/i;

function isSensitiveKey(key: string): boolean {
  return SECRET_KEY_RE.test(key);
}

function emptyForm(): FormData {
  return {
    name: '',
    transport: 'stdio',
    command: '',
    args: [],
    env: [],
    url: '',
    headers: {},
    headerEntries: [],
    oauthClientId: '',
    oauthCallbackPort: '',
    opencodeOAuthMode: 'default',
    opencodeOAuthClientId: '',
    opencodeOAuthScope: '',
    enabled: true,
  };
}

function serverToForm(server: McpServer): FormData {
  const env = server.env ? Object.entries(server.env).map(([key, value]) => ({ key, value })) : [];
  const headerEntries = server.headers
    ? Object.entries(server.headers).map(([key, value]) => ({ key, value }))
    : [];
  const raw = (server.raw ?? {}) as Record<string, unknown>;
  const rawOAuth = raw.oauth;
  const oauthRecord =
    rawOAuth && typeof rawOAuth === 'object' && !Array.isArray(rawOAuth)
      ? (rawOAuth as Record<string, unknown>)
      : undefined;
  const opencodeOAuthMode: FormData['opencodeOAuthMode'] =
    rawOAuth === false ? 'disabled' : oauthRecord ? 'custom' : 'default';
  return {
    name: server.name,
    transport: server.transport === 'unknown' ? 'stdio' : server.transport,
    command: server.command ?? '',
    args: server.args ?? [],
    url: server.url ?? '',
    headers: server.headers,
    headerEntries,
    oauthClientId: typeof oauthRecord?.clientId === 'string' ? oauthRecord.clientId : '',
    oauthCallbackPort:
      typeof oauthRecord?.callbackPort === 'number' ? String(oauthRecord.callbackPort) : '',
    opencodeOAuthMode,
    opencodeOAuthClientId: typeof oauthRecord?.client_id === 'string' ? oauthRecord.client_id : '',
    opencodeOAuthScope: typeof oauthRecord?.scope === 'string' ? oauthRecord.scope : '',
    enabled: server.enabled,
    env,
  };
}

function parseCallbackPort(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const port = Number(trimmed);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

function formToServerInput(data: FormData, agentId?: string | null): ServerInput {
  const env: Record<string, string> = {};
  for (const { key, value } of data.env) {
    if (key.trim()) env[key.trim()] = value;
  }
  const headers: Record<string, string> = {};
  if (data.headerEntries) {
    for (const { key, value } of data.headerEntries) {
      if (key.trim()) headers[key.trim()] = value;
    }
  } else if (data.headers) {
    for (const [key, value] of Object.entries(data.headers)) {
      if (key.trim()) headers[key.trim()] = value;
    }
  }
  const base = { name: data.name.trim(), transport: data.transport, enabled: data.enabled };
  const server: ServerInput =
    data.transport === 'stdio'
      ? {
          ...base,
          command: data.command.trim(),
          args: data.args.filter((a) => a.trim()),
          env,
        }
      : {
          ...base,
          url: data.url.trim(),
          headers: Object.keys(headers).length > 0 ? headers : undefined,
          env,
        };
  if (data.transport !== 'stdio' && agentId === 'claude-code') {
    const oauth: ServerOAuthInput = {
      clientId: data.oauthClientId.trim() || null,
      callbackPort: parseCallbackPort(data.oauthCallbackPort),
    };
    server.oauth = oauth;
  } else if (data.transport !== 'stdio' && agentId === 'opencode') {
    if (data.opencodeOAuthMode === 'disabled') {
      server.oauth = false;
    } else if (data.opencodeOAuthMode === 'default') {
      server.oauth = null;
    } else {
      server.oauth = {
        client_id: data.opencodeOAuthClientId.trim() || null,
        scope: data.opencodeOAuthScope.trim() || null,
      };
    }
  }
  return server;
}

export type { FormData };
export { formToServerInput, serverToForm, emptyForm };

function SecretValueInput({
  value,
  onChange,
  secret,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  secret: boolean;
  placeholder?: string;
  className?: string;
}) {
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    if (!secret) setRevealed(false);
  }, [secret]);

  return (
    <div className="relative flex-1 min-w-0">
      <input
        type={secret && !revealed ? 'password' : 'text'}
        className={`${className ?? 'input font-mono'} pr-8`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={secret && !revealed ? '••••••' : placeholder}
        autoComplete="off"
        spellCheck={false}
      />
      {secret ? (
        <button
          type="button"
          onClick={() => setRevealed((v) => !v)}
          className="absolute right-1 top-1/2 -translate-y-1/2 btn-icon"
          aria-label={revealed ? 'Hide value' : 'Show value'}
          title={revealed ? 'Hide value' : 'Show value'}
        >
          {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </button>
      ) : null}
    </div>
  );
}

export function McpServerForm({
  server,
  agentId,
  saving,
  apiErrors,
  onSave,
  onCancel,
  canToggle = true,
  onDirtyChange,
}: McpServerFormProps) {
  const [data, setData] = useState<FormData>(() => (server ? serverToForm(server) : emptyForm()));
  const [baseline, setBaseline] = useState<string>(() =>
    JSON.stringify(server ? serverToForm(server) : emptyForm()),
  );
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;

  useEffect(() => {
    const next = server ? serverToForm(server) : emptyForm();
    setData(next);
    setBaseline(JSON.stringify(next));
    setTouched(new Set());
  }, [server]);

  const dirty = JSON.stringify(data) !== baseline;
  useEffect(() => {
    onDirtyChangeRef.current?.(dirty);
  }, [dirty]);

  const isCreate = !server;

  function update<K extends keyof FormData>(field: K, value: FormData[K]) {
    setData((prev) => ({ ...prev, [field]: value }));
    setTouched((prev) => new Set(prev).add(field));
  }

  const clientErrors: FieldError[] = [];
  if (!data.name.trim()) {
    clientErrors.push({ field: 'name', message: 'Server name is required' });
  }
  if (data.transport === 'stdio' && !data.command.trim()) {
    clientErrors.push({ field: 'command', message: 'Command is required for stdio transport' });
  }
  if ((data.transport === 'sse' || data.transport === 'http') && !data.url.trim()) {
    clientErrors.push({ field: 'url', message: `URL is required for ${data.transport} transport` });
  }
  if (
    agentId === 'claude-code' &&
    data.transport !== 'stdio' &&
    data.oauthCallbackPort.trim() !== '' &&
    parseCallbackPort(data.oauthCallbackPort) === null
  ) {
    clientErrors.push({
      field: 'oauthCallbackPort',
      message: 'Callback port must be an integer between 1 and 65535',
    });
  }

  const allErrors = [...clientErrors];
  if (apiErrors) {
    for (const e of apiErrors) {
      if (!allErrors.some((c) => c.field === e.field)) allErrors.push(e);
    }
  }

  function getError(field: string): string | undefined {
    return allErrors.find((e) => e.field === field)?.message;
  }
  function hasError(field: string): boolean {
    return !!getError(field) && touched.has(field);
  }

  const canSave = clientErrors.length === 0 && !saving;

  function addArg() {
    setData((prev) => ({ ...prev, args: [...prev.args, ''] }));
  }
  function removeArg(index: number) {
    setData((prev) => ({ ...prev, args: prev.args.filter((_, i) => i !== index) }));
  }
  function updateArg(index: number, value: string) {
    setData((prev) => {
      const args = [...prev.args];
      args[index] = value;
      return { ...prev, args };
    });
  }
  function addEnv() {
    setData((prev) => ({ ...prev, env: [...prev.env, { key: '', value: '' }] }));
  }
  function removeEnv(index: number) {
    setData((prev) => ({ ...prev, env: prev.env.filter((_, i) => i !== index) }));
  }
  function updateEnv(index: number, field: 'key' | 'value', val: string) {
    setData((prev) => ({
      ...prev,
      env: prev.env.map((e, i) => (i === index ? { ...e, [field]: val } : e)),
    }));
  }
  function addHeader() {
    setData((prev) => ({
      ...prev,
      headerEntries: [...(prev.headerEntries ?? []), { key: '', value: '' }],
    }));
  }
  function removeHeader(index: number) {
    setData((prev) => ({
      ...prev,
      headerEntries: (prev.headerEntries ?? []).filter((_, i) => i !== index),
    }));
  }
  function updateHeader(index: number, field: 'key' | 'value', val: string) {
    setData((prev) => ({
      ...prev,
      headerEntries: (prev.headerEntries ?? []).map((h, i) =>
        i === index ? { ...h, [field]: val } : h,
      ),
    }));
  }

  const inputClass = (field: string) =>
    `input font-sans ${hasError(field) ? 'border-border-strong' : ''}`;

  return (
    <div className="card p-6">
      <h3 className="text-lg font-semibold text-fg mb-6">
        {isCreate ? 'Add MCP server' : `Edit ${server?.name}`}
      </h3>

      <div className="space-y-4">
        <div>
          <label className="label">Name</label>
          <input
            type="text"
            className={inputClass('name')}
            value={data.name}
            onChange={(e) => update('name', e.target.value)}
            onBlur={() => setTouched((prev) => new Set(prev).add('name'))}
            placeholder="my-mcp-server"
          />
          {hasError('name') ? <p className="helper text-fg">{getError('name')}</p> : null}
        </div>

        <div>
          <label className="label">Transport</label>
          <div className="flex gap-1 p-0.5 rounded-md border border-border bg-surface-2 w-fit">
            {(['stdio', 'sse', 'http'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => update('transport', t)}
                className={`h-7 px-3 rounded text-xs font-medium transition-colors ${
                  data.transport === t ? 'bg-surface text-fg' : 'text-fg-2 hover:text-fg'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        {data.transport === 'stdio' ? (
          <div>
            <label className="label">Command</label>
            <input
              type="text"
              className={`${inputClass('command')} font-mono`}
              value={data.command}
              onChange={(e) => update('command', e.target.value)}
              onBlur={() => setTouched((prev) => new Set(prev).add('command'))}
              placeholder="npx -y @modelcontextprotocol/server-filesystem"
            />
            {hasError('command') ? <p className="helper text-fg">{getError('command')}</p> : null}
          </div>
        ) : null}

        {data.transport === 'sse' || data.transport === 'http' ? (
          <div>
            <label className="label">URL</label>
            <input
              type="text"
              className={`${inputClass('url')} font-mono`}
              value={data.url}
              onChange={(e) => update('url', e.target.value)}
              onBlur={() => setTouched((prev) => new Set(prev).add('url'))}
              placeholder={
                data.transport === 'http' ? 'http://localhost:3000' : 'https://example.com/sse'
              }
            />
            {hasError('url') ? <p className="helper text-fg">{getError('url')}</p> : null}
          </div>
        ) : null}

        {agentId === 'claude-code' && data.transport !== 'stdio' ? (
          <div>
            <label className="label">OAuth (Claude Code)</label>
            <div className="space-y-2">
              <div>
                <label className="helper">Client ID</label>
                <input
                  type="text"
                  className={`${inputClass('oauthClientId')} font-mono`}
                  value={data.oauthClientId}
                  onChange={(e) => update('oauthClientId', e.target.value)}
                  placeholder="OAuth client ID"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <div>
                <label className="helper">Callback port</label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={65535}
                  step={1}
                  className={`${inputClass('oauthCallbackPort')} font-mono`}
                  value={data.oauthCallbackPort}
                  onChange={(e) => update('oauthCallbackPort', e.target.value)}
                  placeholder="1-65535"
                />
                {hasError('oauthCallbackPort') ? (
                  <p className="helper text-fg">{getError('oauthCallbackPort')}</p>
                ) : null}
              </div>
            </div>
            <p className="helper">Optional OAuth settings for HTTP/SSE. Leave blank to clear.</p>
          </div>
        ) : null}

        {agentId === 'opencode' && data.transport !== 'stdio' ? (
          <div>
            <label className="label">OAuth (opencode)</label>
            <div className="flex gap-1 p-0.5 rounded-md border border-border bg-surface-2 w-fit">
              {(['default', 'disabled', 'custom'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => update('opencodeOAuthMode', mode)}
                  className={`h-7 px-3 rounded text-xs font-medium transition-colors ${
                    data.opencodeOAuthMode === mode
                      ? 'bg-surface text-fg'
                      : 'text-fg-2 hover:text-fg'
                  }`}
                >
                  {mode === 'default' ? 'Default' : mode === 'disabled' ? 'Disabled' : 'Custom'}
                </button>
              ))}
            </div>
            {data.opencodeOAuthMode === 'custom' ? (
              <div className="mt-2 space-y-2">
                <div>
                  <label className="helper">Client ID</label>
                  <input
                    type="text"
                    className={`${inputClass('opencodeOAuthClientId')} font-mono`}
                    value={data.opencodeOAuthClientId}
                    onChange={(e) => update('opencodeOAuthClientId', e.target.value)}
                    placeholder="client_id"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
                <div>
                  <label className="helper">Scope</label>
                  <input
                    type="text"
                    className={`${inputClass('opencodeOAuthScope')} font-mono`}
                    value={data.opencodeOAuthScope}
                    onChange={(e) => update('opencodeOAuthScope', e.target.value)}
                    placeholder="scope"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
              </div>
            ) : null}
            <p className="helper">
              Default removes the oauth field; Disabled writes oauth: false. Do not enter secrets.
            </p>
          </div>
        ) : null}

        {data.transport === 'sse' || data.transport === 'http' ? (
          <div>
            <label className="label">Headers</label>
            <div className="space-y-2">
              {(data.headerEntries ?? []).map((header, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    type="text"
                    className="input w-40 font-mono"
                    value={header.key}
                    onChange={(e) => updateHeader(i, 'key', e.target.value)}
                    placeholder="Authorization"
                  />
                  <span className="text-fg-2 text-sm">=</span>
                  <SecretValueInput
                    value={header.value}
                    onChange={(val) => updateHeader(i, 'value', val)}
                    secret={isSensitiveKey(header.key)}
                    placeholder="value"
                  />
                  <button
                    type="button"
                    onClick={() => removeHeader(i)}
                    className="btn-icon"
                    aria-label="Remove header"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={addHeader}
              className="mt-2 flex items-center gap-1 text-xs text-fg-2 hover:text-fg"
            >
              <Plus className="w-3 h-3" />
              Add header
            </button>
          </div>
        ) : null}

        {data.transport === 'stdio' ? (
          <div>
            <label className="label">Arguments</label>
            <div className="space-y-2">
              {data.args.map((arg, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    type="text"
                    className="input flex-1 font-mono"
                    value={arg}
                    onChange={(e) => updateArg(i, e.target.value)}
                    placeholder={`arg ${i + 1}`}
                  />
                  <button
                    type="button"
                    onClick={() => removeArg(i)}
                    className="btn-icon"
                    aria-label="Remove argument"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={addArg}
              className="mt-2 flex items-center gap-1 text-xs text-fg-2 hover:text-fg"
            >
              <Plus className="w-3 h-3" />
              Add argument
            </button>
          </div>
        ) : null}

        <div>
          <label className="label">Environment variables</label>
          <div className="space-y-2">
            {data.env.map((env, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  type="text"
                  className="input w-40 font-mono"
                  value={env.key}
                  onChange={(e) => updateEnv(i, 'key', e.target.value)}
                  placeholder="KEY"
                />
                <span className="text-fg-2 text-sm">=</span>
                <SecretValueInput
                  value={env.value}
                  onChange={(val) => updateEnv(i, 'value', val)}
                  secret={isSensitiveKey(env.key)}
                  placeholder="value"
                />
                <button
                  type="button"
                  onClick={() => removeEnv(i)}
                  className="btn-icon"
                  aria-label="Remove env var"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={addEnv}
            className="mt-2 flex items-center gap-1 text-xs text-fg-2 hover:text-fg"
          >
            <Plus className="w-3 h-3" />
            Add env var
          </button>
        </div>

        <div className={`flex items-center justify-between ${canToggle ? '' : 'hidden'}`}>
          <label className="text-sm font-medium text-fg">Enabled</label>
          <button
            type="button"
            onClick={() => update('enabled', !data.enabled)}
            role="switch"
            aria-checked={data.enabled}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
              data.enabled ? 'bg-fg' : 'bg-fg-3'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-surface transition-transform ${
                data.enabled ? 'translate-x-4' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>
      </div>

      {apiErrors && apiErrors.length > 0 ? (
        <div className="mt-4 p-3 rounded-md border border-border-strong bg-surface-2">
          <p className="text-xs font-medium text-fg mb-1">Couldn&apos;t save</p>
          {apiErrors.map((err, i) => (
            <p key={i} className="text-xs text-fg-2">
              {err.field === 'root' ? err.message : `${err.field}: ${err.message}`}
            </p>
          ))}
        </div>
      ) : null}

      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="btn-secondary">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onSave(data)}
          disabled={!canSave}
          className="btn-primary"
        >
          {saving ? <Loader className="w-3.5 h-3.5 animate-spin" /> : null}
          {isCreate ? 'Add server' : 'Save changes'}
        </button>
      </div>
    </div>
  );
}
