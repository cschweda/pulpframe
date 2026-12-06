![PulpFrame](public/og-image.jpg)

# PulpFrame

**Read your comics frame by frame.**

PulpFrame is a free, open-source comic book library and reader that runs entirely in your browser. Point it at your folders of comics (and old pulp magazines), then read them page by page or in a guided, panel-by-panel frame view, in full color.

- **Your files never leave your computer.** PulpFrame reads comics straight from your disk. Nothing is uploaded, and reading needs no account. (Optional sync, planned for later, will carry only small progress data and never comic files.)
- **Multiple libraries.** Add as many folders as you like.
- **Formats:** CBZ, CBR, CB7, PDF and folders of images.
- **Frame view that remembers.** Panels are detected once, cached, and can be corrected by hand.

> **Status:** In development. Phases 0–3 (spike, web MVP, frame view, polish and reach) are done; Phase 4 (the desktop app) is under way. Works in current desktop Chrome, Edge, Firefox and Safari. Chrome and Edge remember your folders between visits; Firefox and Safari ask you to pick them again each visit. The desktop app (macOS, Windows, Linux) is built from the same code and remembers folders by their place on disk.

## How it's hosted

PulpFrame's reader is a static web app served from a DigitalOcean droplet. **Comics are never uploaded or stored on the server.** The app reads them straight from your own disk in the browser.

The droplet also runs a few small services around the reader:

- **Demo library** (Phase 1): a handful of public-domain comics and pulps so you can try PulpFrame before connecting your own folders.
- **Privacy-friendly analytics** (Phase 1): anonymous page views only, self-hosted.
- **Sync** (Phase 5, opt-in): carries your reading progress and panel corrections between computers. It stores only small progress data, never comic files.
- **Shared panel maps** (later, opt-in): share corrected panel layouts so others with the same scan get accurate frame view. Only panel coordinates are stored.

## Docs

- **Using PulpFrame:** the Help page in the app (`/help`): libraries, reading, frame view, fixing panels, keyboard shortcuts, backups, browsers, privacy. It works offline and matches the version you run.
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

GitHub Actions builds the installers for macOS, Windows and Linux and runs the self-test on each (`.github/workflows/desktop.yml`). A `v*` tag puts them on a draft release. They aren't code-signed yet: on a Mac, right-click the app and choose **Open** the first time; on Windows, choose **More info**, then **Run anyway**.

## Branding

The social-sharing image lives in `public/og-image.jpg`. Its source is `design/og-image.html`; re-render it with `python design/render-og.py`. Fonts in `design/fonts/` (Anton, Alfa Slab One, Space Grotesk, Oswald) are under the SIL Open Font License; see the `OFL-*.txt` files.

## License

PulpFrame's code is released under the [MIT License](LICENSE). The bundled fonts in `design/fonts/` keep their own SIL Open Font License.

---

pulpframe.com · by Christopher Schweda
