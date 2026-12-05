# Phase 1 plan: Web MVP

From `design.md` §10: multiple libraries, scanning, covers, series/folder browsing, full-page reader (single/spread, left to right), progress, settings, demo library. Chrome/Edge desktop.

**Done when:** the author reads their ~250-issue collection comfortably for a week, and a full scan takes under a minute.

The Phase 0 spike pages stay where they are (`/spike` lists them) as test benches. The app takes over `/`.

## What Phase 0 already gives us

| Need | Already built |
|---|---|
| Libraries, folder access, reconnect | `packages/sources`: `LibrarySource`, `FsaSource`, handle store |
| Reading CBZ/CBR/CB7/PDF/image folders | `packages/archive`: `ComicReader` (worker), page cache, solid-archive extraction |
| Database | `packages/store`: `OpfsStore`, migrations (the §5 schema), `TabLock` |
| Fingerprints and re-linking | `packages/core` `fingerprint`; `packages/store` `relinkFingerprint`, `resolveFingerprint` |
| Panels | `packages/panels` (Phase 2 wires them into the reader) |

## Steps

Each step is tested, committed and pushed to `main`.

1. **Metadata** (`packages/core`):
   - Parse `ComicInfo.xml`.
   - Guess series, number, year and title from the file and folder names, e.g. `Conan the Barbarian 012 (1971).cbz`, `Sgt. Rock #302`, `Savage Sword of Conan v1 069`.
   - Unit tests on a table of real-world names.
2. **Scanner** (`packages/core/scan.ts`):
   - Walk a library and compare against the `issue` rows by path, size and mtime. Only new or changed files are opened.
   - For those: fingerprint, page count, page names (`pages_key`), metadata, cover thumbnail. The §5 re-link applies when a known path has a new fingerprint.
   - Removed files are dropped.
   - Progress is reported through a callback.
   - Sources, the archive reader and the thumbnailer are passed in, so it is tested in Node with fakes, including a 250-issue timing run.
3. **App shell and libraries:**
   - Sidebar: libraries, All comics, Continue reading.
   - Add, rename and remove a library, and rescan it.
   - Scan progress in an announced status line.
   - One "Reconnect libraries" banner.
   - The tab-lock screen when another tab owns the database.
4. **Browsing:**
   - Virtualized cover grid.
   - Group by series or by folder.
   - Lists: Continue reading, Recently added, Unread.
   - Search by title or series.
   - Keyboard-operable grid.
5. **Reader** (`/read/:issue`):
   - Original bytes in `<img>`.
   - Fit width, fit height, fit page or 100%.
   - Single page or spread, with wide pages shown alone.
   - Keyboard, click zones and the mouse wheel to turn pages.
   - Preload the next 3 pages.
   - Page scrubber with thumbnails.
   - Saves progress (page, finished) by fingerprint.
6. **Settings and safety:**
   - Reader defaults.
   - Solid-archive cache cap plus a "clear cache" button.
   - Request persistent storage.
   - Export and import of the whole database as a backup (§12).
7. **Demo library:**
   - An `HttpSource` reading a small public-domain library over HTTP.
   - Served from the dev server now, from the droplet later.
   - "Try the demo" on the empty home screen.

**Accessibility throughout:**
- Labelled controls and visible focus.
- Announcements for scan progress and page changes.
- Reduced motion respected.
- Each new screen checked with axecap and contrastcap.

## Out of scope for Phase 1

- The guided (panel) reader in the app: Phase 2. It stays on `/panels`.
- Firefox/Safari fallback (Phase 3), desktop app (Phase 4), sync and right-to-left (Phase 5).
