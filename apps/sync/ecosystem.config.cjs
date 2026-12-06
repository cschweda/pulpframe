// pm2's settings for the sync service on the droplet (deploy/forge-deploy.sh
// starts it). Runs from Forge's `current` release; its data lives outside the
// releases, so a deploy never touches it.
const home = process.env.HOME || '/home/forge'
module.exports = {
  apps: [{
    name: 'pulpframe-sync',
    script: 'server.mjs',
    cwd: __dirname,
    env: {
      NODE_ENV: 'production',
      SYNC_HOST: '127.0.0.1',
      SYNC_PORT: '3920',
      SYNC_DATA: `${home}/pulpframe-sync-data`,
    },
    max_memory_restart: '200M',
    kill_timeout: 5000,
  }],
}
