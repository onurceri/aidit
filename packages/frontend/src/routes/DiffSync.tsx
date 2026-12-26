import { useState, useMemo, useEffect } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Loader,
  PackageOpen,
} from 'lucide-react';
import { useScan } from '../hooks/useScan';
import { useServerCopy, type PendingCopy, type PendingSync } from '../hooks/useServerCopy';
import { ExposureNotice } from '../components/ExposureNotice';
import { ConfirmApplyModal } from '../components/tools/ConfirmApplyModal';
import { CompareSection } from '../components/diff/CompareSection';
import { CopyDialog } from '../components/diff/CopyDialog';
import { DifferentRow } from '../components/diff/DifferentRow';
import { FileSelectors } from '../components/diff/FileSelectors';
import { OnlyInSection } from '../components/diff/OnlyInSection';
import { ServerSummary } from '../components/diff/ServerSummary';
import { EmptyState, Page } from '../components/Layout';
import {
  buildFileOptions,
  compareServers,
  getCopyLosses,
  groupCompared,
  shortNames,
  unavailableAgents,
  type ComparedServer,
} from '../lib/compare';
import { displayPath } from '../lib/paths';

type Side = 'left' | 'right';

const DESCRIPTION = 'See how two config files differ and copy MCP servers between them';

export function DiffSync() {
  const { scanResult, loading, error, refresh } = useScan();
  const { syncing, copyingServer, errors, resetErrors, copy, syncAll } = useServerCopy(refresh);

  const [leftKey, setLeftKey] = useState('');
  const [rightKey, setRightKey] = useState('');
  const [showSame, setShowSame] = useState(false);
  const [pendingSync, setPendingSync] = useState<PendingSync | null>(null);
  const [pendingCopy, setPendingCopy] = useState<PendingCopy | null>(null);

  const fileOptions = useMemo(() => (scanResult ? buildFileOptions(scanResult) : []), [scanResult]);
  const left = fileOptions.find((option) => option.key === leftKey) ?? null;
  const right = fileOptions.find((option) => option.key === rightKey) ?? null;

  useEffect(() => {
    setShowSame(false);
    setPendingCopy(null);
    setPendingSync(null);
    resetErrors();
  }, [leftKey, rightKey, resetErrors]);

  if (!scanResult) {
    return (
      <Page title="Compare & sync" description={DESCRIPTION}>
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader className="w-5 h-5 text-fg-2 animate-spin" />
          </div>
        ) : (
          <div className="card p-4">
            <p className="text-sm text-fg">{error ?? 'No scan result available.'}</p>
          </div>
        )}
      </Page>
    );
  }

  if (fileOptions.length === 0) {
    return (
      <Page title="Compare & sync" description={DESCRIPTION}>
        <EmptyState icon={PackageOpen} title="No config files found">
          Once an agent on this machine has a config file, you can compare it here.
        </EmptyState>
      </Page>
    );
  }

  const renderComparison = () => {
    if (!left || !right) {
      return (
        <EmptyState icon={ArrowRightLeft} title="Choose two files to compare">
          You&apos;ll see which MCP servers differ, and can copy them from one file to the other.
        </EmptyState>
      );
    }

    const sides = { left, right };
    const [leftName, rightName] = shortNames(left, right);
    const names = { left: leftName, right: rightName };
    const rows = compareServers(left.config.mcpServers, right.config.mcpServers);
    const { different, onlyLeft, onlyRight, same } = groupCompared(rows);
    const busy = syncing || copyingServer !== null;
    const other = (side: Side): Side => (side === 'left' ? 'right' : 'left');

    const openCopy = (row: ComparedServer, from: Side) => {
      const to = other(from);
      const server = row[from];
      if (!server) return;
      setPendingCopy({
        serverName: row.name,
        server,
        fromConfig: sides[from].config,
        toConfig: sides[to].config,
        fromLabel: `${sides[from].owner} · ${sides[from].scopeLabel}`,
        toLabel: names[to],
        toOwner: `${sides[to].owner} · ${sides[to].scopeLabel}`,
        losses: getCopyLosses(server, sides[to].config),
      });
    };

    const renderOnlyIn = (side: Side, onlyRows: ComparedServer[]) => (
      <OnlyInSection
        rows={onlyRows}
        side={side}
        fromName={names[side]}
        toName={names[other(side)]}
        to={sides[other(side)]}
        busy={busy}
        copyingServer={copyingServer}
        errors={errors}
        onCopy={(row) => openCopy(row, side)}
        onCopyAll={(serverNames) =>
          setPendingSync({
            fromConfig: sides[side].config,
            toConfig: sides[other(side)].config,
            toLabel: names[other(side)],
            names: serverNames,
          })
        }
      />
    );

    const SameChevron = showSame ? ChevronDown : ChevronRight;

    return (
      <div className="space-y-8">
        {left.config.parseError || right.config.parseError ? (
          <div role="alert" className="card p-3 flex items-start gap-2 border-border-strong">
            <AlertTriangle className="w-4 h-4 text-fg flex-shrink-0 mt-0.5" />
            <p className="text-sm text-fg">
              {left.config.parseError ? leftName : rightName}&apos;s file doesn&apos;t parse. Fix it
              before copying servers.
            </p>
          </div>
        ) : null}

        {rows.length === 0 ? (
          <EmptyState icon={PackageOpen} title="No MCP servers in either file" />
        ) : null}

        {rows.length > 0 && same.length === rows.length ? (
          <EmptyState icon={Check} title="Both files have the same servers">
            There is nothing to copy.
          </EmptyState>
        ) : null}

        {different.length > 0 ? (
          <CompareSection title="Different" count={different.length}>
            {different.map((row) => (
              <DifferentRow
                key={`${leftKey}|${rightKey}|${row.name}`}
                row={row}
                left={left}
                right={right}
                leftName={leftName}
                rightName={rightName}
                busy={busy}
                copying={copyingServer === row.name}
                error={errors.get(row.name)}
                onCopy={(from) => openCopy(row, from)}
              />
            ))}
          </CompareSection>
        ) : null}

        {renderOnlyIn('left', onlyLeft)}
        {renderOnlyIn('right', onlyRight)}

        {same.length > 0 ? (
          <CompareSection
            title="Same in both"
            count={same.length}
            action={
              <button
                type="button"
                onClick={() => setShowSame(!showSame)}
                aria-expanded={showSame}
                aria-label={`${showSame ? 'Hide' : 'Show'} servers that are the same in both`}
                className="btn-ghost btn-sm"
              >
                <SameChevron className="h-3.5 w-3.5" />
                {showSame ? 'Hide' : 'Show'}
              </button>
            }
          >
            {showSame
              ? same.map((row) => <ServerSummary key={row.name} server={row.left!} />)
              : null}
          </CompareSection>
        ) : null}
      </div>
    );
  };

  const count = pendingSync?.names.length ?? 0;

  return (
    <Page title="Compare & sync" description={DESCRIPTION}>
      <div className="space-y-8">
        <FileSelectors
          fileOptions={fileOptions}
          unavailable={unavailableAgents(scanResult)}
          leftKey={leftKey}
          rightKey={rightKey}
          onChange={(nextLeft, nextRight) => {
            setLeftKey(nextLeft);
            setRightKey(nextRight);
          }}
        />
        {renderComparison()}
      </div>

      {pendingSync ? (
        <ConfirmApplyModal
          open
          title={`Copy ${count} servers to ${pendingSync.toLabel}?`}
          description={`${pendingSync.names.join(', ')} will be added to ${displayPath(pendingSync.toConfig.absolutePath)}. A backup is kept.`}
          confirmLabel={`Copy ${count} servers`}
          onConfirm={() => {
            setPendingSync(null);
            void syncAll(pendingSync);
          }}
          onCancel={() => setPendingSync(null)}
        >
          <ExposureNotice
            copies={pendingSync.fromConfig.mcpServers
              .filter((server) => pendingSync.names.includes(server.name))
              .map((server) => ({
                server,
                target: displayPath(pendingSync.toConfig.absolutePath),
              }))}
          />
        </ConfirmApplyModal>
      ) : null}

      {pendingCopy ? (
        <CopyDialog
          pendingCopy={pendingCopy}
          busy={copyingServer !== null}
          onConfirm={(name) => {
            setPendingCopy(null);
            void copy(pendingCopy, name);
          }}
          onCancel={() => setPendingCopy(null)}
        />
      ) : null}
    </Page>
  );
}
