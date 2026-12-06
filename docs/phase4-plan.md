# Phase 4 plan: The desktop app

From `design.md` §10: a Tauri 2 wrapper around the same SPA, with a native file-system adapter. Optional "read on my tablet" mode: the desktop app serves your library over your home network, with nothing going to the cloud. Exit criteria: feature parity with the web app; installers for macOS, Windows and Linux.

## Approach

The desktop app is the same Nuxt SPA (`pnpm generate`) in a Tauri 2 window. Only the two adapters of design.md §11 differ:

- **`NativeSource`** (a `LibrarySource`):
  - Folders are picked with the system dialog and remembered by path, so there is no permission prompt and nothing to pick again.
  - Rust lists the files. The web code groups them into comics, using the same rules as `SessionSource`.
  - The comic files reach the web code through a custom `pulpfile:` protocol that serves byte ranges. It only serves files inside folders that were added as libraries.
  - On the web side, a comic is a `RangeFile`: a `File`-like object whose `slice()` is lazy and whose `arrayBuffer()` fetches just that range. Scanning still reads only 128 KB plus the ZIP directory and the cover. Reading a page still reads only that page. Nothing loads a whole archive except the formats that need it on the web too (RAR, 7z).
- **`TauriStore`** (a `Store`):
  - Native SQLite (rusqlite) in the app's data folder.
  - The migrations are the same TypeScript list, sent to Rust and applied with the same rules (`PRAGMA user_version`, foreign-key checks).
  - Calls are queued, and transactions hold the queue, as in `OpfsStore` (shared code).
  - Backup and restore produce the same SQLite file as the web app, so a backup moves between the two.

A single-instance plugin replaces the web app's one-tab lock.

## Steps

Each step is tested, committed and pushed to `main`.

1. **The shell:**
   - `apps/desktop` (Tauri 2) loads the generated SPA.
   - The `pulpfile:` protocol with Range support.
   - A spike proves a worker can fetch byte ranges from it on macOS.
   - The app knows when it runs on the desktop: no service worker, and no "install" or "pick again" text.
2. **`TauriStore`:** native SQLite with the shared migrations, transactions, backup and restore, and a single instance.
3. **`NativeSource` and `RangeFile`:**
   - The system folder picker, and libraries remembered between runs.
   - Walking a library in Rust, sending results as it goes.
   - Lazy range reads in the archive worker and for PDF pages.
   - A library whose folder is missing (an unplugged drive) says so, and works again when the folder is back.
4. **Parity:**
   - Saving files (backups, panel maps) through the system save dialog.
   - Links open in the browser.
   - The demo comes from the website.
   - A desktop section in Help.
   - A self-test that runs the real app on a folder of fixture comics (add, scan, read a page of each format, frame view, backup), on this Mac and in CI.
5. **Installers:**
   - A GitHub Actions workflow builds a `.dmg` for macOS (Apple silicon and Intel), `.msi` and `.exe` for Windows, and `.deb`, `.rpm` and `.AppImage` for Linux.
   - It runs the self-test on each system first.
   - A `v*` tag puts the installers on a draft GitHub Release.
   - The installers aren't code-signed yet (that needs paid Apple and Windows certificates), and the README says how to open them.
6. **Tablet mode (optional):**
   - Off by default.
   - When turned on, the desktop app serves the reader and your libraries on the home network, read-only, behind a one-time pairing code.
   - Nothing goes to the cloud.

## Results

**Steps 1–4 (shell, `TauriStore`, `NativeSource`, parity), on this Mac:**
- The spike: a worker in the macOS webview reads byte ranges from `pulpfile:` (206 responses, the right bytes). That decided the design.
- `RangeFile` (packages/core) stands in for `File`. Only the archive worker's few spots that hand bytes to the browser (covers, PDF JPEG pages, image-folder pages) turn it into a real Blob. Scanning and reading stay lazy.
- `TauriStore` runs the same `MIGRATIONS`. Its queue and transactions are shared with `OpfsStore` (`QueuedStore`). Backups are plain SQLite files both ways. Restoring checks the file first, and a damaged or foreign file leaves the database as it was.
- Rust side: 9 tests (ranges, staying inside the library folder, links that leave it, the walk, migrations, backup checks).
- The self-test (`node scripts/desktop-self-test.mjs`) runs the built app on CBZ, CB7, PDF and an image folder. It adds the library, scans it, reads page 1 of each comic, shows a page in the reader, draws a pdf.js page, backs up, restores, refuses a non-backup, and rescans. It passes on macOS 27 with the CSP on. A 4-comic scan takes about 50 ms there.
- The app has a strict Content Security Policy. Links to the web open in the browser, and the window can't be navigated anywhere else.

**A Safari bug found on the way:**
- In WebKit, pdf.js's renderer worker draws one PDF page, then hangs the page on the next ones.
- So the web app in Safari, and the desktop app on macOS and Linux, now draw PDF pages on the main thread. Chrome, Edge and the Windows app keep the worker.
- The PDF tests now also run in WebKit (`webkit-pdf` project).

**Step 5, installers:**
- GitHub Actions builds the app on macOS (universal `.dmg`), Windows (`.msi` and `.exe`) and Linux (`.deb`, `.rpm`, `.AppImage`).
- It then runs the self-test on each. All 14 steps pass on all three, including the Windows webview (WebView2, where the files are served from `http://pulpfile.localhost`) and Linux's WebKitGTK under a virtual display.
- A `v*` tag puts the Windows and Linux installers on a draft release. The actions are pinned to commit SHAs.
- **No Mac download yet (as in Drafter).** An unsigned app downloaded from the internet won't open on current macOS without a trip to System Settings, and signing and notarizing needs a paid Apple developer account. So the release has no Mac file, and Mac readers build the app themselves with `pnpm desktop:mac` (README). An app built on the same Mac isn't quarantined, so it opens with no warning. CI still builds and self-tests the Mac app.
- **The first release:** v0.1.0.

**The sample comic:**
- `samples/` (committed, 4 MB) holds a public-domain sample: the cover and first story of *Pirates Comics* 1 (Hillman, 1950), built by `scripts/build-sample.sh`.
- Every build serves it at `/sample/`. It's the demo in the desktop app, from the app's own files, so the app makes no network requests at all. The website no longer needs to serve the app or allow it with CORS, and the CSP no longer names it.
- It's also the demo wherever the four-comic demo library isn't built, as in a fresh clone.
- The self-test adds it (15 steps now), and a browser test covers it where the demo library isn't built.

**Step 6, tablet mode: deferred.** A tablet's browser treats `http://<computer's address>` as an insecure page, and the web app needs a secure one for its database and the fingerprints' SHA-256. The ways round that both cost more than the feature is worth now:
- A self-signed certificate shows an alarming warning on each tablet.
- A separate tablet page is a second reader to build and keep secure, and it would put a server on the home network.

It was always optional (design.md §10). It can come back once the site and the desktop app have users who ask for it. Until then, a tablet can use the web app directly.

## Out of scope for Phase 4

- Code signing and notarization (needs paid certificates): Mac readers build the app themselves until then.
- Tablet mode (deferred, above).
- Auto-update.
- Sync between computers, right-to-left reading (Phase 5).
