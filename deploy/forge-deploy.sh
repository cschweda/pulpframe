# PulpFrame's deploy script for Laravel Forge (Site → Deployments → Deploy script).
# Paste this in whole.
#
# The site uses Forge's zero-downtime deployments (on by default, and fixed
# once a site exists): $CREATE_RELEASE() clones this commit into a new release
# folder, the build runs there and leaves the site in its `live` folder, and
# $ACTIVATE_RELEASE() switches `current` to it. Forge's web directory is /live,
# so Nginx serves current/live. If any step fails, the live site stays as it was.
$CREATE_RELEASE()

cd $FORGE_RELEASE_DIRECTORY

set -eo pipefail

# Node 22 or newer (the droplet's; CI uses 24, and both build it), and the pnpm
# version package.json names, through Corepack.
node -e 'if (+process.versions.node.split(".")[0] < 22) { console.error("PulpFrame needs Node 22 or newer; this server has " + process.version); process.exit(1) }'
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
corepack pnpm install --frozen-lockfile
corepack pnpm generate
node scripts/csp.mjs apps/web/.output/public

rm -rf live
cp -a apps/web/.output/public live

$ACTIVATE_RELEASE()
