import { useMemo, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, CircleAlert, Loader, Shield } from 'lucide-react';
import type {
  ReadinessReport,
  ServerReadiness,
  DiagnosticCheckStatus,
} from '../../lib/diagnosticsApi';
import type { TargetConfig } from '../../lib/targetConfigs';
import { diagnosticId } from '../../lib/targetConfigs';
import { displayPath } from '../../lib/paths';
import { relativeTime } from '../../lib/time';

interface DiagnosticsPanelProps {
  configs: TargetConfig[];
  report: ReadinessReport | null;
  loading: boolean;
  error: string | null;
  onRun: () => void;
}

type StatusFilter = 'all' | 'error' | 'warn' | 'ok';

/** Problems come first, so the ones in the summary are easy to find. */
const STATUS_ORDER: Record<ServerReadiness['status'], number> = { error: 0, warn: 1, ok: 2 };

function statusDotClass(status: DiagnosticCheckStatus | ServerReadiness['status']): string {
  if (status === 'ok') return 'status-ok';
  if (status === 'warn') return 'status-warn';
  if (status === 'error') return 'status-err';
  return 'status-off';
}

function StatusIcon({ status }: { status: ServerReadiness['status'] }) {
  if (status === 'ok') return <CheckCircle2 className="h-4 w-4 text-fg" />;
  if (status === 'warn') return <AlertTriangle className="h-4 w-4 text-fg-2" />;
  return <CircleAlert className="h-4 w-4 text-fg" />;
}

function CheckRow({ check }: { check: ServerReadiness['checks'][number] }) {
  return (
    <div className="flex items-start gap-2 py-1.5">
      <span className={`mt-[5px] status-dot ${statusDotClass(check.status)}`} />
      <span className="w-20 flex-shrink-0 text-[11px] leading-4 uppercase tracking-wider text-fg-3">
        {check.id}
      </span>
      <div className="min-w-0 flex-1">
        <p className="break-words text-xs text-fg">{check.message}</p>
        {check.details && check.details.length > 0 ? (
          <ul className="mt-1 space-y-0.5">
            {check.details.map((detail, index) => (
              <li key={index} className="font-mono text-[11px] text-fg-2 break-all">
                {detail}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

export function DiagnosticsPanel({
  configs,
  report,
  loading,
  error,
  onRun,
}: DiagnosticsPanelProps) {
  const [filter, setFilter] = useState<StatusFilter>('all');

  const metaById = useMemo(() => {
    const map = new Map<string, { label: string; path: string }>();
    for (const config of configs) {
      for (const server of config.servers) {
        map.set(diagnosticId(config, server.name), {
          label: config.label,
          path: config.absolutePath,
        });
      }
    }
    return map;
  }, [configs]);

  const filtered = useMemo(() => {
    if (!report) return [];
    if (filter === 'all') {
      return [...report.servers].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
    }
    return report.servers.filter((server) => server.status === filter);
  }, [report, filter]);

  return (
    <div className="space-y-4">
      <div className="card p-5 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-border bg-surface-2">
            <Shield className="h-4 w-4 text-fg" strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-fg">Offline MCP readiness checks</h2>
            <p className="mt-0.5 text-xs text-fg-2 max-w-2xl">
              Checks command availability on your local PATH, missing environment variables, and URL
              syntax. Commands are never executed and no network request is made.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onRun}
          disabled={loading || configs.length === 0}
          className="btn-primary flex-shrink-0"
          title={configs.length === 0 ? 'No config files to check' : 'Run offline checks'}
        >
          {loading ? (
            <Loader className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Activity className="h-3.5 w-3.5" />
          )}
          {report ? 'Re-run checks' : 'Run diagnostics'}
        </button>
      </div>

      {error ? (
        <div className="card p-4 flex items-start gap-2 border-border-strong">
          <AlertTriangle className="h-4 w-4 flex-shrink-0 text-fg-2 mt-0.5" />
          <p className="text-sm text-fg">{error}</p>
        </div>
      ) : null}

      {!report && !loading ? (
        <div className="card px-6 py-12 text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-surface-2">
            <Activity className="h-5 w-5 text-fg-2" strokeWidth={1.5} />
          </div>
          <h3 className="text-sm font-semibold text-fg">No diagnostics run yet</h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-fg-2">
            {configs.length === 0
              ? 'Scan found no config files to inspect. Add agents or custom paths first.'
              : `Run the checks against ${configs.reduce((n, c) => n + c.servers.length, 0)} configured MCP server${configs.reduce((n, c) => n + c.servers.length, 0) === 1 ? '' : 's'} across ${configs.length} file${configs.length === 1 ? '' : 's'}.`}
          </p>
        </div>
      ) : null}

      {loading && !report ? (
        <div className="card px-6 py-12 flex items-center justify-center gap-2 text-sm text-fg-2">
          <Loader className="h-4 w-4 animate-spin" />
          Checking local configuration…
        </div>
      ) : null}

      {report ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="stat">
              <div className="stat-value">{report.summary.total}</div>
              <div className="stat-label">Servers checked</div>
            </div>
            <div className="stat">
              <div className="stat-value">{report.summary.ok}</div>
              <div className="stat-label">Ready</div>
            </div>
            <div className="stat">
              <div className="stat-value">{report.summary.warn}</div>
              <div className="stat-label">Warnings</div>
            </div>
            <div className="stat">
              <div className="stat-value">{report.summary.error}</div>
              <div className="stat-label">Errors</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="segmented" role="group" aria-label="Filter diagnostics">
              {(['all', 'error', 'warn', 'ok'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setFilter(value)}
                  className={`segment ${filter === value ? 'segment-active' : ''}`}
                >
                  {value === 'all'
                    ? 'All'
                    : value === 'error'
                      ? 'Errors'
                      : value === 'warn'
                        ? 'Warnings'
                        : 'Ready'}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-fg-3">
              Checked {relativeTime(report.checkedAt)} · offline
            </span>
          </div>

          {report.summary.total === 0 ? (
            <div className="card px-6 py-10 text-center text-sm text-fg-2">
              There are no MCP servers in the scanned config files yet.
            </div>
          ) : filtered.length === 0 ? (
            <div className="card px-6 py-10 text-center text-sm text-fg-2">
              No servers with this status.
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map((server) => {
                const meta = metaById.get(server.id);
                return (
                  <div key={server.id} className="card overflow-hidden">
                    <div className="flex items-start gap-3 px-4 py-3 border-b border-border bg-surface-2">
                      <StatusIcon status={server.status} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-medium text-fg">{server.name}</span>
                          <span className="badge">{server.transport || 'unknown'}</span>
                          {server.enabled ? null : <span className="badge-outline">disabled</span>}
                          <span className="badge-outline">{server.status}</span>
                        </div>
                        {meta ? (
                          <p className="mt-0.5 font-mono text-[11px] text-fg-3 truncate">
                            {meta.label} · {displayPath(meta.path)}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <div className="px-4 py-2 divide-y divide-border">
                      {server.checks.map((check) => (
                        <CheckRow key={check.id} check={check} />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
