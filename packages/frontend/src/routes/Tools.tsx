import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Activity, FileJson, KeyRound, Layers, Loader, Rocket, AlertTriangle } from 'lucide-react';
import { Page, EmptyState } from '../components/Layout';
import { useToast } from '../context/ToastContext';
import { useScan } from '../hooks/useScan';
import { getTargetConfigs, diagnosticId, type TargetConfig } from '../lib/targetConfigs';
import type { DiagnosticServerPayload, ReadinessReport } from '../lib/diagnosticsApi';
import { runReadinessDiagnostics } from '../lib/diagnosticsApi';
import { OnboardingPanel } from '../components/tools/OnboardingPanel';
import { DiagnosticsPanel } from '../components/tools/DiagnosticsPanel';
import { TemplatesPanel } from '../components/tools/TemplatesPanel';
import { SecurityPanel } from '../components/tools/SecurityPanel';
import { ProfilesPanel } from '../components/tools/ProfilesPanel';

type ToolsTab = 'onboarding' | 'diagnostics' | 'templates' | 'profiles' | 'security';

const TABS: { id: ToolsTab; label: string; icon: typeof Activity }[] = [
  { id: 'onboarding', label: 'Onboarding', icon: Rocket },
  { id: 'diagnostics', label: 'Diagnostics', icon: Activity },
  { id: 'templates', label: 'Templates & bulk', icon: Layers },
  { id: 'profiles', label: 'Profiles', icon: FileJson },
  { id: 'security', label: 'Security', icon: KeyRound },
];

function buildDiagnosticPayload(configs: TargetConfig[]): DiagnosticServerPayload[] {
  const payload: DiagnosticServerPayload[] = [];
  for (const config of configs) {
    for (const server of config.servers) {
      payload.push({
        id: diagnosticId(config, server.name),
        name: server.name,
        transport: server.transport,
        command: server.command,
        args: server.args,
        env: server.env,
        url: server.url,
        headers: server.headers,
        enabled: server.enabled,
      });
    }
  }
  return payload;
}

export function Tools() {
  const { scanResult, loading, error } = useScan();
  const { addToast } = useToast();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((item) => item.id === params.get('tab'))?.id ?? 'onboarding';
  const setTab = (next: ToolsTab) => setParams({ tab: next }, { replace: true });
  const [report, setReport] = useState<ReadinessReport | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [diagnosticsError, setDiagnosticsError] = useState<string | null>(null);

  const configs = useMemo(() => getTargetConfigs(scanResult), [scanResult]);

  const runDiagnostics = useCallback(async () => {
    if (configs.length === 0) {
      setReport({
        checkedAt: new Date().toISOString(),
        offline: true,
        summary: { total: 0, ok: 0, warn: 0, error: 0 },
        servers: [],
      });
      setDiagnosticsError(null);
      return;
    }
    setDiagnosticsLoading(true);
    setDiagnosticsError(null);
    try {
      const result = await runReadinessDiagnostics(buildDiagnosticPayload(configs));
      setReport(result);
      // The checks take a few milliseconds and often return the same report, so say that they ran.
      const { total, ok, warn, error: failed } = result.summary;
      addToast(
        'success',
        `Checked ${total} server${total === 1 ? '' : 's'}: ${ok} ready, ${warn} warning${warn === 1 ? '' : 's'}, ${failed} error${failed === 1 ? '' : 's'}`,
      );
    } catch (err) {
      setDiagnosticsError(err instanceof Error ? err.message : 'Diagnostics failed');
    } finally {
      setDiagnosticsLoading(false);
    }
  }, [configs, addToast]);

  const description =
    'Local diagnostics, guided setup, MCP templates, portable profiles and exposed keys';
  const writableCount = configs.filter((config) => config.canAddServers).length;

  return (
    <Page title="Tools" description={description}>
      {loading && !scanResult ? (
        <div className="card px-6 py-16 flex items-center justify-center">
          <Loader className="w-5 h-5 text-fg-2 animate-spin" />
        </div>
      ) : !scanResult ? (
        <div className="card">
          <EmptyState icon={AlertTriangle} title="Couldn't load scan results">
            {error ?? 'No scan result available.'}
          </EmptyState>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border">
            <div className="tabs flex-wrap border-b-0" role="tablist" aria-label="Tools sections">
              {TABS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  onClick={() => setTab(item.id)}
                  className={`tab inline-flex items-center gap-1.5 ${tab === item.id ? 'tab-active' : ''}`}
                >
                  <item.icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              ))}
            </div>
            <span className="hidden text-[11px] text-fg-3 sm:inline">
              {configs.length} config file{configs.length === 1 ? '' : 's'} · {writableCount}{' '}
              writable
            </span>
          </div>

          {tab === 'onboarding' ? (
            <OnboardingPanel
              scanResult={scanResult}
              configs={configs}
              report={report}
              diagnosticsLoading={diagnosticsLoading}
              onRunDiagnostics={() => void runDiagnostics()}
              onNavigate={(next) => setTab(next)}
            />
          ) : null}
          {tab === 'diagnostics' ? (
            <DiagnosticsPanel
              configs={configs}
              report={report}
              loading={diagnosticsLoading}
              error={diagnosticsError}
              onRun={() => void runDiagnostics()}
            />
          ) : null}
          {tab === 'templates' ? <TemplatesPanel configs={configs} /> : null}
          {tab === 'security' ? <SecurityPanel scanResult={scanResult} /> : null}
          {tab === 'profiles' ? <ProfilesPanel configs={configs} /> : null}
        </div>
      )}
    </Page>
  );
}
