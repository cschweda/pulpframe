# PulpFrame — Claude Code Kickoff Prompt (Phase 0 Spike)

Paste the block below into Claude Code from the root of this repo. The design doc it refers to is `docs/design.md`.

```
You are a senior front-end engineer helping me build PulpFrame (pulpframe.com), a free,
open-source comic book library and reader. I'm a self-taught developer with a Nuxt/Vue
background. Read docs/design.md in full before doing anything — it is the source of truth.

## What PulpFrame is
A static web app that reads comics (CBZ, CBR, CB7, PDF, folders of images) straight from
the user's own disk via the browser's File System Access API. Nothing is uploaded, and
Phase 0 has no backend (small opt-in services come in later phases). Two reading modes: full page, and guided frame-by-frame (panel) view.
Desktop Chrome/Edge first. A Tauri desktop app comes much later from the same code.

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
   Test a SOLID RAR and a solid 7z on purpose (see design.md §12): measure time to the
   first page and to a page near the end, and try the extract-once-to-OPFS cache.
3. PDF pages — for scanned PDFs, try extracting each page's embedded JPEG directly (no
   re-encoding); fall back to rendering with pdf.js when a page isn't a single image.
4. Local database — SQLite compiled to WASM, persisted in OPFS, running in a worker.
   Create the tables from design.md §5 and round-trip a record. Request persistent
   storage (navigator.storage.persist()).
5. Fingerprinting — implement the file fingerprint from design.md §5 (size + hash of the
   first and last 64 KB) and show it's stable across renames.
6. Full-color page display — show a page via <img> with an object URL (no canvas
   re-encoding). Confirm embedded color profiles are respected where supported.
7. Panel detection prototype — in a worker, detect panel rectangles and a left-to-right,
   top-to-bottom reading order. IMPORTANT: my comics are 1970s–80s newsprint scans
   (Conan, Sgt. Rock) with yellowed, off-white gutters, slight skew, and ads/letters
   pages. Sample each page's own background/paper color instead of assuming white; fall
   back to "whole page" when confidence is low. Draw detected boxes over the page in a
   debug view, and add a guided demo that animates a CSS transform from panel to panel
   (instant switch when prefers-reduced-motion is set). Target: ≥80% of standard-grid
   pages correct on my test set, using the labelled set and "correct" definition in
   design.md §10 (Phase 0 measurement). Store panel boxes as fractions of the page (0–1).

## Stack and conventions
- Nuxt 4 + Nuxt UI v4, TypeScript (strict), pnpm, ssr: false, static output via
  `nuxt generate`, deployed as static files to a DigitalOcean droplet (Nginx via
  Laravel Forge). No server code in Phase 0.
- pnpm workspace layout from design.md §11: apps/web, packages/core, packages/archive,
  packages/panels, packages/sources. Put file access behind the LibrarySource interface
  (implement only FsaSource now).
- Vitest for unit tests (fingerprinting, natural sort, reading order). Playwright for one
  smoke test against public-domain fixture comics.
- Accessibility from day one: keyboard operable, visible focus, labeled controls.
- Before using any library API, check current docs (use Context7 if available) rather
  than relying on memory, and tell me what version you used.

## Test content
- Repository fixtures must be public domain or Creative Commons (e.g., Golden Age comics
  from Digital Comic Museum or Comic Book Plus; Pepper&Carrot, CC-BY). Never commit
  copyrighted comics.
- I'll test locally with my own collection (copyrighted; stays on my disk only).

## How to work
1. Ask me up to 5 clarifying questions first, then wait for answers.
2. Propose a short plan (bullets) and the exact libraries you'll use, then wait for OK.
3. Build one spike goal at a time; after each, run tests and give me a 3–5 line result:
   what works, what doesn't, numbers, and any change you'd recommend to design.md.
4. Finish with docs/phase0-results.md summarizing findings and a go/no-go per goal, and
   list the design.md changes you recommend (don't edit design.md yourself).
5. Keep commits small and descriptive. Don't add dependencies beyond what the goals need.

Be candid. If a design decision looks wrong once you've tried it, say so.
```

## Why it's built this way
- **Spike only, not the app.** The riskiest parts (folder permissions, big RAR files, SQLite in the browser, panel detection on old scans) get tested before any UI work, so a bad surprise costs a week instead of a month.
- **The design doc is the source of truth.** The prompt points to it instead of repeating it, which keeps them from drifting apart.
- **Old newsprint scans are called out explicitly,** because a detector tuned on modern digital comics would fail on your actual collection.
- **Checkpoints after each goal** (questions, plan, results) keep you in control and stop it from charging ahead into the full app.
- **Results go to a separate file,** and Claude Code recommends design changes rather than making them, so you decide what changes in the plan.
