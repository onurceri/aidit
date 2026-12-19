#!/usr/bin/env node
import fs from 'node:fs';
const reportPath = process.argv[2];

if (!reportPath) {
  console.error('Usage: node scripts/check-package.mjs <npm-pack-json-file>');
  process.exit(1);
}

let report;
try {
  report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
} catch (error) {
  console.error(`Failed to parse npm pack JSON from ${reportPath}: ${error.message}`);
  process.exit(1);
}

const entries = Array.isArray(report) ? report : [report];
const packed = entries.flatMap((entry) =>
  Array.isArray(entry.files) ? entry.files.map((file) => file.path) : [],
);

function fail(message) {
  console.error(`Package check failed: ${message}`);
  process.exit(1);
}

if (packed.length === 0) fail('npm pack JSON contains no files');

// Keep the distribution boundary independent of package.json so a broadened
// files list cannot silently ship unrelated files from a local build.
const requiredFiles = [
  'package.json',
  'LICENSE',
  'README.md',
  'CHANGELOG.md',
  'bin/aidit.js',
  'packages/backend/dist/index.js',
  'packages/frontend/dist/index.html',
  'packages/frontend/dist/assets/THIRD-PARTY-NOTICES.txt',
];
const allowed = (file) =>
  requiredFiles.includes(file) ||
  /^packages\/backend\/dist\/(?:[\w-]+\/)*[\w-]+\.js$/.test(file) ||
  /^packages\/frontend\/dist\/assets\/[\w.-]+\.(?:js|css|woff2?|ttf|svg)$/.test(file);

const forbidden = [
  [/\.map$/, 'source map artifact'],
  [/(^|\/)(?:\.env(?:\.[^/]*)?|\.npmrc|\.netrc|id_rsa|id_ed25519)$/, 'secret or environment file'],
  [/\.(?:pem|key|p12|pfx)$/, 'secret or key file'],
  [/(^|\/)(?:__tests__|tests?|coverage)(\/|$)/, 'test or coverage artifact'],
  [/\.(?:test|spec)\.[cm]?[jt]sx?$/, 'test source file'],
  [/(^|\/)(?:node_modules|\.github|scripts|src)(\/|$)/, 'unexpected repository directory'],
  [/(^|\/)(?:\.DS_Store|\.gitignore|\.npmignore|pnpm-lock\.yaml)$/, 'unexpected repository file'],
  [/\.(?:db|db-shm|db-wal|sqlite|log|tgz)$/, 'local state or build artifact'],
];

const errors = [];
const seen = new Set();

for (const file of packed) {
  if (typeof file !== 'string' || !file) {
    errors.push('invalid empty or non-string file path');
    continue;
  }
  if (seen.has(file)) errors.push(`duplicate packed file: ${file}`);
  seen.add(file);

  if (file.startsWith('/') || file.startsWith('\\') || file.split('/').includes('..')) {
    errors.push(`unsafe packed path: ${file}`);
    continue;
  }
  if (!allowed(file)) errors.push(`unexpected file outside distribution allowlist: ${file}`);
  for (const [pattern, label] of forbidden) {
    if (pattern.test(file)) errors.push(`forbidden ${label}: ${file}`);
  }
}

for (const file of requiredFiles) {
  if (!seen.has(file)) errors.push(`missing required file: ${file}`);
}

if (!packed.some((file) => /^packages\/frontend\/dist\/assets\/index-[\w-]+\.js$/.test(file))) {
  errors.push('missing frontend JavaScript entry');
}

if (errors.length > 0) {
  console.error('Package check failed:');
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

console.log(
  `Package check passed: ${packed.length} files match the allowlist and required contents.`,
);
