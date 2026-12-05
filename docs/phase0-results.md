# PulpFrame — Phase 0 spike results

Findings from the Phase 0 spike (`docs/kickoff-prompt.md`), recorded as each goal finishes. Recommended changes to `docs/design.md` are listed at the end; design.md itself is not edited by the spike.

**Environment:** macOS (Apple silicon), Node 24.22, pnpm 12.23, Nuxt 4.7.1, Nuxt UI 4.13.1, Vite 8.4, Vue 3.5, TypeScript 6.0 (7.0 shipped the day the spike started; not adopted yet), Vitest 5.1.2, Playwright 1.65.2 (Chromium).

| Goal | Status | Go / no-go |
|---|---|---|
| Setup | Done | — |
| 7a Labelling tool | Done | Go |
| 1 Folder access | Done (needs a manual check in real Chrome) | Go |
| 2 Archive reading | Done (solid RAR and RAR5 untested: no sample) | Go |
| 3 PDF pages | Done | Go |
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

## 2: Archive reading — Go

- **Libraries:** `@zip.js/zip.js` 2.25.1 (BSD-3-Clause) for CBZ; `libarchive-wasm` 1.2.0 (MIT, libarchive 3.7) for CBR and CB7. `libarchive.js` 2.0.2 was dropped: unmaintained since January 2024, and it re-walks the archive from the start for every page, which makes solid archives quadratic.
- **Everything runs in one module worker** (`packages/archive/src/worker.ts`); the UI talks to it through `ComicReader` (`@pulpframe/archive/client`). Works in `nuxt dev` and in the static `nuxt generate` build (the worker and `libarchive.wasm` are emitted as assets; tests pass against both).
- **Format from the first bytes, never the extension** (ZIP, RAR4, RAR5, 7z, PDF). A ZIP named `.cbr` opens and is flagged "misnamed"; a non-archive gets a plain error.
- **Pages:** images only (JPEG, PNG, GIF, WebP, AVIF, BMP), natural sort on the full path; skips `__MACOSX`, `._` forks, dot-files, `.sfv`, `ComicInfo.xml` (noted for goal 5). Verified page-for-page and byte-for-byte against `bsdtar` on all 8 test comics and 31 of the author's (Vitest, `fixtures.test.ts`; it searches `local-comics/issues/` including series subfolders).
- **CBZ: random access.** zip.js reads the central directory and then only the requested entry (`File.slice`), so a 300 MB CBZ lists in 2 ms and needs no cache.
- **CBR/CB7: list, then extract once.** libarchive-wasm can only read from memory, so the archive is copied into the WebAssembly heap. Listing is nearly free even for solid 7z (libarchive skips without decompressing). Then one background pass in archive order writes every page to an OPFS cache (sync access handles); a request for a page not reached yet waits for the pass. Reopening a comic serves pages straight from OPFS.

**Benchmark** (Chromium, Playwright, Apple silicon; `BENCH=1 pnpm test:e2e e2e/archive.spec.ts`; "list" includes copying the file into memory):

| Comic | Size | Pages | List | First page | Full extraction | Every page | Reopen: first page |
|---|---|---|---|---|---|---|---|
| Omnibus, solid 7z | 298 MB | 264 | 477 ms | 562 ms | 3.8 s | 3.4 s | 76 ms |
| Omnibus, CBZ (stored) | 303 MB | 264 | 2 ms | 65 ms | — | 0.6 s | — |
| Adventure, CBR | 166 MB | 196 | 57 ms | 93 ms | 1.0 s | 1.0 s | 35 ms |
| Superworld #1, solid 7z | 134 MB | 68 | 206 ms | 286 ms | 0.57 s | 0.39 s | 71 ms |
| Superworld #1, CBZ | 134 MB | 68 | 2 ms | 62 ms | — | 0.25 s | — |
| Pirates #1, solid 7z (LZMA2, max) | 19 MB | 52 | 11 ms | 68 ms | 0.66 s | 0.54 s | 14 ms |
| Savage Sword #66–71 (author's), CBZ/CBR | 25–52 MB | 67–68 | 2–82 ms | 33–108 ms | 0.05–0.19 s | 0.03–0.17 s | 6–28 ms |
| Weird Tales ×9, Amazing Stories ×3 (author's pulps), CBR/CBZ | 17–126 MB | 29–148 | 30–200 ms | 84–292 ms | 0.03–0.7 s | 0.01–0.3 s | 10–52 ms |
| Courtyard, Fangoria, Zombie World, Sgt. Rock (author's), CBR | 4–17 MB | 11–69 | 2–30 ms | 5–64 ms | 0.02–0.13 s | under 0.1 s | 5–17 ms |

A cached or random-access page comes back in about 15 ms (the floor is the worker round-trip); the worst wait, on the 300 MB solid 7z while extraction was still running, was 54 ms.

- **Memory:** the WebAssembly heap grows to fit the largest archive opened (358 MB after the 300 MB 7z) and **never shrinks**, even after the archive is freed. libarchive-wasm also caps the heap at 2 GB, so **CBR/CB7 files over ~1.9 GB can't be opened** in the browser.
- **Not tested, no sample available:** solid RAR, RAR5, password-protected archives, archives over 2 GB. All 24 of the author's CBRs are RAR4 and non-solid, like the public-domain ones. Two of them (Zombie World #2–3) are really ZIPs; they open and are flagged misnamed.
- **Private windows have a much smaller page cache.** In an incognito-style profile (Playwright's default), Chrome's `storage.estimate()` reports a 10 GB quota, but OPFS writes fail with `QuotaExceededError` ("No space available") at about 1.4 GB, with 190 GB free on disk. The cache then keeps that comic's pages in memory, as designed: every page still reads, the comic just isn't cached for next time. In a normal profile the same run stored 1.8 GB without a miss. The reason is now reported (`cacheFallback` in the progress events and metrics).
- **Hostile archives:** a page's declared size is never trusted. Reads go in bounded 8 MB chunks, allocations are checked, and any page over 256 MB unpacked is refused (CBZ and RAR/7z alike). Tested with a 300 MB page of zeros that compresses to under 1 MB.
- Fixed along the way: choosing the same file twice in a file input fires no `change` event, so the input is cleared after each pick.

## 3: PDF pages — Go

- **Fast path, our own code** (`packages/archive/src/pdf-plan.ts`, ~590 lines, no dependency): pdf.js can't return an image's original bytes (it decodes them), so a small lazy PDF reader runs in the archive worker. It reads the xref data (classic tables, xref streams, object streams, incremental updates, FlateDecode with PNG predictors), the page tree, each page's content stream and image dictionary, and never the images. A page qualifies when its content does nothing but draw one DCT (JPEG) image over the whole page: no text, paths, masks, Decode arrays, rotation, crop or CMYK. Such a page is served as `file.slice(offset, length)`: the JPEG's original bytes straight from disk, nothing decoded or copied. Anything unexpected makes a page fall back, never an error.
- **Fallback:** `pdfjs-dist` 6.5.438 (Apache-2.0). pdf.js 6 parses in its worker and paints in a second "renderer" worker (OffscreenCanvas). It reads the file lazily through a range transport backed by `File.slice`. Its wasm decoders (JPEG 2000, JBIG2), CMaps and standard fonts are served from `/pdfjs/` by the app itself, with no CDN.
- **Finding: Internet Archive PDFs never qualify.** Their pages are "mixed raster content": a JPEG 2000 background, a JPEG 2000 foreground and a JBIG2 mask. Chrome can't show JPEG 2000, so every page goes through pdf.js. The fast path pays off for PDFs made by img2pdf, scanner apps and "combine images" tools.
- **Test files** (`scripts/build-pdf-fixtures.py`, standard library plus optional qpdf): a JPEG-per-page PDF built from the Superworld CBZ; the same through `qpdf --object-streams=generate`; and "Mixed pages.pdf" with a known answer for each page (full JPEG; JPEG plus text; vector; rotated page; inset image; full JPEG through marked content and a clip). Vitest checks the classification and that the bytes served are identical to the CBZ's JPEGs.

| PDF | Size | Pages | Plan | First page | Every page |
|---|---|---|---|---|---|
| Superworld, one JPEG per page (xref table) | 134 MB | 68 (all JPEG) | 37 ms | 91 ms | 19 ms |
| Same, object streams + xref stream | 134 MB | 68 (all JPEG) | 43 ms | 97 ms | 19 ms |
| Mixed pages | 7.6 MB | 2 JPEG, 4 drawn | 8 ms | 81 ms | 0.29 s |
| Superworld, Internet Archive (MRC) | 26 MB | 68 drawn | 68 ms | 670 ms | 15.4 s (226 ms a page, max 594) |

Drawn at 900 CSS px wide; "plan" reads under 5% of the file. The plan step's cost grows with page count, not file size.

- **Main thread:** no long tasks (>50 ms) while drawing the 68 Internet Archive pages, with pdf.js's renderer worker or without it (`/archive?pdf-main-thread`; worker lists confirmed which mode ran). For these scans nearly all the time is JPEG 2000/JBIG2 decoding, which happens in pdf.js's parsing worker either way, and main-thread painting is split into short slices. Heavy vector art (digital-first comics) is untested: no sample.
- **Size:** pdf.js adds ~3.8 MB to the static build (workers ~1.6 MB, wasm 1.4 MB, CMaps 1.6 MB, fonts 0.8 MB), fetched only when a PDF page needs drawing. The build is 7.6 MB in total.
- **Not handled yet:** drawn pages are on a canvas, not an image, so the panel detector and the guided view need a way to get pixels (render to an `ImageBitmap` at a known scale). Password-protected PDFs fall back to pdf.js, which will need a password prompt.

## Recommended design.md changes (so far)

1. **§11 `LibrarySource`** needs `list()`, `access()` (check without prompting), `reconnect(refs[])` taking several libraries at once, and `remove()`, in addition to `pickLibrary`, `walk` and `open`. `reconnect(ref)` on one library doesn't fit the single "Reconnect libraries" banner in §6.
2. **§5 / §11 image folders:** `open()` returns one file, which doesn't fit a folder-of-images comic. Add `listPages(ref, relPath)` (or have `open` return a page list for `images` entries).
3. **§7.2:** panel boxes are bounding rectangles; irregular Golden Age panels are expected and fine as zoom targets.
4. **§6 scanning:** skip dot-files and `._` resource forks explicitly; the design doesn't mention them, and on exFAT drives they double the file count and look like comics.
5. **§8 archives:** use extract-once for *every* RAR and 7z, not just solid ones: listing is free, extraction is ~1 s per 100 MB, and one code path is simpler than detecting solidity. CBZ stays random-access with no cache.
6. **§8 / §12 memory:** restart the archive worker after a large RAR/7z is closed (e.g. heap over 512 MB and no extraction running), because WebAssembly memory never shrinks. Document the ~1.9 GB limit for CBR/CB7 on the web; the desktop app can use native libarchive.
7. **§8 cache key:** the spike keys the page cache by name, size and modified time; switch to the fingerprint from goal 5 so renamed files keep their cache. The ~2 GB cap and eviction (§14 decision 4) still need building, and the cap can't rely on `storage.estimate()`: in a private window writes fail at ~1.4 GB while it reports 10 GB. Evict on `QuotaExceededError` and retry, and tell the user when a comic is only held in memory (it then costs its full size in RAM).
8. **§12 risks:** solid RAR and RAR5 remain unverified; ask early users for samples before Phase 1 ends.
9. **§8 PDF:** keep the single-JPEG fast path (cheap, exact), but don't count on it: Internet Archive PDFs are layered JPEG 2000 + JBIG2 and always need pdf.js. Use pdf.js 6 with its renderer worker; at ~0.2–0.6 s a page, pre-render the next page while the current one is read.
10. **§7.2 / §8:** drawn PDF pages need a pixel source for panel detection (an `ImageBitmap` at a fixed scale) as well as a canvas for display.
