# PulpFrame — High-Level Design Document

**Name:** PulpFrame — pulpframe.com (registered December 4, 2026)
**Author:** Christopher Schweda
**Status:** Draft v0.4 — December 4, 2026 (hosting moved to a DigitalOcean droplet; see §3)
**License intent:** Free and open source (give-away project)

---

## 1. Summary

A free, open-source comic book library and reader that runs **entirely on the reader's own machine**. You point it at one or more folders of comics and read them as full pages or panel by panel, in full color. Nothing is uploaded anywhere.

The web version comes first and gets perfected first. A downloadable desktop app, built from the same code, comes in a later phase.

---

## 2. Goals and non-goals

### Goals
1. **Multiple library locations.** Add, rename and remove any number of folders as libraries.
2. **Two reading modes:** full page (single, double-page spread, fit width/height) and guided **frame-by-frame** view.
3. **Faithful full color.** Show the original page images without recompressing them.
4. **Same experience everywhere.** The later desktop app runs the same UI and the same features from the same codebase.
5. **Dead simple.** Open the site, add a folder, start reading. No account, no Docker, no server to run.
6. **Private by design.** Comics never leave the user's computer.
7. **Accessible.** Keyboard operable, screen-reader-friendly library UI, and support for reduced motion.

### Non-goals (for now)
- Hosting, storing or streaming anyone's comics.
- User accounts, cloud sync or social features.
- Buying comics or handling DRM.
- Fetching metadata from online databases such as ComicVine (possible later).
- Mobile phone apps (see Phase 6).
- Manga and right-to-left reading in the MVP (see Phase 5).
- Syncing between computers in the MVP (see Phase 5).

---

## 3. The key architecture decision: no server for comics

### Why comics never go to the server
The site is hosted on a DigitalOcean droplet, but a server **can't read files on your computer**. For it to serve your comics, the files would have to be uploaded to the droplet (or reached through a tunnel to your home network). That breaks the give-away goal in two ways:
- Each user would need their own server, or you'd end up hosting other people's comics, with the storage cost and copyright exposure that comes with it.
- Every user would face a setup step, which works against "dead simple."

### What we do instead: the browser is the "server"
The web version is a **static single-page app**. The browser downloads the app's code once, and the app then reads comics **straight from the user's disk** through the browser's File System Access API. All the work happens on the user's machine: opening archives, scanning libraries, detecting panels, storing progress.

```
┌──────────────────────────────┐        app code only (HTML/JS/WASM)
│  DO droplet (Nginx, static)  │ ───────────────────────────────────┐
└──────────────────────────────┘                                    ▼
                                         ┌──────────────────────────────────────┐
                                         │  User's browser (Chrome/Edge)        │
                                         │  • Nuxt SPA (UI)                     │
                                         │  • Workers: archive reader (WASM),   │
                                         │    panel detector, thumbnailer       │
                                         │  • SQLite (WASM) in OPFS: catalog,   │
                                         │    progress, panel maps, settings    │
                                         └──────────────┬───────────────────────┘
                                                        │ File System Access API
                                                        │ (read-only directory handles)
                                         ┌──────────────▼───────────────────────┐
                                         │  User's own folders on local disk    │
                                         │  CBZ · CBR · CB7 · PDF · image dirs  │
                                         └──────────────────────────────────────┘
```

**What this gives you:**
- **Cheap, simple hosting.** The reader is static files served by Nginx on the droplet (provisioned with Laravel Forge). The droplet hosts the app, never anyone's comics.
- **Nothing to store or moderate.** You never hold anyone's comics or personal data.
- **Easy to give away.** Users visit a URL, or run `pnpm build` and host it themselves.

### The trade-off to accept
Only Chromium-based browsers can pick a folder and keep access to it. `showDirectoryPicker()` works in **Chrome, Edge, Opera and Chrome for Android**. Firefox and Safari don't support it, and both vendors have publicly opposed the API, so support isn't expected soon.

Plan for that:
- **Primary target (Phase 1):** desktop Chrome and Edge.
- **Fallback (Phase 3):** in Firefox and Safari, a classic `<input type="file" webkitdirectory>` folder picker works everywhere. It lets you read for the current session, but the app can't keep the folder connected afterward, so you pick it again on each visit. Progress and panel maps still save, matched by file fingerprint (see §5).
- **Full fix (Phase 4):** the desktop app removes the browser limitation entirely.

> Before Phase 1 starts, re-check current browser support and how Chrome handles persistent folder permissions. This is the part of the design most likely to change.

### What the droplet is for
The droplet serves the static reader, and later runs a few small services **around** it. None of them ever receive comic files.

| Service | Phase | What it stores | Notes |
|---|---|---|---|
| Static site (Nginx) | 1 | App code only | Sets security and caching headers. If the SQLite `opfs` mode is used, Nginx must send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`; the `opfs-sahpool` mode needs neither (single tab only). Decide in Phase 0. |
| Demo library | 1 | A few public-domain comics and pulps | Lets visitors try PulpFrame before connecting their own folders. Needs a read-only URL adapter (`HttpSource`, §11) used only for the demo. |
| Self-hosted analytics | 1 | Anonymous page views | Umami or self-hosted Plausible on the same droplet. |
| Sync service | 5 | Reading progress and panel corrections, keyed by file fingerprint | Small Node service + SQLite. A few KB per user. Opt-in. |
| Shared panel maps | 6 (optional) | Panel box coordinates only, keyed by fingerprint | Opt-in and anonymous, since fingerprints could reveal what someone owns. |
| Metadata proxy | 6 (optional) | Cached series/issue/year lookups | Keeps the API key server-side; check the API's terms first. |

**Operations:** HTTPS via Forge (Let's Encrypt). Build with GitHub Actions (`pnpm generate`) and copy the output to the droplet rather than building on the server. Add the site to UptimeRobot. If traffic grows, put Cloudflare's free tier in front for caching and a global CDN. Desktop installers (Phase 4) go on GitHub Releases rather than the droplet.

---

## 4. Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Framework | **Nuxt 4 + Nuxt UI v4**, TypeScript, pnpm | `ssr: false` (SPA). Static output via `nuxt generate`. |
| Hosting | **DigitalOcean droplet** via Laravel Forge, Nginx | Static files for the reader; small Node + SQLite services added in later phases (§3). |
| Local database | **SQLite compiled to WASM**, persisted in OPFS | Keeps your SQLite-first habit. Runs in a worker. |
| CBZ / ZIP | zip.js or fflate | Prefer random-access reading so a 300 MB file isn't loaded all at once. |
| CBR / RAR / CB7 | libarchive compiled to WASM (e.g., `libarchive.js` / `libarchive-wasm`) | Handles RAR4, RAR5, 7-Zip. Runs in a Web Worker. |
| PDF | pdf.js | Renders pages to images. |
| Panel detection | Custom gutter/contour detector in a Web Worker (OpenCV.js or a lean TypeScript implementation, inspired by Kumiko) | See §7. |
| Desktop app (later) | **Tauri 2** | Same SPA; native file-system adapter. |
| Testing | Vitest + Playwright | Playwright runs against a fixture library of public-domain comics. |

**Test content:** use public-domain Golden Age comics (Digital Comic Museum, Comic Book Plus) and Creative Commons comics such as *Pepper&Carrot*. Ship a small demo library so new users can try the reader before connecting their own folders.

---

## 5. Data model (SQLite, local)

```
library      id, name, handle_ref, kind ('fsa' | 'session' | 'native'),
             added_at, last_scanned_at, watch (bool)

issue        id, library_id, rel_path, file_name, size, mtime,
             fingerprint, format, page_count, series, number, title,
             year, cover_thumb (blob), comicinfo_json, rtl (bool)

progress     issue_id, page_index, panel_index, mode ('page'|'panel'),
             finished (bool), updated_at

panel_map    fingerprint, page_index, panels_json, source ('auto'|'edited'),
             detector_version, updated_at

settings     key, value_json
```

**Fingerprint.** Each file gets a fingerprint from its size plus a hash of its first and last 64 KB. Progress and panel edits attach to the fingerprint, not the path. That means they **survive renames and moves**, carry over between the web and desktop versions, and could someday be shared between users (§11).

**Directory handles** can't be stored in SQLite, so they go in IndexedDB, keyed by `library.handle_ref`.

**Metadata.** Read `ComicInfo.xml` when it's present. Otherwise guess series, number and year from the filename and folder name. Never write into the user's comic files.

---

## 6. Libraries

- **Add library:** pick a folder, then give it a name. The first scan runs in a worker and shows progress. Covers appear as they're processed.
- **Multiple libraries:** a sidebar lists each library, plus an **"All comics"** view across all of them.
- **Rescan:** on demand, and automatically when the app opens if "watch" is on. A rescan compares path, size and modification time, and only new or changed files get reprocessed.
- **Permissions:** if the browser asks to re-confirm folder access, show one clear "Reconnect libraries" banner rather than a separate prompt for each folder.
- **Organizing:** browse by library, series and folder. Lists for Continue reading, Recently added and Unread. Search by title or series.
- **Read-only always.** The app never modifies, moves or deletes the user's files.

---

## 7. Reading modes

### 7.1 Full page
- Fit width, fit height, fit page, or 100%.
- Single page or double-page spread, with automatic detection of wide spread pages.
- Left-to-right or right-to-left (manga), set per issue and remembered.
- Navigate with keyboard, click/tap zones, swipe and the mouse wheel. A page scrubber shows thumbnails.
- Preload the next 2–3 pages so page turns are instant.

### 7.2 Frame-by-frame (guided view)
**Pipeline: detect once → cache → let the user correct it.**

1. **Detect.** Each page goes to a worker, which finds panel rectangles from the gutters and contours and works out a reading order (rows top to bottom, then left to right or right to left within a row; handles nested panels and full-page splashes).
2. **Cache.** Results are saved in `panel_map` under the file's fingerprint, so detection only ever runs once per page. Pages are detected in the background ahead of the reader.
3. **Correct.** A panel editor lets the user drag, resize, add, delete and reorder panel boxes, or mark a page as "show whole page." Edited pages are saved as `source = 'edited'` and are never overwritten by future detector versions.

**Rendering:**
- The full-resolution page image stays on screen. Moving between panels animates a CSS transform from one panel's box to the next, so the image is never cropped or re-encoded.
- The area outside the current panel is dimmed with a matte. Users can choose black, white or a blurred background.
- If `prefers-reduced-motion` is set, panels change instantly with no animation.
- At the last panel of a page, the next action shows the whole next page briefly, then zooms into its first panel. This is a setting.
- Users can switch between page and panel view at any time without losing their place.

**This is the main differentiator.** Other readers either don't have frame view or work it out on every visit and discard the result. Saved, correctable panel maps mean a page that's been fixed stays fixed.

---

## 8. Color and image fidelity

- Pages are displayed from the **original image bytes** through `<img>` and object URLs. Canvas is used only for detection and thumbnails, never for what's shown on screen.
- Embedded color profiles are honored wherever the browser supports them, and wide-gamut screens are left to show the image as created.
- Supported formats: JPEG, PNG, GIF, WebP, AVIF, and JPEG XL where the browser supports it (show a clear notice where it doesn't).
- No forced sharpening, filtering or recompression. Optional display filters such as brightness are off by default and never change the file.

---

## 9. Accessibility

Given your ADA/Title II work, this should be a strength rather than an afterthought:
- The whole library and reader can be used from the keyboard with visible focus. Shortcuts are documented and can be changed.
- The library UI is screen-reader-friendly: labeled controls and announcements for scan progress and page changes.
- Reduced-motion support in panel view; high-contrast theme option.
- Panel view itself is an accessibility feature for readers with low vision.
- An honest limitation: comic pages carry no alt text. Reading the text in panels aloud would need OCR and is noted as a possible future feature.

---

## 10. Phased roadmap

| Phase | Scope | Exit criteria |
|---|---|---|
| **0 — Spike** (1–2 wks) | Prove the hard parts: folder picking with a saved connection, reading CBZ and CBR in a worker, SQLite-WASM in OPFS, prototype panel detector on 50 sample pages. | Can open a 300 MB CBR and turn pages smoothly; detector gets ≥80% of standard-grid pages right. |
| **1 — Web MVP** | Multiple libraries, scanning, covers, series/folder browsing, full-page reader (single/spread, left to right), progress, settings, demo library served from the droplet. Chrome/Edge desktop. | Reads Chris's ~250-issue collection comfortably for a week; full scan under a minute. |
| **2 — Frame view** | Background detection (tuned for older scanned newsprint), cached panel maps, guided reader, panel editor, export/import of panel maps as JSON. | Guided reading is preferred over page view on a laptop screen for most issues. |
| **3 — Polish & reach** | Session-only mode for Firefox/Safari, offline support (PWA), performance tuning for libraries of 10k+ issues, full accessibility audit, docs site. | WCAG 2.2 AA audit passes; 10k-issue library scans and browses without lag. |
| **4 — Desktop app** | Tauri 2 wrapper around the same SPA, with a native file-system adapter. Optional "read on my tablet" mode: the desktop app serves your library over your home network, with nothing going to the cloud. | Feature parity with web; installers for macOS, Windows, Linux. |
| **5 — Sync & manga** | Progress and panel-map sync between Chris's computers (start with export/import; then an opt-in sync service on the droplet that moves only small progress data, never comics). Right-to-left manga reading and reading order. | Progress follows Chris from desktop to laptop. |
| **6 — Later / maybe** | Mobile apps (Tauri mobile or wrapper), optional metadata lookup, optional shared panel maps keyed by fingerprint. | — |

---

## 11. Code structure for "same app everywhere"

All file access goes through one interface, so the web version and the desktop app differ only in which adapter they plug in:

```ts
interface LibrarySource {
  pickLibrary(): Promise<LibraryRef>
  reconnect(ref: LibraryRef): Promise<boolean>
  walk(ref: LibraryRef): AsyncIterable<FileEntry>        // path, size, mtime
  open(ref: LibraryRef, relPath: string): Promise<Blob>  // lazy, sliceable
}

// Implementations
FsaSource      // Chrome/Edge: File System Access API (Phase 1)
SessionSource  // Firefox/Safari: webkitdirectory, per-session (Phase 3)
TauriSource    // Desktop: native fs via Tauri commands (Phase 4)
HttpSource     // Read-only demo library served from the droplet (Phase 1)
```

The reader, catalog, panel engine and UI never touch the file system directly. Proposed layout (pnpm workspace):

```
apps/web            Nuxt 4 SPA (also the Tauri front end)
apps/desktop        Tauri 2 shell (Phase 4)
packages/core       catalog, fingerprinting, metadata parsing, SQLite access
packages/archive    CBZ/CBR/CB7/PDF readers (workers)
packages/panels     detector + reading-order + panel map format
packages/sources    LibrarySource adapters
```

`packages/panels` should stand alone and be publishable on its own. A good open-source panel detector would be useful to other projects too.

---

## 12. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| File System Access API is Chromium-only | Firefox/Safari users get a weaker experience | Session-only fallback mode; desktop app in Phase 4; say so clearly on the landing page. |
| Repeated permission prompts | Friction on each visit | One "Reconnect libraries" banner; take advantage of persistent permissions where Chrome offers them. |
| Memory use with large RAR files | Crashes on big CBRs | Run in workers; random-access reading for ZIP; benchmark RAR handling in Phase 0; release pages promptly. |
| Panel detection accuracy | Frustrating guided reading | Cached results + editor; whole-page fallback per page; version the detector and never overwrite edits. |
| OPFS storage limits or eviction | Lost progress or panel maps | Request persistent storage; one-click export/import of the whole database as a backup. |
| Copyright perception | Being associated with piracy | The app hosts nothing and works only with the user's own files; the demo library is public domain only. |

---

## 13. Decisions (resolved December 4, 2026)

| # | Question | Decision | Effect on the design |
|---|---|---|---|
| 1 | Primary devices | **Desktop first, laptop second.** | Phase 1 targets desktop Chrome/Edge, which fits the browser constraint well. Design for large monitors and keyboard/mouse first; laptop trackpad gestures second. The tablet mode in Phase 4 is lower priority. |
| 2 | Collection size | **~250 issues to start; could grow very large.** | MVP performance target: 250 issues scan in under a minute. Keep the Phase 3 goal of 10k+ issues; incremental rescans and virtualized cover grids are required from the start, not added later. |
| 3 | Storage location | **Local drive only, no NAS.** | Network-share risks drop out. Scanning a local SSD is fast. |
| 4 | Manga / right-to-left | **Later phase.** Current collection is classic Western comics (Conan, Sgt. Rock). | Right-to-left reading moves from Phase 1 to Phase 5. Panel reading order is left to right only in the MVP, but the order logic stays pluggable. |
| 5 | Sync | **One computer is enough for the MVP; sync is a definite later feature.** | Sync is promoted from "maybe" to a planned phase. Fingerprint-keyed progress (§5) already prepares for it. |
| 6 | Name and domain | **PulpFrame**, pulpframe.com (registered). Also free at last check: pulpframe.dev, .app, .org and the npm name. | Repo `cschweda/pulpframe`; npm package names `pulpframe` and `@pulpframe/*` for workspace packages if the scope is free. Tagline idea: "Read your comics frame by frame." |

### Design note: older scanned comics
A collection of 1970s–80s newsprint comics changes what the panel detector has to handle. Phase 0 test pages should come from scans like these, not only modern digital comics:
- **Yellowed or tinted paper.** Gutters are off-white, cream or tan, not pure white. The detector should sample the page's own background color rather than assume white.
- **Imperfect scans.** Slight skew, uneven edges, scanner shadows at the spine, and art bleeding into gutters.
- **Non-story pages.** Ads, letters pages, text pages and house ads. These should fall back to whole-page view rather than produce bad panel boxes.
- **Hand lettering and dense captions.** Panels in this era are often small and text-heavy, which is exactly where frame view helps most.

Conan and Sgt. Rock are copyrighted, so they're fine for Chris's own local testing but must not go in the repo or the demo library. Public-domain war and sword-and-sorcery comics from the Golden and Silver Age are a good substitute for repository fixtures.
