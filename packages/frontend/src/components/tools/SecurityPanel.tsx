import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { ScanResult } from '../../api/client';
import { REASON_TEXT, buildExposureReport } from '../../lib/exposure';
import { displayPath } from '../../lib/paths';

/** Lists where a key may be stored in plain text. Shows names and places, never values. */
export function SecurityPanel({ scanResult }: { scanResult: ScanResult }) {
  const report = useMemo(() => buildExposureReport(scanResult), [scanResult]);
  const { findings, serverCount, references, secretReferences, uncheckedPaths } = report;
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

  return (
    <div className="space-y-4">
      <section className="card space-y-2 p-4" aria-label="Result">
        <h2 className="heading-section">
          {findings.length === 0
            ? 'No plain text keys recognised'
            : `${plural(findings.length, 'field')} may hold a key in plain text`}
        </h2>
        <p className="text-xs text-fg-2">
          Checked env values, headers and URLs of {plural(serverCount, 'MCP server')}.{' '}
          {findings.length === 0
            ? 'This does not mean that your settings are safe: aidit only knows common names and key formats.'
            : 'aidit goes by common names and key formats, so it can be wrong and can miss some.'}
        </p>
        {references > 0 ? (
          <p className="text-xs text-fg-2">
            {plural(references, 'field')} {references === 1 ? 'uses' : 'use'} a reference such as{' '}
            <code className="code">{'${NAME}'}</code> instead of a key. aidit did not check whether{' '}
            {references === 1 ? 'it works' : 'they work'}.
          </p>
        ) : null}
        {uncheckedPaths.length > 0 ? (
          <p role="alert" className="break-all text-xs text-fg">
            Not checked, because the file could not be read:{' '}
            {uncheckedPaths.map(displayPath).join(', ')}
          </p>
        ) : null}
      </section>

      {findings.length > 0 ? (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border text-fg-3">
              <tr>
                {['Agent', 'Server', 'Field', 'Scope and file', 'Why'].map((title) => (
                  <th key={title} scope="col" className="px-4 py-2 font-medium">
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {findings.map((finding) => (
                <tr key={finding.key} className="align-top text-fg">
                  <td className="px-4 py-2">{finding.agent}</td>
                  <td className="px-4 py-2 font-medium">
                    <span className="block min-w-32 wrap-anywhere">{finding.server}</span>
                  </td>
                  <td className="px-4 py-2 font-mono">
                    <span className="block min-w-32 wrap-anywhere">{finding.field}</span>
                  </td>
                  <td className="px-4 py-2">
                    {finding.scope === 'global' ? 'Global' : 'Project'}
                    <span className="block min-w-40 wrap-anywhere font-mono text-fg-3">
                      {displayPath(finding.path)}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-fg-2">
                    <span className="block min-w-40">{REASON_TEXT[finding.reason]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {secretReferences.length > 0 ? (
        <section className="card space-y-2 p-4 text-xs" aria-label="Secret references">
          <h2 className="heading-section">
            <code className="code">secret://</code> references, not verified
          </h2>
          <p className="text-fg-2">
            aidit only recognises the notation. It does not look the key up or check that it exists.
            The tool that reads the file, or the program that starts it, must replace the reference
            at runtime. Otherwise the server receives it as plain text.
          </p>
          <ul className="divide-y divide-border">
            {secretReferences.map((item) => (
              <li key={item.key} className="py-1.5 text-fg">
                {item.agent} · <span className="font-medium">{item.server}</span>:{' '}
                <span className="font-mono">{item.fields.join(', ')}</span>
                <span className="block break-all font-mono text-fg-3">
                  {displayPath(item.path)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="card space-y-2 p-4 text-xs text-fg-2" aria-label="Good to know">
        <p>
          This page only shows names and places. No key was tested, sent or changed. You can edit a
          server on the{' '}
          <Link to="/mcp" className="text-fg underline">
            MCP servers page
          </Link>
          .
        </p>
        <p>
          Replacing a key does not remove it everywhere: aidit&apos;s backups and write history can
          still contain old values, and aidit does not delete or rewrite them. If a key may have
          been seen by others, revoke it where you got it.
        </p>
        <p>
          The raw editor, the history and the <code className="code">aidit scan</code> command show
          config files with their real values. Command arguments and OAuth settings are not checked
          here.
        </p>
      </section>
    </div>
  );
}
