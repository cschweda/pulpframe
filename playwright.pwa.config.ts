import { defineConfig, devices } from '@playwright/test'

/**
 * Offline tests (Phase 3 step 2) run against the production build, since the
 * service worker only exists there: `pnpm test:pwa` builds the app and serves
 * it as static files.
 */
const port = Number(process.env.PWA_PORT ?? 3400)

export default defineConfig({
  testDir: 'e2e',
  testMatch: /\.pwa\.ts$/,
  timeout: 90_000,
  use: { baseURL: `http://localhost:${port}`, ...devices['Desktop Chrome'] },
  webServer: {
    command: `pnpm generate && node scripts/serve-static.mjs ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
  },
})
