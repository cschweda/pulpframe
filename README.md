![PulpFrame](public/og-image.jpg)

# PulpFrame

**Read your comics frame by frame.**

PulpFrame is a free, open-source comic book library and reader that runs entirely in your browser. Point it at your folders of comics (and old pulp magazines), then read them page by page in full color, zooming in as close as you like.

- **Your files never leave your computer.** PulpFrame reads comics straight from your disk. Nothing is uploaded, and reading needs no account. (Optional sync, planned for later, will carry only small progress data and never comic files.)
- **Multiple libraries.** Add as many folders as you like.
- **Formats:** CBZ, CBR, CB7, PDF and folders of images.
- **Zoom that stays out of the way.** The mouse wheel, a pinch or `+` and `−` zoom at the pointer, on one page or a two-page spread, and the zoom shows at the bottom. The wheel never turns the page.

> **Status:** In development. Phases 0–3 (spike, web MVP, frame view, polish and reach) are done, though frame view is out of the app for now (below); Phase 4 (the desktop app) is done, and v0.1.0 is the first release. Works in current desktop Chrome, Edge, Firefox and Safari. Chrome and Edge remember your folders between visits; Firefox and Safari ask you to pick them again each visit. The desktop app (macOS, Windows, Linux) is built from the same code and remembers folders by their place on disk.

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

- **Demo library** (Phase 1): a handful of public-domain comics and pulps so you can try PulpFrame before connecting your own folders.
- **Privacy-friendly analytics** (Phase 1): anonymous page views only, self-hosted.
- **Sync** (Phase 5, opt-in): carries your reading progress between computers. It stores only small progress data, never comic files.

## Docs

- **Using PulpFrame:** the Help page in the app (`/help`): libraries, reading, keyboard shortcuts, backups, browsers, privacy. It works offline and matches the version you run.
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

## Branding

The social-sharing image lives in `public/og-image.jpg`. Its source is `design/og-image.html`; re-render it with `python design/render-og.py`. Fonts in `design/fonts/` (Anton, Alfa Slab One, Space Grotesk, Oswald) are under the SIL Open Font License; see the `OFL-*.txt` files.

## License

PulpFrame's code is released under the [MIT License](LICENSE). The bundled fonts in `design/fonts/` keep their own SIL Open Font License.

---

pulpframe.com · by Christopher Schweda
