import { defineConfig } from '@playwright/test';

// Not plain localhost: the service worker removes itself there.
const ORIGIN = 'http://chess.localhost:8787';
/** Opens the owner's addresses of the local Worker. The tests read it from here. */
process.env.E2E_ADMIN_KEY = 'only-for-browser-tests';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: 2,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: ORIGIN,
    locale: 'en-US',
    trace: 'retain-on-failure',
    launchOptions: {
      args: [
        '--host-resolver-rules=MAP chess.localhost 127.0.0.1',
        '--no-proxy-server',
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
      ],
    },
  },
  webServer: {
    command: `npm run build && npx wrangler dev --env dev --port 8787 --ip 127.0.0.1 --var ALLOWED_ORIGINS:${ORIGIN} --var ADMIN_KEY:${process.env.E2E_ADMIN_KEY}`,
    url: 'http://127.0.0.1:8787/api/health',
    timeout: 120_000,
    reuseExistingServer: !process.env.CI,
    env: { WRANGLER_SEND_METRICS: 'false' },
  },
});
