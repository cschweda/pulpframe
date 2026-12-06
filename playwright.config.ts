import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig, devices } from '@playwright/test'

const port = Number(process.env.E2E_PORT ?? 3300)

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: { baseURL: `http://localhost:${port}` },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // Firefox and Safari: the app with folders picked for one visit (Phase 3).
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testMatch: /app-(session|demo|library|reader|frames|settings|help)\.spec\.ts/ },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testMatch: /app-(session|demo|library|reader|frames|settings|help)\.spec\.ts/ },
    // WebKit draws PDF pages on the main thread (pdf.js's renderer worker hangs there, Phase 4).
    { name: 'webkit-pdf', use: { ...devices['Desktop Safari'] }, testMatch: /archive\.spec\.ts/, grep: /PDF pages/ },
  ],
  webServer: [
    {
      command: `pnpm --filter @pulpframe/web dev --port ${port}`,
      url: `http://localhost:${port}`,
      reuseExistingServer: true,
      timeout: 120_000,
    },
    // The sync service (Phase 5), which the dev server passes /sync/ to. Its data is thrown away.
    {
      command: 'node apps/sync/server.mjs',
      url: 'http://127.0.0.1:3920/sync/health',
      reuseExistingServer: true,
      env: { SYNC_DATA: join(tmpdir(), 'pulpframe-e2e-sync') },
    },
  ],
})
