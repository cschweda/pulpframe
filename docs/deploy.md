# Putting pulpframe.com on the droplet

PulpFrame's website is static files: the app, built by `pnpm generate`. Nothing runs on the server, and no comic is ever sent to it. The steps below:
- point pulpframe.com at the DigitalOcean droplet (DNSimple);
- set the site up in Laravel Forge, which builds it on the droplet at every push to `main`.

Files used here:
- `deploy/forge-deploy.sh`: Forge's deploy script.
- `deploy/nginx.conf`: the Nginx settings.
- `scripts/csp.mjs`: adds the Content Security Policy to every page after the build.
- `deploy/preview.mjs`: serves a build locally the way Nginx will, for checking one first.

You'll need the droplet's **public IPv4 address**. It's on the server's page in Forge, or in DigitalOcean under Droplets. It's written `203.0.113.10` below; use yours.

## 1. DNS at DNSimple

1. Sign in at [dnsimple.com](https://dnsimple.com). Open **Domains → pulpframe.com → DNS**, then **Manage records** (the zone, not the registration).
2. **Add record → A**:
   - Name: leave **blank** (the bare domain, pulpframe.com).
   - Content: `203.0.113.10`.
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
dnsimple records create pulpframe.com --type A --name "" --content 203.0.113.10 --ttl 300
dnsimple records create pulpframe.com --type CNAME --name www --content pulpframe.com --ttl 300
```

## 2. Node on the droplet

The build needs **Node 24 or newer**. In Forge, open the server's **SSH** (or `ssh forge@203.0.113.10` from the Mac) and check:

```bash
node -v
```

If it's older than v24, install Node 24. The `sudo` password is the one Forge showed when it provisioned the server; it's also in Forge's emails.

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v    # v24.x
```

pnpm comes through Corepack, which ships with Node 24, so there's nothing else to install.

## 3. The site in Forge

1. **Open the server.** Forge → **Servers** → your droplet → **Sites** → **New site**.
2. **Create the site:**
   - **Root domain:** `pulpframe.com`.
   - **Aliases:** `www.pulpframe.com`.
   - **Project type:** **Static HTML** (or "Other"; there's no PHP).
   - **Web directory:** `/current`. The deploy script builds each release in its own folder and points `current` at it.
   - **Repository:** GitHub, `cschweda/pulpframe`, branch `main`.
   - Turn **off** "Install Composer dependencies" if it's offered.
   - Create the site. Forge clones the repository into `/home/forge/pulpframe.com`.
3. **Deploy script:** Site → **Deployments** → **Deploy script**. Replace everything there with the contents of `deploy/forge-deploy.sh`, and save.
4. **Headers file (once, over SSH):** do this before the Nginx step, because Forge checks the Nginx settings when you save them, and they refer to this file.

   ```bash
   sudo tee /etc/nginx/snippets/pulpframe-headers.conf > /dev/null <<'CONF'
   add_header X-Content-Type-Options "nosniff" always;
   add_header Referrer-Policy "no-referrer" always;
   add_header X-Frame-Options "DENY" always;
   add_header Content-Security-Policy "frame-ancestors 'none'" always;
   add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()" always;
   add_header Cross-Origin-Opener-Policy "same-origin" always;
   add_header Strict-Transport-Security "max-age=31536000" always;
   CONF
   ```

5. **Nginx:** Site → **Settings** → **Nginx** (Edit Nginx configuration).
   - **Keep:** Forge's `listen`, `server_name`, `root` and SSL lines. `root` should end in `/pulpframe.com/current`.
   - **Replace:** the rest of the `server { … }` block with the settings in `deploy/nginx.conf`.
   - **Remove:** the `location ~ \.php$` block, if there is one.
   - Save. If Forge reports an error, the message names the line.
6. **Deploy:** **Deploy now**.
   - The first build takes a few minutes: it installs the packages, builds, adds the security policy and switches `current`.
   - The log ends with `Live: /home/forge/pulpframe.com/releases/…`.
7. **HTTPS:** once `dig` (step 1.6) shows the droplet's address, go to Site → **SSL** → **Let's Encrypt**. Enter `pulpframe.com,www.pulpframe.com` and obtain the certificate. Forge adds the HTTPS lines to the Nginx settings and keeps yours.
8. **Deploy on push:** Site → **Deployments** → turn on **Quick deploy**. From then on, each push to `main` rebuilds the site; a failed build leaves the live site as it was.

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

## Later

- **The demo library:** the four-comic demo (`scripts/build-demo.py`) isn't built on the server, so until it is, **Try the demo** opens the sample comic.
- **Sync (Phase 5, step 4):** will run on this droplet. It's planned in `docs/phase5-plan.md`.
