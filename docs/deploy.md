# Putting pulpframe.com on the droplet

**Live since 6 December 2026.** These are the steps that put it there, for doing it again.

PulpFrame's website is static files: the app, built by `pnpm generate`. Nothing runs on the server, and no comic is ever sent to it. The steps below:
- point pulpframe.com at the DigitalOcean droplet (DNSimple);
- set the site up in Laravel Forge, which builds it on the droplet at every push to `main`.

Files used here:
- `deploy/forge-deploy.sh`: Forge's deploy script.
- `deploy/nginx.conf`: the Nginx settings.
- `scripts/csp.mjs`: adds the Content Security Policy to every page after the build.
- `deploy/preview.mjs`: serves a build locally the way Nginx will, for checking one first.

The droplet's public IPv4 address is **68.183.96.208**.

## 1. DNS at DNSimple

1. Sign in at [dnsimple.com](https://dnsimple.com). Open **Domains → pulpframe.com → DNS**, then **Manage records** (the zone, not the registration).
2. **Add record → A**:
   - Name: leave **blank** (the bare domain, pulpframe.com).
   - Content: `68.183.96.208`.
   - TTL: **5 minutes** for now, so a mistake is quick to fix. Raise it to 1 hour once the site works.
3. **Add record → CNAME**:
   - Name: `www`.
   - Content: `pulpframe.com`.
   - TTL: 5 minutes.
4. **IPv6:** if the droplet has it (Droplet → Networking shows an IPv6 address), add an **AAAA** record too: name blank, content the IPv6 address. Otherwise skip it.
5. If the zone has any **URL** or **ALIAS** record left from DNSimple's defaults for the bare name or `www`, delete it; it would compete with these.
6. Check, from the Mac. Both lines should print the droplet's address (www via the CNAME). It can take a few minutes.

   ```bash
   dig +short pulpframe.com
   dig +short www.pulpframe.com
   ```

The same from the command line, after `dnsimple auth login` (it asks for an API token from dnsimple.com/user):

```bash
dnsimple records create pulpframe.com --type A --name "" --content 68.183.96.208 --ttl 300
dnsimple records create pulpframe.com --type CNAME --name www --content pulpframe.com --ttl 300
```

## 2. Node on the droplet: nothing to do

The droplet has Node 22.23 and Corepack (checked 6 December 2026), which build PulpFrame as they are; a test build under Node 22.23.4 matched. **Don't upgrade Node for this:** it's shared with the droplet's other sites (w1913.com, utenat.com, audio.tirunculus.com, pictures.metaincognita.com), and their builds use it too. The deploy script stops with a clear message if Node is ever older than 22.

## 3. The site in Forge

1. **Open the server.** Forge → **Servers** → your droplet → **Sites** → **New site**.
2. **Create the site** (Forge's "Install a static HTML application" form):
   - **Source control:** GitHub cschweda. **Repository:** `cschweda/pulpframe`. **Branch:** `main`.
   - **Domain:** `pulpframe.com`. Forge redirects www to it by itself.
   - **Generate a site deploy key:** off. The repository is public.
   - **Advanced settings:**
     - **Root directory:** `/`.
     - **Web directory:** `/live`. Each release's build ends up in its `live` folder, so Nginx serves `current/live`.
     - **Frontend package manager:** None. The deploy script installs the packages itself, with the pnpm version the project names.
     - **Website isolation:** off.
     - **Push to deploy:** on. Each push to `main` rebuilds the site.
     - **Zero downtime deployments:** on (the default). It can't be changed once the site exists, and the deploy script is written for it: `$CREATE_RELEASE()` clones each deploy into a new release folder, and `$ACTIVATE_RELEASE()` switches `current` to it once the build has worked.
     - **Shared paths** and **npm authentication:** none.
   - **Create site.** Forge makes `/home/forge/pulpframe.com`, next to the other sites' folders; nothing of theirs changes.
3. **Deploy script:** Site → **Deployments** → **Deploy script**. Replace everything there with the contents of `deploy/forge-deploy.sh`, and save.
4. **Nginx:** Site → **Domains** → **Edit Nginx configuration**. Replace the whole box with `deploy/nginx.conf`, changing the site ID (`3538619`, in the `include forge-conf/…` and `error_log` lines) if Forge shows a different one. Save; Forge checks it as it saves, and no deploy is needed afterwards.
5. **Deploy:** **Deploy now**.
   - The first build takes a few minutes: it installs the packages, builds, adds the security policy and activates the release.
6. **HTTPS:** Site → **Domains** → **Certificates**: Let's Encrypt for pulpframe.com and www, once `dig` (step 1.6) shows the droplet's address. (On 6 December 2026 Forge had already issued it when the site was created.)

## 4. Check it

```bash
curl -sI https://pulpframe.com | head -12              # 200, with the security headers
curl -sI https://www.pulpframe.com | grep -i location  # 301 to https://pulpframe.com/
curl -s -o /dev/null -w "%{http_code}\n" https://pulpframe.com/read/1        # 200: the app's routes load the app
curl -sI https://pulpframe.com/_nuxt/ | head -1
```

Then open https://pulpframe.com in Chrome:
- **Try the demo** opens the sample comic. Turning pages and zooming should work, and Settings should open.
- DevTools' Console should show no "Content Security Policy" errors.

`node deploy/preview.mjs` serves a local build the same way, if something needs checking before it goes up.

## 5. The demo library

The demo's comics aren't in the repository (141 MB of scans), so they're uploaded once to `~/pulpframe-demo` on the droplet, outside Forge's releases. Nginx serves the folder at `/demo/`, and the deploy script turns "Try the demo" over to it whenever it finds `~/pulpframe-demo/manifest.json`.

```bash
python3 scripts/build-demo.py     # on the Mac: fixtures/demo/, public domain only (fixtures/comics/SOURCES.md)
rsync -av --delete fixtures/demo/ forge@68.183.96.208:pulpframe-demo/
```

Then deploy once, so the build picks it up. To change the demo later: rebuild, upload again, deploy.

## 6. The sync service

`apps/sync`: plain Node, no dependencies. The deploy script runs it under pm2, the way the droplet's other Node apps run, as `pulpframe-sync` on 127.0.0.1:3920, with its data in `~/pulpframe-sync-data`, outside the releases.

- **At each deploy:** the new release's service is first tried on port 3921; if it doesn't answer, the deploy stops before the site switches. After the switch, pm2 restarts it from the new release, its health is checked, and `pm2 save` keeps it in the list pm2 restores at boot (`pm2-forge`, enabled).
- **Checking it:** the status light at the top of every page, the `/status` page, or `curl -s https://pulpframe.com/sync/health`. On the droplet: `pm2 ls`, `pm2 logs pulpframe-sync`. The logs hold hourly counts only, never sync IDs or addresses.
- **Its data:** one small encrypted file per sync code. It can't be read without the code, which never leaves users' computers. Backing it up is optional: losing it only means each computer saves its progress again at its next sync.

## Later

- Nothing pending.
