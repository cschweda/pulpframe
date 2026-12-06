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
- **Privacy-friendly analytics:** [Plausible](https://plausible.io/data-policy), on pulpframe.com only (never in the desktop app, on localhost or on other copies of PulpFrame). No cookies and no personal data; each report carries only the kind of page, with comic and library IDs and searches taken out.
- **Sync** (Phase 5, opt-in): carries your reading progress between computers. It stores only encrypted progress data under an anonymous ID (it can't read it), never comic files. A status light at the top of each page shows whether it's up. Code: `apps/sync`, no dependencies.

## Privacy

PulpFrame has no accounts. The full note is the app's Privacy page ([pulpframe.com/privacy](https://pulpframe.com/privacy)); in short:

- **Your comics** are read where they are, on your own computer. They're never uploaded, and PulpFrame never changes them.
- **Your libraries, covers, progress and settings** stay on your computer, in the browser's own storage or the desktop app's folder.
- **Sync** is off unless you turn it on. It stores your reading progress encrypted with your sync code (the server can't read it), under an anonymous ID, with no name, email or password. **Delete synced progress…** in Settings removes it at once; a copy unchanged for 400 days is deleted too. The sync service remembers internet addresses in memory only, for about an hour, to limit abuse.
- **Visitor counts** on pulpframe.com come from Plausible: no cookies, no personal data, and never what you read or search for. The desktop app has none.
- **The server keeps no visitor logs**, only errors. The desktop app contacts pulpframe.com only when sync is on.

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
