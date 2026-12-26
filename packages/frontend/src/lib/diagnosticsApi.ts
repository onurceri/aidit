import { getAuthToken } from '../api/client';

export type DiagnosticCheckStatus = 'ok' | 'warn' | 'error' | 'skipped';
export type DiagnosticCheckId = 'command' | 'env' | 'url' | 'transport' | 'reference';
export type DiagnosticServerStatus = 'ok' | 'warn' | 'error';

export interface DiagnosticServerPayload {
  id: string;
  name: string;
  transport: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled: boolean;
}

export interface ReadinessCheck {
  id: DiagnosticCheckId;
  status: DiagnosticCheckStatus;
  message: string;
  details?: string[];
}

export interface ServerReadiness {
  id: string;
  name: string;
  transport: string;
  enabled: boolean;
  status: DiagnosticServerStatus;
  checks: ReadinessCheck[];
}

export interface ReadinessReport {
  checkedAt: string;
  offline: true;
  summary: { total: number; ok: number; warn: number; error: number };
  servers: ServerReadiness[];
}

export async function runReadinessDiagnostics(
  servers: DiagnosticServerPayload[],
): Promise<ReadinessReport> {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  const token = getAuthToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch('/api/diagnostics/readiness', {
    method: 'POST',
    headers,
    body: JSON.stringify({ servers }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    throw new Error(body.message ?? body.error ?? res.statusText ?? 'Diagnostics failed');
  }
  return (await res.json()) as ReadinessReport;
}
