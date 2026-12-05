# PulpFrame — Phase 0 spike results

Findings from the Phase 0 spike (`docs/kickoff-prompt.md`), recorded as each goal finishes. Recommended changes to `docs/design.md` are listed at the end; design.md itself is not edited by the spike.

**Environment:** macOS (Apple silicon), Node 24.22, pnpm 12.23, Nuxt 4.7.1, Nuxt UI 4.13.1, Vite 8.4, Vue 3.5, TypeScript 6.0 (7.0 shipped the day the spike started; not adopted yet), Vitest 5.1.2, Playwright 1.65.2 (Chromium).

**Verdict: Go for Phase 1.** Every hard part works in Chromium: a connected folder that survives reloads, CBZ/CBR/CB7 and image PDFs read in a worker (solid archives through an OPFS page cache), original-bytes display with colour profiles honoured, SQLite in OPFS with one owning tab, fingerprints that survive renames, moves and tagging, and a gutter-cut panel detector that reads rows left to right and keeps balloons in view (6 of 7 draft-labelled grid pages; the author's Savage Sword pages checked by eye). Still open, and needing the author: check the draft panel labels and label some of their own pages (§7b–d), the manual Chrome checks for goal 1, a look at `/color` on a P3 screen, and a solid RAR or RAR5 sample.

| Goal | Status | Go / no-go |
|---|---|---|
| Setup | Done | — |
| 7a Labelling tool | Done | Go |
| 1 Folder access | Done (needs a manual check in real Chrome) | Go |
| 2 Archive reading | Done (solid RAR and RAR5 untested: no sample) | Go |
| 3 PDF pages | Done | Go |
| 6 Full-color display | Done (wide gamut needs a look on a real P3 screen) | Go |
| 4 Local database | Done | Go |
| 5 Fingerprinting | Done | Go |
| 7b–d Detector + scoring | Done (draft labels; author's pages checked by eye, not yet labelled) | Go, provisionally |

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

- **Fast path, our own code** (`packages/archive/src/pdf-plan.ts`, ~590 lines, no dependency): pdf.js can't return an image's original bytes (it decodes them), so a small lazy PDF reader runs in the archive worker. It reads the xref data (classic tables, xref streams, object streams, incremental updates, FlateDecode with PNG predictors), the page tree, each page's content stream and image dictionary, and never the images. A page qualifies when its content does nothing but draw one DCT (JPEG) image over the whole page: no text, paths, masks, Decode arrays, rotation, crop or CMYK, and a DeviceRGB, DeviceGray or ICC-based colour space (see goal 6 for the ICC case). Such a page is served as `file.slice(offset, length)`: the JPEG's original bytes straight from disk, nothing decoded or copied. Anything unexpected makes a page fall back, never an error.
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

## 6: Full-color display — Go

- **Pages are shown from their original bytes** with `<img src="blob:…">`: the Blob the archive worker returns (a zip.js entry, a page-cache file, or a slice of the PDF) goes straight into an object URL, with no canvas and no re-encoding. The only canvas on screen is pdf.js drawing a PDF page that isn't a single JPEG (design.md §8's exception).
- **Test files** (`scripts/build-color-fixtures.py`, run with `uv` so Pillow is fetched only for the build): each is a flat colour with a profile written by the script. Most use a deliberately odd ICC profile that swaps red and blue, so the stored pixels are blue and only a reader that applies the profile shows orange; there's no way to pass by accident. Formats: JPEG, PNG, WebP, AVIF, Display P3 JPEG, CMYK JPEG with and without a profile, P3 and sRGB greens, JPEG XL. They come as a CBZ, a CB7 and a PDF, so every reading path is covered. LittleCMS gives the intended colour for all of them; Apple's ColorSync agrees except for the CMYK test profile, which it ignores.
- **Checked by reading the composited pixels** (Playwright screenshots, decoded by a small PNG reader in `e2e/png.ts` rather than by the browser under test). On an sRGB screen **all 26 test pages show the colour their profile asks for**, in every format and through all three containers, including CMYK with a custom profile and AVIF. Each page sits beside a CSS swatch of the intended colour on `/color`, so anyone can check by eye.
- **Fixed: PDF pages lost their profile.** A PDF keeps an image's ICC profile in the PDF (`/ColorSpace [/ICCBased …]`), not in the JPEG, so the fast path showed such pages without it. The worker now adds the PDF's profile to the JPEG as standard APP2 `ICC_PROFILE` segments (`packages/archive/src/jpeg-icc.ts`): only the header is copied, the image data stays a slice of the file, and a profile already in the JPEG is replaced because in a PDF the PDF's colour space wins. CalRGB/CalGray pages now go to pdf.js. pdf.js 6 applies ICC profiles itself when it has to draw a page (checked: the swapped-profile page drawn by pdf.js is orange).
- **Wide gamut, partly checked.** With Chromium told the screen is Display P3, every page is converted exactly like the equivalent CSS colour, and plain sRGB pages get the P3 numbers they should (sRGB green becomes 117, 251, 76). But headless Chromium composites in the sRGB gamut, so even CSS `color(display-p3 0 1 0)` is clipped there: whether a P3 green really shows more vivid than sRGB green needs a look on a real wide-gamut screen. `/color` says which kind of screen it's on and what to expect (cases 09 and 10).
- **JPEG XL** pages are now listed like any other page (they were dropped before). Chromium 159 shows them; where a browser can't, the page shows a notice saying so (`canShowJpegXl()` decodes a 40-byte image once to find out), as does any page that fails to decode. Tested with a deliberately damaged page.
- **What real comics contain:** across the 8 test comics and the author's 31 (2,634 JPEGs, 64 PNGs), **no page carries a colour profile, none is CMYK**, and 582 are greyscale. Untagged pages are shown as sRGB, which is what they are in practice. Profiles matter for newer digital releases and for PDFs.

## 4: Local database — Go

- **Library:** `@sqlite.org/sqlite-wasm` 3.54.1-build1 (SQLite 3.54.1; the wrapper is Apache-2.0, SQLite itself public domain), in its own worker, with the **`opfs-sahpool`** VFS. `packages/store`: the §11 `Store` interface, `OpfsStore` (main-thread side; calls are queued so a transaction's statements never interleave with others), the worker, the migrations and the tab lock. Adds 0.86 MB of WASM to the build (9.1 MB in all).
- **Schema:** §5 as migration 1, tracked with `PRAGMA user_version`, run in a transaction, refused when the database is newer than the app. `STRICT` tables, foreign keys on, `CHECK`s on the enums, `UNIQUE (library_id, rel_path)`, indexes on fingerprint and page name. Tested in Node with the same SQLite build (round trip, constraints, cascade, rollback of a failed migration).
- **Round trip and persistence:** save a library, an issue and its progress in one transaction; reload; it's still there. Export downloads a real SQLite file; import restores it, and a file that isn't a database is refused with the data left intact.
- **Speed** (Chromium, Apple silicon, measured from the main thread): opening the database 28 ms; 10,000 issues inserted in one transaction 117 ms (`execMany`); a round trip to the worker 0.03 ms, so even one `exec` per row is 0.03 ms a row; a lookup by fingerprint 0.13 ms; a `GROUP BY series` over 10,000 rows 4 ms; exporting the 2.5 MB file 1 ms. Same in the static build.
- **One tab at a time** (`tab-lock.ts`), as §12 proposes: the tab holding the Web Lock `pulpframe-db` runs the database. Another tab shows "PulpFrame is open in another tab" with **Use here**, which steals the lock; the old tab closes its database, releases the files (`pauseVfs`) and says so on a BroadcastChannel; the new tab opens it, retrying briefly if the files aren't free yet. A waiting tab also takes over by itself when the owner closes. Tested both ways and on close.
- **Found: the default can delete the database.** If `opfs-sahpool` fails to start (for instance because another tab still holds the files), its default is to call `removeVfs()`, which "attempts to delete the pool": everyone's progress and panel edits. PulpFrame passes `preserveOnInitFailure: true` (new in SQLite 3.54) and only ever starts the database in the tab holding the lock. Worth a comment in the code forever.
- **Persistent storage:** `navigator.storage.persist()` shows no prompt in Chrome; Chrome decides from how the site is used (installed, bookmarked, engagement), so in a fresh test profile it says no. The page shows the status and asks on request.

**Recommendation for §14 decision 3: `opfs-sahpool`.** It works with no special headers, opens in under 30 ms and is fast enough that the worker round trip, not SQLite, is the cost. The `opfs` VFS would allow several tabs at once, but needs `Cross-Origin-Opener-Policy`/`Cross-Origin-Embedder-Policy` on every response (a hosting constraint, and COEP blocks any future cross-origin image or script without CORP headers) and an extra proxy worker. The lock makes one owner tab painless. `opfs` was not benchmarked here.

## 5: Fingerprinting — Go

- **Fingerprint** (`packages/core/src/fingerprint.ts`): `fp1-<size>-<128-bit hex>`, a SHA-256 (Web Crypto) of the size plus the first and last 64 KB; files of 128 KB or less are hashed whole. It depends only on the bytes, so it's the same after a rename or a move. Tested: a change in either end or in size changes it; a change in the middle doesn't (by design, it reads 128 KB, not the file).
- **Speed:** the author's 29 comics (1.27 GB, CBZ/CBR/PDF) fingerprinted in 35 ms in all, about 1 ms each, all 29 distinct. Read from picked files on a local disk; through a connected folder and a slower disk it will be more, but a 10,000-issue scan should add seconds, not minutes, and only for new or changed files (size + mtime unchanged means skip).
- **Tagging, simulated** (`addComicInfo`, `packages/archive/src/retag.ts`): copy every entry as-is, drop any old `ComicInfo.xml`, add the new one at the end and write a new central directory, which is what ComicTagger does. The first 64 KB stay byte-for-byte the same; the last 64 KB change, so the fingerprint changes. The page list doesn't. Checked on a synthetic CBZ and on each of the author's 4 CBZs: fingerprint changed, pages identical, re-linked.
- **The §5 fallback** (`matchRescan`): a rescan matches by fingerprint first (same path: unchanged; new path: **moved**), then by path plus a key of the page names and count (**relinked** if they match, **replaced** if not), else added; leftovers are removed. Two copies of one comic: one keeps the record, the other is new.
- **In the database** (migration 2): `issue.pages_key` and a `fingerprint_alias` table. `relinkFingerprint` moves progress and panel maps to the new fingerprint in one transaction (if both have data, the newer progress wins and an edited panel map beats a detected one), records the alias, and repoints older aliases so a lookup is never more than one hop. Tagged twice, and tagged then untagged, both tested.
- **Demo** (`/fingerprint`): a tiny library in OPFS with progress at page 3, then rename and move (same fingerprint, progress found), tag (new fingerprint, re-linked, progress found), replace with a different comic at the same path (not re-linked, no progress). Runs on the colour test CBZ or a CBZ you pick. Tested in the dev server and the static build.
- **Not covered:** a file that is moved *and* tagged between two scans matches neither rule and shows up as removed plus added, so its progress is orphaned. The page-names key could match it among the removed files when exactly one candidate has the same pages; left out of the spike as too eager (two copies of a comic share pages), worth deciding in Phase 1. Tagged CBRs and CB7s weren't simulated (ComicTagger writes CBZ; it can convert a CBR to CBZ, which also changes the path's extension and so looks like a move plus a change: same gap).

## 7b–d: Panel detector, scoring, debug and guided views — Go, provisionally

**The number: 6 of 7 standard-grid pages correct (86%), 9 of 12 labelled pages overall**, by the design.md §10 rule (every panel matched at IoU ≥ 0.85, no extra boxes, same reading order; non-story pages must fall back to whole page). Same result in Node (`pnpm score:panels`) and in Chromium through the worker. The one grid miss (p018) is a panel with no right border, whose edge is a judgement call. Synthetic grids: 92.5%. **The labels are drafts by Claude and the grid sample is 7 Pirates Comics pages**; see "What the number is worth" below.

**Rewritten after the author's first look.** The first version (`gutter-flood-8`, 7 of 7 on the same labels) grew panels as blobs from the artwork and boxed each blob. On the author's Savage Sword of Conan pages (black-and-white magazine art with a lot of white inside panels) the blobs leaked and fragmented: overlapping boxes, panels cut in pieces, splash pages chopped up, reading order sorted afterwards from messy boxes. The labelled Pirates pages hid this. Lesson: **the author's own pages must be in the test set**, even unlabelled (overlays checked by eye, `DETECT_ALL=1`).

**The detector** (`packages/panels/src/detect.ts`, version `gutter-cut-1`, pure TypeScript, about 300 ms a page in Node and in the worker):
1. Shrink to about 1000 px on the long side.
2. **Sample this page's paper colour** from its margins instead of assuming white. Measured: Pirates rgb(235, 201, 100), Jumbo rgb(252, 251, 248), Savage Sword around rgb(245, 216, 189).
3. Paper mask (close to the paper colour, or lighter and unsaturated), with a 3×3 majority filter for specks. Flood the paper from the page edge: everything the flood reaches is gutter or margin.
4. **Gutter cuts.** Split the page along a gutter, rows first, then panels within a row, then again inside each piece. The pieces are the panels, already in reading order (top row first, left to right within it, and the same inside nested blocks), and they cannot overlap. A band counts as a gutter when it is:
   - **level**: every slant up to 2% (scanner skew) is tried in 1 px steps; steeper ones only win where no level gutter exists;
   - **mostly paper** (≥ 85%), so balloons and art crossing it are allowed;
   - **open to the margin** (≥ 60% of its paper reached by the flood), so white sky fenced in by a panel's border is never a gutter;
   - **not crossed by a panel border anywhere**: a straight thin ink line running on beyond it (6% of the page on one side, 3% on the other) with paper on the same side all along. That last condition tells a border (gutter outside it) from a black mass of hair or shadow breaking into the gutter;
   - leaving **artwork, not a sliver**, on each side: at least 8% of the page thick, and a side under 15% thick needs ≥ 35% ink. So a strip of captions or balloons stays with its panel instead of becoming one.
5. **Fallback for layouts no straight gutter crosses** (slanted, interlocking Golden Age pages such as Jumbo's): grow panels from cores fenced off by the gutters, as the first version did. Used only when the gutters form a network (2–20% of the content area). Savage Sword splashes are line art on open white background (42–67%) and stay whole-page.
6. **Each panel's view** (`views`, parallel to `panels`): the border box grown to take in everything that belongs to it, so **balloons and captions are never cut off** in the guided view:
   - balloons and caption boxes (paper enclosed by an outline): every panel holding part of one gets all of it, even where panel boxes overlap;
   - ink connected to the panel that crosses its border;
   - free caption text in a gutter: the nearest panel, the one below on a tie.

   `panels` stays the border box for labels and scoring.
7. Two-page spreads split at the fold first.
8. **Whole page** when there are fewer than 2 panels, more than 14, low coverage, or one box covering the page. The old "boxes are mostly paper, so text" check is gone: it sent a plain 10-panel Savage Sword page (fine line art) to whole page.

**On the author's pages** (31 Savage Sword of Conan pages, unlabelled, checked by eye): splashes and covers are shown whole, story pages are split into rows and read left to right, and no boxes overlap. Known misses:
- **066-p014:** two rows share one continuous frame line, with white space between them. That looks exactly like sky inside a single panel, so it isn't split.
- **069-p050:** a subscription ad is split instead of shown whole. Ads: Jumbo p051 too.
- Pirates p003 (title splash with small panels) also gets panels; it's labelled whole page.
- **Jumbo (Fiction House) curved, interlocking pages:** no straight gutter crosses them, and three rule-based approaches (gutter cuts, growing panels from cores, curved seam cuts) all gave wrong boxes. Since `gutter-cut-3` such a page is **read by its speech balloons**: balloons (enclosed paper holding at least 4 letter-sized ink marks, so white areas in the art don't count) are joined into units where their boxes overlap (one speaker's linked balloons), put in reading order, and grouped while a group fits about 60%×30% of the page **and its box touches no other balloon**. Each stop is widened to at least half the width and 30% of the height for the art around it, pulling back (repeatedly) rather than cut another stop's balloon; anything still touching one takes all of it. (`gutter-cut-3` grouped by size alone, and its stops snowballed to 97%×71% of p030; `gutter-cut-4` keeps every Jumbo stop under about 73%×43%.) With fewer than 2 or more than 14 stops the page is shown whole. The guessed panels stay in the debug view. On the 6 Jumbo pages this applies to, stops are mostly a quarter to half of the page, and none cuts a balloon.

**No view cuts a balloon, on any page:** as a last step every panel's view that touches a balloon takes all of it, even if that makes the view bigger than the panel.

**Fixing panels by hand** (`/panels` → "Fix panels"): draw, move, resize, delete and reorder boxes (mouse or keyboard), or mark the page "show whole". Saved to `panel_map` as `source = 'edited'` under the comic's fingerprint (a loose image's own), found by page name first (§5), and never replaced by a detected map (`packages/store/src/panel-maps.ts`, tested). The reader shows an edited box exactly as drawn, so boxes should include balloons. The guided view links here from the "couldn't be found reliably" notice.

**Scoring** (`packages/panels/src/score.ts`, `scoring.test.ts`; `pnpm score:panels`): scores `packages/panels/fixtures/labels` against `fixtures/pages`, and `local-comics/labels` against `local-comics/pages` when present. Prints % correct, the standard-grid %, the worst pages and timings; writes `test-results/panel-score.json`. `DETECT_ALL=1` also detects unlabelled pages, and `scripts/draw-panels.py` draws the results for checking by eye. Labels gained an optional `layout: 'grid' | 'irregular'` (set in `/label`), since the target is about grid pages.

**Synthetic stress set** (`synthetic.ts`): 50 generated pages with exact boxes (40 grids on five paper colours with ±1° skew, specks, pale shapes and balloons across gutters; 5 splashes; 5 text pages). 94% correct, grid pages 92.5%. It runs in `pnpm test` with a regression floor of 85%.

**What the number is worth:**
- The 12 labelled pages are **drafts by Claude**: boxes read by eye off a fine grid of each page, then each edge snapped to the strongest border line nearby (`scripts/snap-draft-labels.py`, inputs in `scripts/panel-label-drafts.json`). The detector's output was never used to place a box. Each label says so in its `note`. The first readings, off a coarse grid, were up to 5% wrong and were all redone on a 2% grid. One snapped edge jumped to the wrong border (a balloon breaking a panel's top border) and is now pinned.
- The grid set is 7 pages from one book (Pirates Comics #1, Hillman 1950, clean rectangular grids on yellowed paper). It says nothing yet about the author's 1970s–80s Conan and Sgt. Rock scans, which is what matters.
- **Not labelled:** p038 (open, borderless middle row; too uncertain to draft) and every Jumbo story page (slanted, curved, overlapping panels: "irregular", outside the ≥80% target). On those, the overlays show most panels found but some merged or split.
- Judgement call: the Pirates title page (p003, a title splash with three small panels) is labelled whole page; the detector finds 2 or 3 panels there. That's the one wrong page.

**Debug and guided views** (`/panels`):
- Detection runs in a worker (`@pulpframe/panels/client`): it decodes the page, draws it at full size (up to 3000 px) on an sRGB OffscreenCanvas and runs the same code as Node. Letting the browser downscale first changed the results (5 of 7 instead of 7 of 7), so the detector does its own shrinking everywhere. The next page is detected ahead of the reader.
- Debug view: detected boxes numbered in reading order, the label's boxes, rejected candidates on whole-page pages, the reason, confidence, paper colour, timings, the per-page verdict, and "Score all labelled pages".
- Guided view: the page is one `<img>` of the original bytes. Moving between panels animates a CSS `transform` (translate and scale) on it, zoomed to the panel's **view** (with its balloons and captions), with a black or white matte around it. With `prefers-reduced-motion` the change is instant. At the last panel, Next shows the whole next page, then its first panel (§7.2). `?page=26&panel=4` opens a test page at a panel.
  - **Mouse:** drag to move the page anywhere, the wheel zooms in and out around the pointer, and double-clicking a panel zooms to it. Anything the detector gets wrong can always be reached by hand. The next panel snaps back.
  - **Keyboard:** Right arrow or Space and Left arrow move between panels; + and − zoom; 0 returns to the panel. Buttons do the same. Position changes are announced.
  - Works on the test pages, on picked images and on any comic (CBZ, CBR, CB7, image-only PDF pages).
- Tests: the browser score (≥ 80% of grid pages); the guided transform and keyboard; reduced motion; wheel zoom, drag and double-click; views containing their panels. axe AA: 0 violations on `/panels` and `/label`.
- The static build includes the 20 MB of test pages when `fixtures/pages/` exists on the build machine. Leave that folder out of a production build.

## Extra: ZIPs of comics ("collections")

Asked for during the spike: point the reader at a ZIP that holds comics, browse its folders and open the one you want.

- **What counts as a collection:** a ZIP containing comic files (CBZ, CBR, CB7, ZIP, RAR, 7z, PDF), at any depth. Folders of page images inside it count as comics, like folders on disk. A ZIP of only images stays an ordinary comic. Decided from the contents, not the name, so a `.cbz` full of CBZs works too. macOS debris (`__MACOSX`, `._*`, dot-files) is ignored (`packages/archive/src/collection.ts`).
- **Opening one costs only the ZIP's central directory**, so a big collection lists as fast as a CBZ. Nothing is unpacked until a comic is picked.
- **Getting a comic out:** comics are usually *stored* uncompressed in such ZIPs (they don't compress), and then the comic is a `File.slice` of the collection: no copy, random access intact, a 50 MB CBZ opens in a few ms. A *compressed* comic is unpacked once to OPFS (`nested-store.ts`), streamed so it costs no memory, and reused next time. Declared sizes are enforced while unpacking (zip.js doesn't check), with a 4 GB limit per comic.
- **Any depth:** a ZIP of comics inside the collection opens as another collection; the breadcrumb shows the path (`Collection test.zip › Inner collection.zip / folder`) and steps back out.
- **UI** (`/archive`): folders and comics as a keyboard-operable list, breadcrumbs, a search box that matches words anywhere in the path ("weird 26"), and "Back to …" from the comic. Tested end to end with a 70 MB test collection (`scripts/build-collection-fixture.py`): stored CBZ, compressed CBR, PDF, a folder of pages, a ZIP inside the ZIP holding a solid 7z, plus debris; and in Node, byte-for-byte against the original files.
- **Not done:** RAR or 7z collections (they'd need extracting to list cheaply, unlike ZIP); the library scan (goal 1) still lists a collection ZIP as one item.

## Recommended design.md changes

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
11. **§8 PDF:** the JPEG fast path must carry the PDF's ICC profile over into the JPEG (done in the spike), and CalRGB/CalGray pages should be drawn by pdf.js. Say so in §8, since "show the embedded JPEG" is otherwise silently wrong for colour-managed PDFs.
12. **§8 formats:** JPEG XL shows in current Chromium; keep the "clear notice where it doesn't" rule and apply it to any page that fails to decode, not just JPEG XL. A damaged page shouldn't leave a blank screen.
13. **§8 wide gamut:** add a manual release check on a Display P3 screen (the `/color` page); automated tests can confirm the conversion but not the gamut. For panel detection (goal 7), read pixels through an sRGB canvas so the detector sees the same colours on every screen.
14. **§5 / §6 collections:** treat a ZIP of comics as a container, like a folder: the library scan should read each ZIP's central directory (cheap) and list the comics inside as library entries with a path like `Series.zip/Hillman/Pirates 002.cbr`, opened by slicing (stored) or unpacking once (compressed). Unpacked copies belong under the same cache cap and eviction as the page cache (§14 decision 4).
15. **§5 schema:** key `progress` by **fingerprint**, not `issue_id` (as the spike does): §5's text says progress follows the file through renames and moves, which a per-path issue row can't. Add a fingerprint alias table with goal 5's re-linking. Make tables `STRICT`, add `UNIQUE (library_id, rel_path)` on `issue`, and key `panel_map` by `(fingerprint, page_index)` with an index on `page_name`.
16. **§3 / §14 decision 3:** settle on `opfs-sahpool`; drop the COOP/COEP requirement from the Nginx/hosting notes (any static host works, including push-to-deploy ones). Always pass `preserveOnInitFailure: true`; start the database only in the lock-holding tab.
17. **§11 Store:** add an optional `execMany(sql, rows)` for scans, and `importBackup(blob)` next to `exportBackup()` (§12 promises export *and* import).
18. **§12 persistent storage:** ask with `navigator.storage.persist()` at a meaningful moment (after the first library is added), show the answer in settings, and lean on export/import, since Chrome may say no without asking the user.
19. **App-wide:** Nuxt UI's default colour shades fail WCAG AA contrast on solid and soft buttons; the spike sets primary/success/warning/error to shade 800 in light mode and 300 in dark (`main.css`), and every page now passes axe AA.
20. **§5 fingerprint:** keep it as written (size + first/last 64 KB, SHA-256), and say what the string looks like (`fp1-<size>-<hash>`) so a future version can change the scheme. Fingerprint only new or changed files (size + mtime) on rescan.
21. **§5 schema:** add `issue.pages_key` (page count + names) and a `fingerprint_alias (old_fingerprint, fingerprint, reason, linked_at)` table; resolve a fingerprint through the alias whenever progress or panel maps are looked up, so an untagged copy elsewhere (another machine, sync) still finds its data.
22. **§5 fallback:** specify the order (fingerprint, then path + pages, else new) and the conflict rules (newer progress wins, edited beats detected). Decide whether a file moved and tagged in one go, or converted CBR→CBZ by a tagger, should be matched by pages alone when there's exactly one candidate; the spike doesn't.
23. **§7.2 detector:** use gutter cuts as the main method, since the reading order falls out of the cuts. Keep the blob growing only as a fallback for layouts no straight gutter crosses. Rectangles are fine as zoom targets for slanted and curved panels: label and detect bounding boxes.
24. **§10 measurement:** add `layout: grid | irregular` to the label format and report the grid score separately; it's the number the ≥80% target means. The author should check the draft labels at `/label` (a few minutes; the notes say which are drafts) and label 20–30 of their own Conan and Sgt. Rock pages before Phase 2 leans on this number.
25. **§7.2 what the reader sees:** a panel's zoom target is its **view**: the border box plus every balloon and caption that touches or floats beside it. A cut-off balloon makes the guided view useless (the author's words). Detection results carry both boxes; labels and scoring use the border box. The reader can always drag, wheel-zoom and double-click, so a wrong box never hides anything.
26. **§7.2 pipeline:** detection decodes the page itself in the worker, at full size, so the result doesn't depend on the browser's resampling. About 160 ms a page is fine for "detect once, ahead of the reader, cache by fingerprint".
27. **§10 test set:** include the author's own pages from the start. A detector tuned on one publisher's pages can look perfect there (7 of 7) and fail on the books the author actually reads.
28. **§7.2 pages with no clear gutters:** read them by their speech balloons (units of linked balloons, grouped while the group's box touches no other balloon, each stop widened for context but never cutting a balloon). Only when that fails, show the whole page. A wrong zoom is worse than none.
29. **§7.3 correction:** the panel editor is the safety net, and its boxes are shown as drawn (they include balloons). Edited maps are training data for a later model.
30. **A trained panel detector (later, not Phase 1):** checked 2026-12-05. Most ready-made comic panel detectors on Hugging Face are Ultralytics YOLO fine-tunes, which are AGPL-3.0 and not MIT-compatible. Others are trained on Manga109, whose terms are research-only, or state no licence. Magi (manga) is a 2 GB PyTorch model. None can ship as is. A clean path: an Apache-2.0 architecture (YOLOX-nano or RT-DETR, a few MB in ONNX Runtime Web, MIT), trained on our own labels plus edited maps plus synthetic pages. DCM772 (772 Golden Age pages, panel boxes) has public-domain images but no stated licence for its annotations, so ask its authors before training on it. Worth doing only if balloon reading plus hand fixes leave too many pages wrong in daily use.
