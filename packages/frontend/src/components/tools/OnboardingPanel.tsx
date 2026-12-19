import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  CircleAlert,
  Rocket,
  Shield,
} from 'lucide-react';
import type { ScanResult } from '../../api/client';
import type { ReadinessReport } from '../../lib/diagnosticsApi';
import type { TargetConfig } from '../../lib/targetConfigs';
import { loadStoredProfiles } from '../../lib/profile';
import { displayPath } from '../../lib/paths';

type OnboardingTab = 'diagnostics' | 'templates' | 'profiles';

interface OnboardingPanelProps {
  scanResult: ScanResult | null;
  configs: TargetConfig[];
  report: ReadinessReport | null;
  diagnosticsLoading: boolean;
  onRunDiagnostics: () => void;
  onNavigate: (tab: OnboardingTab) => void;
}

type StepState = 'done' | 'todo' | 'attention';

function StepIcon({ state }: { state: StepState }) {
  if (state === 'done') return <CheckCircle2 className="h-4 w-4 text-fg" />;
  if (state === 'attention') return <AlertTriangle className="h-4 w-4 text-fg" />;
  return <CircleAlert className="h-4 w-4 text-fg-3" />;
}

export function OnboardingPanel({
  scanResult,
  configs,
  report,
  diagnosticsLoading,
  onRunDiagnostics,
  onNavigate,
}: OnboardingPanelProps) {
  const foundAgents = useMemo(
    () => (scanResult?.agents ?? []).filter((agent) => agent.found),
    [scanResult],
  );
  const writableConfigs = configs.filter((config) => config.canAddServers);
  const totalServers = configs.reduce((n, config) => n + config.servers.length, 0);
  const enabledServers = configs.reduce(
    (n, config) => n + config.servers.filter((server) => server.enabled).length,
    0,
  );
  const filesWithServers = configs.filter((config) => config.servers.length > 0).length;
  const profileCount = loadStoredProfiles().length;

  const step1: StepState = configs.length > 0 ? 'done' : 'todo';
  const step2: StepState = totalServers > 0 ? 'done' : 'todo';
  const step3: StepState = !report
    ? 'todo'
    : report.summary.total > 0 && report.summary.error === 0 && report.summary.warn === 0
      ? 'done'
      : 'attention';
  const step4: StepState = profileCount > 0 ? 'done' : 'todo';
  const completed = [step1, step2, step3, step4].filter((state) => state === 'done').length;
  const progress = Math.round((completed / 4) * 100);

  const steps: {
    title: string;
    state: StepState;
    body: string;
    action?: ReactNode;
  }[] = [
    {
      title: 'Discover local agent configs',
      state: step1,
      body:
        configs.length > 0
          ? `${foundAgents.length} agent${foundAgents.length === 1 ? '' : 's'} found with ${configs.length} config file${configs.length === 1 ? '' : 's'} (${writableConfigs.length} support structured edits).`
          : 'No agent config files were found yet. Add a custom path or point project scanning at your workspace.',
      action:
        configs.length > 0 ? (
          <Link to="/" className="btn-secondary btn-sm">
            View agents
            <ArrowRight className="h-3 w-3" />
          </Link>
        ) : (
          <Link to="/settings/paths" className="btn-secondary btn-sm">
            Open path settings
            <ArrowRight className="h-3 w-3" />
          </Link>
        ),
    },
    {
      title: 'Configure MCP servers',
      state: step2,
      body:
        totalServers > 0
          ? `${totalServers} server${totalServers === 1 ? '' : 's'} across ${filesWithServers} file${filesWithServers === 1 ? '' : 's'} (${enabledServers} enabled). Add templates or copy an existing server to more files.`
          : 'Add a server from a template or copy one from another config file. All writes are backed up first.',
      action:
        writableConfigs.length > 0 ? (
          <button
            type="button"
            onClick={() => onNavigate('templates')}
            className="btn-secondary btn-sm"
          >
            Open templates
            <ArrowRight className="h-3 w-3" />
          </button>
        ) : (
          <Link to="/mcp" className="btn-secondary btn-sm">
            Open MCP servers
            <ArrowRight className="h-3 w-3" />
          </Link>
        ),
    },
    {
      title: 'Run offline readiness checks',
      state: step3,
      body:
        report === null
          ? 'Check that commands exist on PATH, environment variables are filled, and remote URLs are valid — without running commands or using the network.'
          : report.summary.error === 0 && report.summary.warn === 0
            ? `All ${report.summary.total} server${report.summary.total === 1 ? '' : 's'} passed the last offline check.`
            : `${report.summary.error} error${report.summary.error === 1 ? '' : 's'} and ${report.summary.warn} warning${report.summary.warn === 1 ? '' : 's'} found across ${report.summary.total} server${report.summary.total === 1 ? '' : 's'}. Review them before starting agents.`,
      action: (
        <button
          type="button"
          onClick={() => {
            onRunDiagnostics();
            onNavigate('diagnostics');
          }}
          disabled={diagnosticsLoading || configs.length === 0}
          className="btn-secondary btn-sm"
        >
          {report ? 'View / re-run checks' : 'Run checks'}
          <ArrowRight className="h-3 w-3" />
        </button>
      ),
    },
    {
      title: 'Create a portable profile',
      state: step4,
      body:
        profileCount > 0
          ? `${profileCount} redacted profile${profileCount === 1 ? '' : 's'} saved locally. Export one to reuse the same server set on another machine.`
          : 'Group selected servers into a named, redacted profile. Sensitive values become placeholders and are never stored in your browser.',
      action: (
        <button
          type="button"
          onClick={() => onNavigate('profiles')}
          className="btn-secondary btn-sm"
        >
          {profileCount > 0 ? 'Manage profiles' : 'Open profiles'}
          <ArrowRight className="h-3 w-3" />
        </button>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-border bg-surface-2">
              <Rocket className="h-4 w-4 text-fg" strokeWidth={1.75} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-fg">Guided setup</h2>
              <p className="mt-0.5 text-xs text-fg-2">
                A quick checklist for getting your local agent configs in shape.
              </p>
            </div>
          </div>
          <div className="text-right">
            <div className="text-2xl font-semibold tabular-nums text-fg">
              {completed}
              <span className="text-sm font-normal text-fg-3"> / 4</span>
            </div>
            <div className="text-[11px] text-fg-3">steps complete</div>
          </div>
        </div>
        <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
          <div className="h-full bg-fg transition-all" style={{ width: `${progress}%` }} />
        </div>
      </div>

      <div className="space-y-2">
        {steps.map((step, index) => (
          <div key={step.title} className="card p-4">
            <div className="flex items-start gap-3">
              <div
                className={`mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border text-[11px] font-medium ${
                  step.state === 'done'
                    ? 'border-fg bg-fg text-accent-fg'
                    : step.state === 'attention'
                      ? 'border-border-strong bg-surface-2 text-fg'
                      : 'border-border bg-surface text-fg-3'
                }`}
              >
                {step.state === 'done' ? <Check className="h-3.5 w-3.5" /> : index + 1}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-medium text-fg">{step.title}</h3>
                  <StepIcon state={step.state} />
                </div>
                <p className="mt-1 text-xs text-fg-2 leading-relaxed">{step.body}</p>
                {step.action ? <div className="mt-3">{step.action}</div> : null}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="card p-4">
        <div className="flex items-start gap-2">
          <Shield className="mt-0.5 h-4 w-4 flex-shrink-0 text-fg-2" />
          <div>
            <h3 className="heading-section">Local-only by design</h3>
            <ul className="mt-1.5 space-y-1 text-xs text-fg-2">
              <li>
                • aidit reads and writes config files on this machine and stores state in
                ~/.config/aidit.
              </li>
              <li>
                • Every write creates a backup first; profile export redacts token, key and auth
                fields.
              </li>
              <li>
                • Diagnostics only inspect PATH files, environment variable names and URL syntax.
              </li>
            </ul>
          </div>
        </div>
      </div>

      {configs.length > 0 ? (
        <div className="card p-4">
          <h3 className="heading-section mb-2">Discovered files</h3>
          <div className="space-y-1">
            {configs.slice(0, 8).map((config) => (
              <div key={config.key} className="flex items-center gap-2 text-xs">
                <span className="badge">{config.label}</span>
                <span className="font-mono text-fg-3 truncate" title={config.absolutePath}>
                  {displayPath(config.absolutePath)}
                </span>
                <span className="ml-auto text-fg-3 tabular-nums flex-shrink-0">
                  {config.servers.length} srv
                </span>
              </div>
            ))}
            {configs.length > 8 ? (
              <p className="text-[11px] text-fg-3 pt-1">+ {configs.length - 8} more files</p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
