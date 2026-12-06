![PulpFrame](public/og-image.jpg)

# PulpFrame

**Read your comics up close.**

PulpFrame is a free, open-source comic book library and reader that runs entirely in your browser. Point it at your folders of comics (and old pulp magazines), then read them page by page in full color, zooming in as close as you like.

- **Your files never leave your computer.** PulpFrame reads comics straight from your disk. Nothing is uploaded, and reading needs no account. (Optional sync, planned for later, will carry only small progress data and never comic files.)
- **Multiple libraries.** Add as many folders as you like.
- **Formats:** CBZ, CBR, CB7, PDF and folders of images.
- **Zoom that stays out of the way.** The mouse wheel, a pinch or `+` and `−` zoom at the pointer, on one page or a two-page spread, and the zoom shows at the bottom. The wheel never turns the page.
- **Manga, right to left.** Comics marked as manga open right to left, and any comic can be switched; arrows, clicks and spreads all follow.
- **Take your place with you.** Opt-in sync keeps your place the same on all your computers, with no account: a sync code links them, and your progress is encrypted before it leaves the computer. Or save a small progress file and load it on the other one. Either way it merges, comic by comic, and the more recent place wins.
- **See what you've read.** A comic read to its last page gets a check in its cover's corner, and one in progress shows a bar.
- **A menu on every cover.** Right-click a cover (or press Shift+F10) to mark it read, remove it from PulpFrame while keeping the file, or delete the file from your disk after a warning.

> **Status:** In development. Phases 0–3 (spike, web MVP, frame view, polish and reach) are done, though frame view is out of the app for now (below); Phase 4 (the desktop app) is done, and v0.1.0 was the first release. Phase 5 (sync and manga, [plan](docs/phase5-plan.md)) has begun: right-to-left reading, the next issue, a progress file, and opt-in encrypted sync between computers are in. Works in current desktop Chrome, Edge, Firefox and Safari. Chrome and Edge remember your folders between visits; Firefox and Safari ask you to pick them again each visit. The desktop app (macOS, Windows, Linux) is built from the same code and remembers folders by their place on disk.

## Frame view is on hold

Phase 2 built a guided, panel-by-panel frame view: panels found automatically, read one at a time, and corrected by hand. In real comics it was too hit-and-miss to be pleasant: panel shapes vary too much, and moving across a page panel by panel went wrong too often. So it's out of the app for now, along with fixing panels and panel-map files, and reading is page by page with good zoom instead. The panel detector itself stays in `packages/panels`, with its test set and scoring, and its saved maps stay in the database, so frame view can come back once it's reliable.

## Get PulpFrame

**On the web:** pulpframe.com (coming soon). Until it's live, run it from this repo with `pnpm dev` (see [Development](#development)).

**On Windows and Linux:** download the installer from the [latest release](https://github.com/cschweda/pulpframe/releases/latest), under *Assets*.

| System | File |
|---|---|
| Windows 10 and 11 (64-bit) | `PulpFrame_<version>_x64-setup.exe`, or the `.msi` |
| Debian, Ubuntu | `PulpFrame_<version>_amd64.deb`: `sudo apt install ./PulpFrame_<version>_amd64.deb` |
| Fedora, openSUSE | `PulpFrame-<version>-1.x86_64.rpm` |
| Any other Linux | `PulpFrame_<version>_amd64.AppImage`: `chmod +x` it, then run it |

The Windows installer isn't code-signed yet. If SmartScreen says *"Windows protected your PC"*, choose **More info**, then **Run anyway**.

**On a Mac:** there's no download yet. A Mac app from the internet has to be signed and notarized with a paid Apple developer account, which PulpFrame doesn't have yet. Until then, the same app builds on your own Mac with one command, and opens there with no warning. You need the Xcode Command Line Tools (`xcode-select --install`), [Rust](https://rustup.rs) (`curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`), Node 24 or later, and pnpm (`corepack enable`):

```bash
git clone https://github.com/cschweda/pulpframe.git
cd pulpframe
pnpm install
pnpm desktop:mac
```

The first build takes a few minutes. Then drag `apps/desktop/src-tauri/target/release/bundle/macos/PulpFrame.app` to **Applications**. To update, run `git pull`, `pnpm install` and `pnpm desktop:mac` again, and replace the app.

**Try it with no comics of your own:** **Try the demo** on the home page. The desktop app and a fresh clone of this repo come with a sample comic: the cover and first story, "The Sea Witch", of *Pirates Comics* 1 (Hillman, 1950), which is in the public domain (`samples/`).

## How it's hosted

PulpFrame's reader is a static web app served from a DigitalOcean droplet. **Comics are never uploaded or stored on the server.** The app reads them straight from your own disk in the browser.

The droplet also runs a few small services around the reader:

- **Demo library** (Phase 1): four public-domain comics from 1940 to 1950, so you can try PulpFrame before connecting your own folders.
- **Privacy-friendly analytics:** [Plausible](https://plausible.io/data-policy), on pulpframe.com only (never in the desktop app, on localhost or on other copies of PulpFrame). No cookies and no personal data; each report carries only the kind of page from a fixed list, never the page's real address, and only page views and time on page.
- **Sync** (Phase 5, opt-in): carries your reading progress between computers. It stores only encrypted progress data under an anonymous ID (it can't read it), never comic files. A status light at the top of each page shows whether it's up. Code: `apps/sync`, no dependencies.

## Privacy

PulpFrame has no accounts. The full note is the app's Privacy page ([pulpframe.com/privacy](https://pulpframe.com/privacy)); in short:

- **Your comics** are read where they are, on your own computer. They're never uploaded, and PulpFrame never changes them.
- **Your libraries, covers, progress and settings** stay on your computer, in the browser's own storage or the desktop app's folder.
- **Sync** is off unless you turn it on. It stores your reading progress encrypted with your sync code (the server can't read it), under an anonymous ID, with no name, email or password. **Delete synced progress…** in Settings removes it at once; a copy unchanged for 400 days is deleted too. The sync service remembers internet addresses in memory only, for about an hour, to limit abuse.
- **Visitor counts** on pulpframe.com come from Plausible: no cookies, no personal data, and only the kind of page from a fixed list, never its real address, so never what you read or search for. The desktop app has none.
- **The server keeps no visitor logs**, and notes only its own problems, not visits or sync requests. The desktop app contacts pulpframe.com only when sync is on, or when you ask on its Status page.

## Docs

- **What's changed:** [CHANGELOG.md](CHANGELOG.md), also linked from the status bar at the bottom of every page.
- **Using PulpFrame:** the Help page in the app (`/help`): libraries, reading, keyboard shortcuts, backups, browsers. The Privacy page (`/privacy`) says what's kept and where. It works offline and matches the version you run.
- [Design document](docs/design.md)
- Plans and results: [Phase 0](docs/phase0-results.md), [Phase 1](docs/phase1-plan.md), [Phase 2](docs/phase2-plan.md), [Phase 3](docs/phase3-plan.md), [Phase 4](docs/phase4-plan.md)
- [Accessibility: the WCAG 2.2 AA audit](docs/accessibility.md)
- [Claude Code kickoff prompt — Phase 0 spike](docs/kickoff-prompt.md)

## Development

Needs Node 24+, pnpm 12+ and, for the test comics, 7-Zip (`brew install sevenzip`).

```bash
pnpm install
pnpm fixtures                          # download public-domain test comics (~450 MB, not committed)
bash scripts/extract-label-pages.sh    # pages for the panel-detector test set
pnpm score:panels                      # score the panel detector (labelled pages + synthetic set)
DETECT_ALL=1 pnpm score:panels && uv run --with pillow python3 -I scripts/draw-panels.py /tmp/panels  # draw every detection
bash scripts/build-bench-archives.sh   # ~300 MB CBZ and solid 7z for the archive benchmark
python3 -I scripts/build-pdf-fixtures.py  # PDFs with known answers for the PDF fast path
uv run --with pillow --with pillow-jxl-plugin python3 -I scripts/build-color-fixtures.py  # colour-profile test pages (committed)
python3 -I scripts/build-collection-fixture.py  # a ZIP of comics for the collection browser
pnpm dev                               # http://localhost:3000
pnpm test                              # unit tests (Vitest)
pnpm test:e2e                          # browser tests (Playwright: Chromium, plus the app in Firefox and WebKit)
pnpm test:pwa                          # offline tests against the production build
```

Your own copyrighted test comics go in `local-comics/`, which git ignores.

### The desktop app

`apps/desktop` is a [Tauri 2](https://tauri.app) shell around the same web app. Besides the above it needs Rust (`rustup`), and on Linux the WebKitGTK libraries listed in Tauri's prerequisites.

```bash
pnpm --filter @pulpframe/desktop tauri dev     # the app, with the web dev server
pnpm --filter @pulpframe/desktop tauri build   # the app and installers for this system
node scripts/desktop-self-test.mjs             # run the built app on a folder of test comics
(cd apps/desktop/src-tauri && cargo test)      # the Rust side's tests
```

GitHub Actions builds the app for macOS, Windows and Linux and runs the self-test on each (`.github/workflows/desktop.yml`). A `v*` tag puts the Windows and Linux installers on a draft release. The Mac build stays a CI artifact until the app can be signed.

`samples/` holds the sample comic, rebuilt from the test comics with `bash scripts/build-sample.sh`. Every build serves it at `/sample/`; it's the demo in the desktop app, and wherever the full demo library (`scripts/build-demo.py`) isn't built.

## Security audits

Newest first. Each audit has two sides: a red team that attacks the app as it stands, and a blue team that fixes what it found. Every fix comes with a test that fails without it. Older audits are folded away; click one to open it.

<!-- Newest first. A new audit goes above this one as <details open>; take "open" off the one below it, so only the newest is expanded. -->
<details open>
<summary><strong>6 December 2026: red/blue audit 2, of sync, the website and the new features</strong> (39 findings: 37 fixed, 2 partly accepted)</summary>

Four attackers went after what was new since the first audit:
- **the sync service:** its storage, limits and HTTP handling;
- **the sync client:** codes, encryption, merging and the progress file;
- **the hosting:** the Nginx config, the Content Security Policy, the offline copy and the visitor counts;
- **the new UI:** library removal, rescans, the status page and the reader's zoom.

They ran every attack against the real code (the service and client under the unit tests, the app in Chromium, the Nginx config in a container) unless it says *reasoned*. The service and client fixes have unit tests that fail without them. The app fixes are covered by the browser tests in Chromium, Firefox and WebKit. The hosting fixes were checked against the config running in Nginx and against a production build.

**The sync service** (now v0.2.0)

| # | Finding | Severity | Fix |
|---|---|---|---|
| S1 | The per-address limits lived in memory and reset on every restart, and each address could create blobs without end. | High | Who owns each blob, and the limits, are kept in `state.json` and survive restarts; it's written when the service stops. |
| S2 | One network could fill the whole service, and with it everyone's room to sync. | High | Each network (a /24, or a /48 for IPv6) gets at most 64 MB, 500 blobs and 600 requests a minute. New sync IDs may use only 90% of the space, so existing ones can always update. |
| S3 | The free-space floor was checked only for new blobs, so updates could fill the disk. | Medium | Any write that grows a blob checks the floor. |
| S4 | Expiry could delete a blob that had just been updated: the age was read outside the lock. | Medium | The age is read again inside the lock. |
| S5 | A crash mid-write left `.tmp` files behind for ever. | Low | Left-over temporary files are removed at start-up. |
| S8 | *Found by an automated review after the fixes:* `state.json` linked each sync ID to the network it was first saved from. The client also trusted `Content-Length`, so an answer without one was read whole before its size was checked. | Medium | Networks are written only as keyed hashes, with the key kept outside the data folder; an older `state.json` is hashed when it's loaded. The client counts the bytes as they arrive and stops past 4 MB. |
| S6 | Anyone who knows a sync ID can replay an older copy, or delete it. | Low | Partly accepted. The ID is a hash of the code and never appears in a link. The web server no longer logs it, and the client now refuses a replayed copy (C7). |
| S7 | A chunked upload over the size limit got no 413: the connection was cut. | Low | The rest of the body is read and dropped, so the refusal arrives. Refusals close the connection. |

**The sync client and the progress file**

| # | Finding | Severity | Fix |
|---|---|---|---|
| C1 | A blob of a few kB unpacked to gigabytes and froze the tab. | High | Unpacking stops at the progress file's limit; sealed blobs over 4 MB aren't opened. |
| C2 | Junk entries could fill the synced file until every sync failed. | Medium | Only real fingerprints are taken in. If the file is still too big, only this catalog's comics are saved. |
| C3 | Progress dated in the future won every merge for ever. | Medium | Future dates are cut to now. |
| C4 | *Mark as unread* was undone by the next sync. | Medium | It's now a dated choice that syncs, and a newer one beats *finished*. |
| C5 | Restoring a backup replaced this computer's sync code. | Medium | A backup no longer changes sync on this computer. |
| C6 | A service that never answered left Sync hanging for ever. | Medium | Every request, answer included, has 30 seconds. |
| C7 | An older copy, replayed, was merged as if new. | Medium | Each copy carries a revision; one older than this computer has seen is ignored and replaced. |
| C8 | The service's error text was shown word for word, so it could put any message in Settings. | Low | Only PulpFrame's own messages are shown, one per status code. |
| C9 | Two computers with the same time for a comic could swap places for ever. | Low | A tie goes to *finished*, then to the later page. |
| C10 | Times were compared as text, so `10:00:00Z` beat `10:00:00.900Z`. | Low | Times are compared as times. |

**The hosting**

| # | Finding | Severity | Fix |
|---|---|---|---|
| H1 | The offline copy kept pages with an old security policy, because the service worker's page hashes were made before the policy was added. | Medium | The policy step updates the hashes too. |
| H2 | The web server's error log recorded visitors' addresses and sync IDs, which the privacy page says never happens. | Medium | Missing and forbidden files aren't logged, and sync errors only when critical. |
| H3 | The policy trusted all of plausible.io. | Low | Only its one script and its one reporting address. Trusting that script stays: hosting a copy here would bring in a licence PulpFrame can't use. |
| H4 | Uppercase addresses got past the visitor counts' redaction. | Medium | Only the kind of page is sent, from a fixed list; anything else is "other". |
| H5 | The visitor counts could report link clicks, downloads and forms, which the privacy page didn't mention. | Low | Turned off: only page views and time on page. The privacy page says so. |
| H6 | The `.mjs` rule beat the dot-file rule and the demo's folder. | Medium | Rules reordered; `/sync/` and `/demo/` stop the search. |
| H7 | The demo folder served any type of file as itself, so anything placed there could run. | Low | Only its JSON manifest; everything else is plain bytes. |
| H8 | The policy blocked the inline script on Nuxt's error page. | Low | PulpFrame's own error page, with no inline script. |
| H9 | HSTS left out subdomains; the privacy page forgot the desktop Status page's *Check again*; the service showed its exact uptime. | Low | All three fixed; uptime is now rough ("5h", "3d 2h"). |

**The UI**

| # | Finding | Severity | Fix |
|---|---|---|---|
| U1 | *Delete synced progress* during a sync: the running sync saved it all again. | High | Every change of code ends the running sync, which then touches nothing. Delete waits for it to end. |
| U2 | *Turn off* during a sync showed sync as on. | Medium | Same fix as U1. |
| U3 | A sync that never ended blocked Settings. | Medium | The 30 s limit (C6), and *Turn on* no longer waits for the first sync. |
| U4, U5 | A status answer with odd fields (`systems: [null]`, an object for `uptime`) crashed the Status page and the light. | Medium | The answer is checked field by field. |
| U6 | Very long text from the service stretched the page. | Low | Text is cut to 80 characters, at most 20 systems, and long words wrap. |
| U7 | Removing a library while it was being scanned left half its comics behind. | Medium | Remove is disabled during that library's scan. |
| U8 | A right-to-left override in a file name could reverse the text around it. | Low | Names are isolated with `<bdi>`. |
| U9 | The remove dialog focused its X, and focus was lost after removing. | Low | Cancel is focused; afterwards, the main content. |
| U10 | Sync codes accepted look-alike letters, and very long input. | Low | Codes are normalised, invisible characters dropped, anything else non-ASCII refused, and input over 1,000 characters refused. |
| U11 | *Reasoned:* moving the page with the scroll bar didn't count as moving it, so the next zoom jumped to the top. | Low | Any scroll the reader makes counts. |
| U12 | *Reasoned:* a failed remove left its dialog stuck, with no message. | Low | The error is shown in the dialog. |

**What held up:** the encryption (AES-GCM with the ID bound in, keys from HKDF), path handling in the service, and the 160-bit codes, which can't be guessed. Also the Content Security Policy's hashes, and the reader's handling of hostile comics from the first audit.

**Accepted:** S6 in part, and H3's trust in Plausible's one script. Someone with addresses in more than 64 networks could still fill the service; the space kept back for existing sync IDs means they keep syncing.

</details>

<details>
<summary><strong>6 December 2026: red/blue audit of v0.1.1</strong> (32 findings: 31 fixed, 1 accepted)</summary>

Four attackers, each told to be ruthless, went after one area each:
- **malicious archives:** CBZ, CBR, CB7 and collections;
- **malicious PDFs and images;**
- **the data layer and the UI:** backups, settings, the demo manifest;
- **the desktop app's bridge to the disk.**

They ran every attack against the real code, in Chromium or under the unit tests, unless it says *reasoned*. Fixed in v0.1.2, except P6, which was fixed afterwards in the website’s build.

**Malicious comics**

| # | Finding | Severity | Fix |
|---|---|---|---|
| A1 | A 626 KB CB7 crashed the tab. A page of 4 GiB + 1 bytes reads as 1 byte, because JavaScript sees only 32 bits of libarchive's size. The page was then read one byte at a time into hundreds of millions of arrays. | Critical | Reads use a fixed 8 MB chunk; the declared size is only a ceiling. |
| A2, D4 | A 2.5 KB comic froze the app for 31 s. Its ComicInfo.xml has thousands of unclosed tags, and the tag regex took quadratic time. A 300 KB comic would take days. | High | One linear pass per field. ComicInfo.xml over 1 MB isn't read; fields over 16 KB are dropped. Very long file names are cut before parsing. |
| A3 | One comic could show another's pages. The RAR/7z page cache was keyed on name, size and date only. | High | The cache key includes the comic's content fingerprint. |
| A4 | A 306 KB comic wrote 1.4 GB to browser storage, past the cache limit. When storage filled up, the catalog broke. | High | A comic may unpack to 2 GB at most, and the scan stops past that. |
| A5 | Comics inside a collection unpacked up to 4 GB each, even when they weren't comics. Nothing ever removed them, and Settings didn't count them. | High | An item must start like a comic before it is unpacked, with a 1 GB cap. Half-written files are deleted. Only the last 3 are kept, and Settings counts them. |
| A6 | A 540 KB CB7 listing 2 million "pages" kept the worker busy for minutes. | Medium | At most 20,000 files per archive and 5,000 pages per comic. |
| A7 | A huge non-page file in a solid 7z kept the shared worker busy for minutes. | Medium | A file gets 2 minutes in a scan (5 to open); then the worker is restarted and the file is listed as failed. |
| A8 | `&#x110000;` in ComicInfo.xml made the comic fail to scan. | Low | Bad character references become U+FFFD. |
| A9 | A worker that died left every request, and the scan, waiting for ever. | Medium | The worker is restarted, and everything it was doing fails with a message. |
| A10 | The fingerprint ignores the middle of a file, so a crafted file can share another's progress. | Low | Accepted: the fingerprint is a deliberate trade-off for speed. |
| P1 | A 300-byte PDF crashed the tab in under 20 s. A page tree that loops through inline nodes, or an xref section pointing at itself, never ended. | Critical | The page tree is bounded by depth, size and node identity. Every xref section is read once, and xref rows of no bytes are refused. |
| P2 | One 66 KB PDF made the planner decode 2.5 GB or run for hours, and per-page colour profiles held 4 GB. | High | One decode budget for the whole document (256 MB), and at most 16 MB of content per page; pages past either limit are drawn by pdf.js instead. |
| P3 | A PDF whose object stream needs itself to be read made "Opening…" wait for ever. | Medium | Caught at once. Opening any comic is time-limited, and then the worker is restarted. |
| P4 | 87 KB of PDF declared a million pages. | Medium | At most 5,000 pages, counted while the page tree is read. |
| P5 | pdf.js had no size limits: a page 1 pt wide asked for a canvas no browser can make, and 4 million drawing operations never finished. | Low | The canvas is capped at 16.7 million pixels and images at 100 million pixels. A page that takes over 30 s is cancelled. |
| P6 | The website sends no Content Security Policy (the desktop app has a strict one). | Low | Fixed after the audit: every page carries a strict policy (`scripts/csp.mjs`, with Nuxt's inline scripts allowed by hash), and Nginx adds `frame-ancestors 'none'` and the other headers (`deploy/nginx.conf`). No way to run script was found. |

**Backups, settings and the demo**

| # | Finding | Severity | Fix |
|---|---|---|---|
| D1, D7 | A restored backup replaced the database before it was checked. A backup from a "newer" PulpFrame, or one whose migration fails, wiped your data and left the app unable to open. The message said it "couldn't be restored". | High | The backup is checked and brought up to date as a copy in memory first. Your data is replaced only if all of that works, and the old data is put back if the swap fails. The message now says nothing was changed. |
| D2 | Triggers planted in a backup ran on every write. They wiped progress and stamped phishing text on new comics, and they spread to every later backup. | High | A backup's tables, indexes and triggers must be exactly the ones PulpFrame makes at its version (web and desktop). |
| D3 | A view in place of a table hung the app at "starting"; an empty catalog was accepted. | Medium | Refused by the same schema check. A catalog that can't be read shows an error instead of hanging. |
| D5 | Paths in the demo manifest could use `..` to fetch other files on the same server. | Low | The manifest is checked field by field: plain paths only, numbers that are numbers, at most 100,000 comics. |
| D6 | Settings read from a backup weren't checked. A cache limit of `1e400` meant the cache was never trimmed. | Low | Each setting must be one of its allowed values, or it falls back to the default. |

**Desktop app**

| # | Finding | Severity | Fix |
|---|---|---|---|
| T1, T2 | Script in the page could `ATTACH` any file as a database, to read other databases or write a file anywhere (which can lead to running code). | Critical | ATTACH is off (limit 0), and an authorizer lets the page's SQL only read and write rows. There is no schema change, PRAGMA, ATTACH, VACUUM or load_extension. |
| T3 | `VACUUM INTO` could write a copy of the database anywhere. | High | Blocked by the same authorizer. |
| T10 | Triggers survived a desktop restore. | Medium | The exact-schema check and the in-memory migration (D1, D2). |
| T4 | A folder swapped for a link between the check and the read could serve a file from outside the library. | High | After opening, the file must still be the one that was checked (same path, device and inode). |
| T5 | Walking a library followed links out of it and reported the size and date of what they pointed to. | Medium | A link is listed only if it leads to a file inside the library. |
| T7 | A pipe or device in a library made a read hang for ever. | Medium | Only regular files are opened, without blocking. |
| T8 | A request with no Range header read a whole file into memory, however big. | Medium | One response carries 1 GB at most. |
| T9 | The Range parser accepted `+5` and spaces. | Low | Digits only. |
| — | The self-test's save path used the file name it was sent as a path. | Low | Only the name's last part is used. |

The hostile PDFs are kept as tests in `fixtures/hostile/`.

**What held up:** SQL injection (every value is a parameter), XSS (no `v-html` or `innerHTML` anywhere; names and ComicInfo are escaped), path traversal in the file protocol, and image bombs (browsers refuse or shrink them). PDFs make no network requests: links, JavaScript and forms are never run. Also: ZIP size lies (zip.js refuses them), oversized pages, entry names reaching the disk, the service worker's cache, CI injection, and pinned actions.

**By design:** a library folder that is itself a link is followed, since you picked it.

**Not covered:** RAR-specific crafting (no `rar` tool), Windows device names on a real Windows machine, and how the reader handles thousands of pages (now capped).

</details>

## Branding

The social-sharing image lives in `public/og-image.jpg`. Its source is `design/og-image.html`; re-render it with `python design/render-og.py`. Fonts in `design/fonts/` (Anton, Alfa Slab One, Space Grotesk, Oswald) are under the SIL Open Font License; see the `OFL-*.txt` files.

## License

PulpFrame's code is released under the [MIT License](LICENSE). The bundled fonts in `design/fonts/` keep their own SIL Open Font License.

---

pulpframe.com · by Christopher Schweda
