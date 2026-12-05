# PulpFrame — Phase 0 spike results

Findings from the Phase 0 spike (`docs/kickoff-prompt.md`), recorded as each goal finishes. Recommended changes to `docs/design.md` are listed at the end; design.md itself is not edited by the spike.

**Environment:** macOS (Apple silicon), Node 24.22, pnpm 12.23, Nuxt 4.7.1, Nuxt UI 4.13.1, Vite 8.4, Vue 3.5, TypeScript 6.0 (7.0 shipped the day the spike started; not adopted yet), Vitest 5.1.2, Playwright 1.65.2 (Chromium).

| Goal | Status | Go / no-go |
|---|---|---|
| Setup | Done | — |
| 7a Labelling tool | Done | Go |
| 1 Folder access | Done (needs a manual check in real Chrome) | Go |
| 2 Archive reading | — | — |
| 3 PDF pages | — | — |
| 6 Full-color display | — | — |
| 4 Local database | — | — |
| 5 Fingerprinting | — | — |
| 7b–d Detector + scoring | — | — |

---

## Setup: workspace and test material

- pnpm workspace as in design.md §11, plus `packages/store`. Packages are consumed as TypeScript source (no build step).
- **pnpm 12 blocks dependency build scripts** until approved: `allowBuilds` in `pnpm-workspace.yaml` (esbuild allowed, vue-demi denied).
- **Icons:** with `ssr: false` and a static build there is no server for Nuxt Icon's endpoint, so any icon not in the client bundle silently fails to render. Fixed with `icon.clientBundle.scan: true` and the Lucide set installed locally. Font providers are turned off so the app makes no CDN requests.
- **Test comics** (`scripts/fetch-fixtures.sh`, sources in `fixtures/comics/SOURCES.md`): 6 public-domain items from the Internet Archive (Public Domain Mark) and Pepper&Carrot (CC-BY 4.0), ~450 MB, not committed.
- **No solid RAR among the public-domain downloads.** All three CBRs are RAR4, non-solid. A solid RAR can only be created with the paid `rar` tool, so solid-RAR testing depends on a file from the author's collection. Two solid 7z archives are built from the CBZs.
- **Homebrew's 7-Zip (`7zz` 26.06) lists RAR files but can't extract them** ("Unsupported Method"); its RAR decoder is left out. macOS's built-in `tar` (bsdtar, libarchive 3.7.4) extracts the RAR4 files fine, a good early sign for the libarchive-based reader in goal 2.

## 7a: Panel labelling tool — Go

- `/label`: pick a pages folder (read) and a labels folder (read/write); both are remembered in IndexedDB and reconnect with one button. Draw, move, resize, reorder and delete boxes; page kind; whole-page flag; optional note. Autosaves one JSON file per page, coordinates as fractions of the page (0–1), rounded to 4 decimals.
- Keyboard: N/P pages, arrows move (Shift: bigger steps), Alt+arrows resize, `[` `]` reorder, Delete, O auto-order, W whole page. Every panel is also in a list of buttons for keyboard and screen-reader use; changes are announced.
- Test set: 27 public-domain pages (`scripts/extract-label-pages.sh`: every 3rd page of Jumbo Comics #105, every 5th of Pirates Comics #1), byte-identical to the originals. Labels are committed to `packages/panels/fixtures/labels/`; the author's own pages and labels stay in `local-comics/`.
- Tests: label format, IoU and reading order (Vitest); label, save and resume (Playwright).
- **Finding:** Golden Age pages (e.g., Jumbo #105) have curved and irregular panel borders and art crossing the gutters. Rectangles work as zoom targets, but the detector should report the bounding rectangle of each panel, not its outline.

## 1: Folder access — Go (pending a manual check)

- `FsaSource` implements `LibrarySource`: `list`, `pickLibrary`, `access`, `reconnect`, `walk`, `open`, `remove`. Handles and library records live in IndexedDB.
- `/library`: add a folder (optional name), scan with live progress, table of comics with format, size and date; one "Reconnect libraries" banner for every library that needs it; rescan; remove (never touches files). Picking the same folder twice reuses the existing library (`isSameEntry`).
- Scanner: breadth-first and iterative; skips dot-files, macOS `._` resource forks (common on exFAT drives), `__MACOSX` and Windows system folders; treats a folder holding images directly as one comic (`images` format); natural sort.
- **Speed (OPFS, Playwright, Chromium):** 250 comics in 25 folders in 0.03 s; 10,000 comics in 500 folders in 0.79 s. OPFS is faster than a real disk through the picker, so these are a floor. **Pending:** a scan of the author's real folder.
- **Not automatable:** Playwright can't drive the native folder dialog or Chrome's permission prompt. Tests stand OPFS folders in for picked ones and simulate a dropped permission. **Pending manual check in real Chrome:** pick a folder; reload; confirm whether Chrome offers "Allow on every visit"; with two libraries needing reconnect, confirm one click can grant both (each `requestPermission` call may need its own user gesture).
- Format comes from the extension; misnamed archives (a ZIP called `.cbr` is common) are left to goal 2, which checks the file's first bytes.

## Recommended design.md changes (so far)

1. **§11 `LibrarySource`** needs `list()`, `access()` (check without prompting), `reconnect(refs[])` taking several libraries at once, and `remove()`, in addition to `pickLibrary`, `walk` and `open`. `reconnect(ref)` on one library doesn't fit the single "Reconnect libraries" banner in §6.
2. **§5 / §11 image folders:** `open()` returns one file, which doesn't fit a folder-of-images comic. Add `listPages(ref, relPath)` (or have `open` return a page list for `images` entries).
3. **§7.2:** panel boxes are bounding rectangles; irregular Golden Age panels are expected and fine as zoom targets.
4. **§6 scanning:** skip dot-files and `._` resource forks explicitly; the design doesn't mention them, and on exFAT drives they double the file count and look like comics.
