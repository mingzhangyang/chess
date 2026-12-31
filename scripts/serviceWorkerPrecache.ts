import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

const PLACEHOLDER = 'const BUILD_ASSETS = [];';

/** Lists the hashed build output in the service worker, so one visit is enough to play offline. */
export function injectPrecacheAssets(source: string, assets: readonly string[]): string {
  if (source.split(PLACEHOLDER).length !== 2) {
    throw new Error('sw.js must contain the BUILD_ASSETS placeholder exactly once');
  }
  return source.replace(PLACEHOLDER, () => `const BUILD_ASSETS = ${JSON.stringify(assets)};`);
}

/** The pieces of the 2.5D board come in several materials. All but the default are stored once they are shown. */
export const isPrecached = (file: string) => !file.endsWith('.webp') || file.startsWith('ivory-');

/** Reads the written files rather than the bundle: worker chunks are built separately. */
export function serviceWorkerPrecache(): Plugin {
  let outDir = '';
  return {
    name: 'service-worker-precache',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const assets = readdirSync(path.join(outDir, 'assets')).filter(isPrecached).sort().map((file) => `/assets/${file}`);
      const serviceWorker = path.join(outDir, 'sw.js');
      writeFileSync(serviceWorker, injectPrecacheAssets(readFileSync(serviceWorker, 'utf8'), assets));
    },
  };
}
