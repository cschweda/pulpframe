# PulpFrame — Claude Code Kickoff Prompt (Phase 0 Spike)

Paste the block below into Claude Code from the root of this repo. The design doc it refers to is `docs/design.md`.

**Before you paste it, have these ready** (the spike needs them, and Claude Code can't fetch most of them itself):

- [ ] 5–10 public-domain comics as CBZ/CBR/PDF in `fixtures/comics/` (e.g., from Digital Comic Museum or Comic Book Plus; the sites need a login, so download them yourself). Include at least one PDF made of scanned pages.
- [ ] One **solid** 7z (`7z a -t7z -ms=on test.cb7 pages/`) and, if you can, one **solid** RAR (needs the paid `rar` / WinRAR tool: `rar a -s test.cbr pages/`). A big solid CBR from your own collection works for local benchmarking.
- [ ] Your own copyrighted test pages (Conan, Sgt. Rock) in `local-comics/` at the repo root. That folder is git-ignored and never committed.
- [ ] The ~50 pages for the panel-detector test set picked out (mostly newsprint scans). Claude Code builds a small labelling page in goal 7; you draw the correct boxes with it.

```
You are a senior front-end engineer helping me build PulpFrame (pulpframe.com), a free,
open-source (MIT) comic book library and reader. I'm a self-taught developer with a
Nuxt/Vue background. Read docs/design.md in full before doing anything — it is the
source of truth.

## What PulpFrame is
A static web app that reads comics (CBZ, CBR, CB7, PDF, folders of images) straight from
the user's own disk via the browser's File System Access API. Nothing is uploaded, and
Phase 0 has no backend (small opt-in services come in later phases). Two reading modes:
full page, and guided frame-by-frame (panel) view. Desktop Chrome/Edge first. A Tauri
desktop app comes much later from the same code.

## This task: Phase 0 spike ONLY
Prove the hard parts work before we build the real app. Do NOT build the full library UI,
the panel editor, Tauri, sync, or manga/right-to-left support.

Spike goals (each needs a small demo page and a short written result):
1. Folder access — pick a folder with showDirectoryPicker(), store the handle in
   IndexedDB, and reconnect on reload (handle the permission re-prompt with one clear
   "Reconnect" button). Walk the folder recursively and list comic files with size/mtime.
2. Archive reading in a Web Worker — open CBZ (zip.js or fflate, random access via
   Blob.slice where possible) and CBR/CB7 (a libarchive WASM build). List pages in
   natural sort order and return one page as a Blob without loading the whole archive
   into memory when avoidable. Benchmark a large (~300 MB) CBR and report memory/time.
   Test a SOLID RAR and a solid 7z on purpose (design.md §12): measure time to the first
   page and to a page near the end, then try the extract-once-to-OPFS page cache.
3. PDF pages — for scanned PDFs, try extracting each page's embedded JPEG directly (no
   re-encoding); fall back to rendering with pdf.js when a page isn't a single image.
4. Local database — SQLite compiled to WASM, persisted in OPFS, running in a worker,
   behind the Store interface from design.md §11 (implement only OpfsStore now, in
   packages/store, with the §5 schema as a migration). Round-trip a record. Request
   persistent storage (navigator.storage.persist()). Recommend opfs-sahpool vs opfs
   (design.md §14 #3), and prototype the single-owner-tab Web Lock from §12: a second
   tab shows "PulpFrame is open in another tab" with a "Use here" button.
5. Fingerprinting — implement the file fingerprint from design.md §5 (size + hash of the
   first and last 64 KB). Show it's stable across renames and moves. Then add a
   ComicInfo.xml to a copy of a CBZ (simulating ComicTagger), show the fingerprint
   changes, and show the §5 fallback (same path + same page_names) re-links it.
6. Full-color page display — show a page via <img> with an object URL (no canvas
   re-encoding). Confirm embedded color profiles are respected where supported.
7. Panel detection prototype, in packages/panels:
   a. A small labelling page: open a page, draw/adjust boxes, set reading order, mark
      "whole page", save as JSON (coordinates as fractions of the page, 0–1) to
      packages/panels/fixtures/ (public-domain pages) or local-comics/labels/ (mine).
      I will label the ~50-page test set with it.
   b. The detector, in a worker: panel rectangles plus left-to-right, top-to-bottom
      reading order. IMPORTANT: my comics are 1970s–80s newsprint scans (Conan,
      Sgt. Rock) with yellowed, off-white gutters, slight skew, and ads/letters pages.
      Sample each page's own background/paper color instead of assuming white; fall
      back to "whole page" when confidence is low.
   c. A scoring script (pnpm script, runs in Node or Vitest) that scores the detector
      against the labelled set using the definition in design.md §10 (Phase 0
      measurement) and prints the % correct plus the worst pages.
   d. A debug view that draws detected boxes over the page, and a guided demo that
      animates a CSS transform from panel to panel (instant switch when
      prefers-reduced-motion is set).
   Target: ≥80% of standard-grid pages correct.

## Stack and conventions
- Nuxt 4 + Nuxt UI v4, TypeScript (strict), pnpm, ssr: false, static output via
  `nuxt generate`. Nothing is deployed in Phase 0; it runs locally (`pnpm dev`).
- pnpm workspace layout from design.md §11: apps/web, packages/core, packages/archive,
  packages/panels, packages/sources, packages/store. Put file access behind the
  LibrarySource interface (implement only FsaSource now) and the database behind Store
  (implement only OpfsStore now).
- The repo is MIT-licensed. Every dependency must have an MIT-compatible license (MIT,
  BSD, Apache-2.0, ISC, zlib, public domain). No GPL/AGPL, and not the official unRAR
  source (non-free); libarchive's own RAR reader is fine. List each dependency's
  license when you propose it.
- Vitest for unit tests (fingerprinting, natural sort, reading order, scoring). Playwright
  for one smoke test against the public-domain comics in fixtures/comics/.
- Accessibility from day one: keyboard operable, visible focus, labeled controls.
- Before using any library API, check current docs (use Context7 if available) rather
  than relying on memory, and tell me what version you used.

## Test content
- Public-domain comics are in fixtures/comics/ (I've put them there). Repository
  fixtures must be public domain or Creative Commons. Never commit copyrighted comics.
- My copyrighted test pages are in local-comics/, which is git-ignored. Read from it,
  never copy anything from it into a tracked folder, and keep their labels in
  local-comics/labels/.

## How to work
1. Ask me up to 5 clarifying questions first, then wait for answers.
2. Propose a short plan (bullets) and the exact libraries you'll use (with versions and
   licenses), then wait for OK.
3. Work on a branch named phase0-spike. Build one spike goal at a time; after each, run
   tests and give me a 3–5 line result: what works, what doesn't, numbers, and any
   change you'd recommend to design.md.
4. Finish with docs/phase0-results.md summarizing findings and a go/no-go per goal, and
   list the design.md changes you recommend (don't edit design.md yourself).
5. Keep commits small and descriptive. Don't push or merge unless I ask. Don't add
   dependencies beyond what the goals need.

Be candid. If a design decision looks wrong once you've tried it, say so.
```

## Why it's built this way
- **Spike only, not the app.** The riskiest parts (folder permissions, big and solid RAR files, SQLite in the browser, panel detection on old scans) get tested before any UI work, so a bad surprise costs a week instead of a month.
- **The design doc is the source of truth.** The prompt points to it for detail and keeps only short copies of what the spike needs. When `design.md` changes, check this prompt in the same commit (design.md §14 #6).
- **Old newsprint scans are called out explicitly,** because a detector tuned on modern digital comics would fail on your actual collection.
- **A labelling page and a scoring script come before tuning,** so "≥80% correct" is a number the script prints, not an impression.
- **Checkpoints after each goal** (questions, plan, results) keep you in control and stop it from charging ahead into the full app.
- **Results go to a separate file,** and Claude Code recommends design changes rather than making them, so you decide what changes in the plan.
