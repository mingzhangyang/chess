import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/** The commit of the published version. The GPL asks for the exact source. */
const SOURCE_COMMITS: Record<string, string> = {
  // The tag v19.0.2 of the repository.
  'stockfish@19.0.2': '6ab3d63f7fe06d609b113f1caff2eac039542843',
};

interface PackageManifest {
  name: string;
  version: string;
  license?: string;
  repository?: string | { url: string };
  dependencies?: Record<string, string>;
}

function readManifest(directory: string): PackageManifest {
  return JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')) as PackageManifest;
}

/** Finds a dependency the way Node does: next to its parent first, then further up. */
function findPackage(name: string, from: string): string {
  for (let directory = from; ; directory = path.dirname(directory)) {
    const candidate = path.join(directory, 'node_modules', name);
    if (existsSync(path.join(candidate, 'package.json'))) return candidate;
    if (directory === path.dirname(directory)) throw new Error(`Cannot find ${name}, required by ${from}`);
  }
}

function sourceUrl({ name, version, repository }: PackageManifest): string {
  const url = (typeof repository === 'string' ? repository : repository?.url ?? '')
    .replace(/^git\+/, '')
    .replace(/^(github:|git:\/\/github\.com\/|git@github\.com:)/, 'https://github.com/')
    .replace(/^(?=[\w-]+\/[\w.-]+$)/, 'https://github.com/')
    .replace(/\.git$/, '');
  const commit = SOURCE_COMMITS[`${name}@${version}`];
  return commit ? `${url}/tree/${commit}` : url;
}

export function buildThirdPartyNotices(root: string): string {
  const notices = new Map<string, string>();
  const visit = (parent: string) => {
    for (const name of Object.keys(readManifest(parent).dependencies ?? {})) {
      const directory = findPackage(name, parent);
      const manifest = readManifest(directory);
      const title = `${manifest.name} ${manifest.version}`;
      if (notices.has(title)) continue;
      const licenseFile = readdirSync(directory).find((file) => /^(licen[cs]e|copying)/i.test(file));
      if (!licenseFile) throw new Error(`${title} has no license file. Check its terms before shipping it.`);
      if (/^A?GPL/.test(manifest.license ?? '') && !SOURCE_COMMITS[`${manifest.name}@${manifest.version}`]) {
        throw new Error(`${title} is under the GPL. Add the commit it was built from to SOURCE_COMMITS.`);
      }
      notices.set(title, [
        title,
        `License: ${manifest.license ?? 'see below'}`,
        `Source: ${sourceUrl(manifest)}`,
        '',
        readFileSync(path.join(directory, licenseFile), 'utf8').trim(),
      ].join('\n'));
      visit(directory);
    }
  };
  visit(root);
  return [
    'This app includes the following third-party software.',
    ...[...notices.keys()].sort().map((title) => notices.get(title)),
  ].join(`\n\n${'='.repeat(78)}\n\n`) + '\n';
}

/** Publishes the licenses of everything the build ships. */
export function thirdPartyNotices(): Plugin {
  let root = '';
  return {
    name: 'third-party-notices',
    apply: 'build',
    configResolved(config) {
      root = config.root;
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'third-party-notices.txt', source: buildThirdPartyNotices(root) });
    },
  };
}
