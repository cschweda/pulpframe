#!/usr/bin/env node
/**
 * Start PulpFrame's sync service (sync-server.mjs). On the droplet pm2 runs
 * this (ecosystem.config.cjs); in development `pnpm --filter @pulpframe/sync start`.
 *
 *   SYNC_HOST  default 127.0.0.1 (Nginx passes /sync/ to it)
 *   SYNC_PORT  default 3920
 *   SYNC_DATA  default ./data (the droplet: ~/pulpframe-sync-data)
 */
import { createSyncServer, VERSION } from './sync-server.mjs'

const host = process.env.SYNC_HOST || '127.0.0.1'
const port = Number(process.env.SYNC_PORT || 3920)
const data = process.env.SYNC_DATA || new URL('./data', import.meta.url).pathname

const { server, counts, flushState } = await createSyncServer({ data })
server.listen(port, host, () => console.log(`PulpFrame sync ${VERSION} on http://${host}:${port}`))

// Counts only, never IDs or addresses.
setInterval(() => console.log('sync counts', JSON.stringify(counts)), 3600_000).unref()

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    // The limits' state first, so a restart doesn't forgive anyone.
    void flushState().finally(() => server.close(() => process.exit(0)))
    setTimeout(() => process.exit(0), 4000).unref()
  })
}
