import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

type PackageJson = {
  name?: unknown;
  version?: unknown;
  license?: unknown;
  licenses?: unknown;
};

type BundledPackage = {
  name: string;
  version: string;
  license?: string;
  files: Array<{ name: string; text: string }>;
};

const LICENSE_FILE_RE =
  /^(?:licen[cs]e|copying|notice|third[-_. ]?party[-_. ]?notices?)(?:[._-].*)?$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeLicenseField(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  if (Array.isArray(value)) {
    const names = value
      .map((item) => {
        if (typeof item === 'string') return item;
        return isRecord(item) && typeof item.type === 'string' ? item.type : null;
      })
      .filter((item): item is string => Boolean(item));
    return names.length > 0 ? names.join(', ') : undefined;
  }
  if (isRecord(value) && typeof value.type === 'string') {
    return value.type;
  }
  return undefined;
}

function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim();
}

function findPackage(filePath: string): { root: string; pkg: PackageJson } | null {
  let dir = dirname(filePath);
  for (;;) {
    const packageJsonPath = join(dir, 'package.json');
    try {
      if (statSync(packageJsonPath).isFile()) {
        const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf-8')) as PackageJson;
        if (typeof pkg.name === 'string' && typeof pkg.version === 'string') {
          return { root: dir, pkg };
        }
      }
    } catch {
      // Ignore malformed or unreadable package.json files and keep walking up.
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function readLicenseFiles(packageRoot: string): Array<{ name: string; text: string }> {
  let entries: string[];
  try {
    entries = readdirSync(packageRoot)
      .filter((name) => LICENSE_FILE_RE.test(name))
      .sort();
  } catch {
    return [];
  }

  const files: Array<{ name: string; text: string }> = [];
  for (const name of entries) {
    const filePath = join(packageRoot, name);
    try {
      if (!statSync(filePath).isFile()) continue;
      const text = normalizeText(readFileSync(filePath, 'utf-8'));
      if (text) {
        files.push({ name, text });
      }
    } catch {
      // Ignore unreadable license files; metadata still records the license.
    }
  }
  return files;
}

function collectBundledPackages(moduleIds: Iterable<string>): Map<string, BundledPackage> {
  const packages = new Map<string, BundledPackage>();
  const visitedRoots = new Set<string>();

  for (const rawId of moduleIds) {
    if (!rawId || rawId.startsWith('\0')) continue;
    const queryIndex = rawId.indexOf('?');
    const filePath = queryIndex >= 0 ? rawId.slice(0, queryIndex) : rawId;
    if (!filePath.split(/[\\/]/).includes('node_modules')) continue;

    const found = findPackage(filePath);
    if (!found || visitedRoots.has(found.root)) continue;
    visitedRoots.add(found.root);

    const { pkg, root } = found;
    if (typeof pkg.name !== 'string' || typeof pkg.version !== 'string') continue;
    const key = `${pkg.name}\0${pkg.version}`;
    if (packages.has(key)) continue;

    packages.set(key, {
      name: pkg.name,
      version: pkg.version,
      license: normalizeLicenseField(pkg.license ?? pkg.licenses),
      files: readLicenseFiles(root),
    });
  }

  return packages;
}

function renderNotices(packages: BundledPackage[]): string {
  const lines: string[] = [
    'THIRD-PARTY SOFTWARE NOTICES',
    '============================',
    '',
    'The aidit frontend bundles the third-party packages listed below.',
    'Their license texts are reproduced from each package root.',
    '',
  ];

  for (const pkg of packages) {
    lines.push('='.repeat(80));
    lines.push(`${pkg.name} ${pkg.version}`);
    if (pkg.license) {
      lines.push(`License: ${pkg.license}`);
    }
    lines.push('-'.repeat(80));
    if (pkg.files.length === 0) {
      lines.push('No license file was included in this package.');
    } else {
      for (const file of pkg.files) {
        lines.push(`[${file.name}]`);
        lines.push(file.text);
        lines.push('');
      }
      lines.pop();
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

export function thirdPartyNotices(): Plugin {
  return {
    name: 'aidit-third-party-notices',
    generateBundle(_options, bundle) {
      const moduleIds = new Set<string>();
      for (const output of Object.values(bundle)) {
        if (output.type === 'chunk') {
          for (const id of output.moduleIds) {
            moduleIds.add(id);
          }
        }
      }

      const packages = [...collectBundledPackages(moduleIds).values()].sort((a, b) =>
        a.name === b.name ? (a.version < b.version ? -1 : 1) : a.name < b.name ? -1 : 1,
      );

      this.emitFile({
        type: 'asset',
        fileName: 'assets/THIRD-PARTY-NOTICES.txt',
        source: renderNotices(packages),
      });
    },
  };
}
