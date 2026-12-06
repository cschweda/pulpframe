# PulpFrame's deploy script for Laravel Forge (Site → Deployments → Deploy script).
# Paste this in whole.
#
# Forge's zero-downtime deployments (on by default, and fixed once a site
# exists): Forge's create-release macro, just below, clones this commit into a
# new release folder; the build runs there and leaves the site in its `live`
# folder; the activate-release macro then switches `current` to it. Forge's web
# directory is /live, so Nginx serves current/live. Any failure before the
# switch leaves the live site as it was.
#
# Don't write either macro's name in a comment: Forge expands it there too, and
# the lines it adds break the script.
#
# Then the sync service (apps/sync) is restarted from the new release under
# pm2, checked, and pm2's list saved so it starts again after a reboot.
$CREATE_RELEASE()

cd $FORGE_RELEASE_DIRECTORY

set -eo pipefail

# Node 22 or newer (the droplet's; CI uses 24, and both build it), and the pnpm
# version package.json names, through Corepack.
node -e 'if (+process.versions.node.split(".")[0] < 22) { console.error("PulpFrame needs Node 22 or newer; this server has " + process.version); process.exit(1) }'
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

# The demo library lives outside the releases (uploaded once, docs/deploy.md).
# Where it's there, "Try the demo" offers it; otherwise the sample comic.
if [ -f "$HOME/pulpframe-demo/manifest.json" ]; then
  export PULPFRAME_DEMO_URL=/demo/
  echo "Demo library: $HOME/pulpframe-demo"
else
  echo "Demo library: not uploaded, so Try the demo opens the sample comic"
fi

corepack pnpm install --frozen-lockfile
corepack pnpm generate
node scripts/csp.mjs apps/web/.output/public

rm -rf live
cp -a apps/web/.output/public live

# The sync service must start from this release before the site switches to it:
# a trial run on a spare port, with throwaway data.
TRIAL=$(mktemp -d)
SYNC_PORT=3921 SYNC_DATA="$TRIAL" node apps/sync/server.mjs & TRIAL_PID=$!
ok=0
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:3921/sync/health > /dev/null 2>&1; then ok=1; break; fi
  sleep 0.5
done
kill $TRIAL_PID 2>/dev/null || true
rm -rf "$TRIAL" "$(dirname "$TRIAL")/.$(basename "$TRIAL").key"
if [ "$ok" != 1 ]; then echo "The sync service in this release didn't start; the site is unchanged."; exit 1; fi

$ACTIVATE_RELEASE()

# The sync service, from the new release (port 3920, data in ~/pulpframe-sync-data).
pm2 delete pulpframe-sync > /dev/null 2>&1 || true
pm2 start apps/sync/ecosystem.config.cjs
up=0
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:3920/sync/health > /dev/null 2>&1; then up=1; break; fi
  sleep 0.5
done
if [ "$up" != 1 ]; then
  pm2 logs pulpframe-sync --lines 30 --nostream || true
  echo "The site is live, but the sync service didn't answer. pm2 keeps trying it."
  false
fi
pm2 save
echo "Sync service: running"
