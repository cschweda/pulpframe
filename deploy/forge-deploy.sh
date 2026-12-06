# PulpFrame's deploy script for Laravel Forge (Site → Deployments → Deploy script).
# Paste this in whole. Forge runs it in the site's folder, /home/forge/pulpframe.com.
#
# It builds the static site into a new release folder, then switches the
# `current` link to it in one step, so visitors never see a half-built site,
# and a failed build leaves the live site as it was. The last 3 releases are kept.
set -euo pipefail

SITE=/home/forge/pulpframe.com
cd "$SITE"
git pull origin "$FORGE_SITE_BRANCH"

# Node 22 or newer (the droplet's; CI uses 24, and both build it), and the pnpm
# version package.json names, through Corepack.
node -e 'if (+process.versions.node.split(".")[0] < 22) { console.error("PulpFrame needs Node 22 or newer; this server has " + process.version); process.exit(1) }'
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
corepack pnpm install --frozen-lockfile
corepack pnpm generate
node scripts/csp.mjs apps/web/.output/public

RELEASE="$SITE/releases/$(date +%Y%m%d%H%M%S)-$(git rev-parse --short HEAD)"
mkdir -p "$SITE/releases"
cp -a apps/web/.output/public "$RELEASE"
ln -sfn "$RELEASE" "$SITE/current.tmp"
mv -Tf "$SITE/current.tmp" "$SITE/current"   # the switch: atomic

# Keep the newest 3 releases.
ls -1dt "$SITE"/releases/*/ | tail -n +4 | xargs -r rm -rf
echo "Live: $RELEASE"
