# Phase 3 plan: Polish and reach

From `design.md` §10: session-only mode for Firefox and Safari, offline support (PWA), performance for libraries of 10k+ issues, a full accessibility audit, a docs site. Exit criteria: the WCAG 2.2 AA audit passes, and a 10k-issue library scans and browses without lag.

## Steps

Each step is tested, committed and pushed to `main`.

1. **Firefox and Safari** (`SessionSource`, design.md §6 and §11):
   - The app starts in any browser with OPFS and Web Locks. Only the folder picker differs.
   - Without `showDirectoryPicker`, a library is picked with `<input type="file" webkitdirectory>`. The browser can't keep the folder connected, so after a reload the library asks to be picked again ("Pick the folder again"), one click per library.
   - The library, its comics, progress and panel maps stay in the database between visits, matched by fingerprint, so picking the folder again needs no full rescan.
   - The e2e suite runs the app tests in Firefox and WebKit too.
2. **Offline (PWA):**
   - A service worker caches the built app, so PulpFrame opens with no network. Local libraries never needed the network.
   - A web app manifest, so Chrome and Edge offer to install it.
   - The demo library isn't cached (it's 95 MB), and says so when offline.
   - Tested against the production build with the network switched off.
3. **10k-issue libraries:**
   - Measure a 10,000-comic scan and browsing (grid scroll, search, grouping, the home lists) and fix what's slow.
   - Targets: browsing reacts in under 100 ms, a rescan of an unchanged library takes under 5 s, and the first scan grows linearly with the number of comics.
4. **WCAG 2.2 AA audit:**
   - Every page with axecap (AA) and contrastcap, in light and dark.
   - A keyboard-only and a screen-reader pass of every task: add a library, browse, read, frame view, fix panels, settings, backup.
   - The criteria new in 2.2: focus not obscured (2.4.11), dragging movements (2.5.7), target size (2.5.8), consistent help (3.2.6), redundant entry (3.3.7), accessible authentication (3.3.8, not applicable: no sign-in).
   - The result goes in `docs/accessibility.md`, criterion by criterion.
5. **Help:**
   - Help pages in the app (`/help`), so they work offline and match the version you run: getting started, libraries and folders, reading, frame view and fixing panels, keyboard shortcuts, backups, browsers, privacy.
   - Linked from the same place on every page (WCAG 3.2.6).

## Results

**Step 1, Firefox and Safari:** `SessionSource` (`<input webkitdirectory>`). The app tests (library, reader, frame view, settings, demo, help, and the pick-again flow) run in Chromium, Firefox and WebKit. Two Playwright quirks, not app bugs: WebKit needs a persistent context for OPFS, and on macOS those contexts share one OPFS, so WebKit tests take turns; Playwright's Firefox reports a cancel for a folder given to its file chooser, so the tests set the input directly.

**Step 2, offline:** `@vite-pwa/nuxt`; the service worker precaches the app (about 5.4 MB, SQLite and libarchive WebAssembly and pdf.js's worker included). `pnpm test:pwa` builds the app, serves it statically, switches the network off, then adds a library, scans it and reads.

**Step 3, 10k-issue libraries** (`SCALE_COMICS=10000 pnpm test:e2e e2e/app-scale.spec.ts`, Chromium, an M-series Mac, small generated CBZ files; real comics take longer per file to read):

| | Before | After |
|---|---|---|
| First scan, 10,000 comics | 72.3 s (7.2 ms each) | 47.1 s (4.7 ms each) |
| First scan, 2,000 comics | 11.9 s (6.0 ms each) | 9.4 s (4.7 ms each): linear now |
| Rescan, nothing changed | 1.3 s | 1.3 s |
| Typing in search (worst keystroke, to the next frame) | — | 17 ms |
| Scrolling the whole grid (331 screens) | — | 17 ms a frame, no long tasks |
| All comics opens | — | 0.38 s |
| Home opens | — | 0.20 s |

What changed: during a scan the grid reloaded every 10 comics, which at 10k meant a thousand reloads of a growing list; it now reloads every 2 seconds. Grouping no longer copies each group's list for every comic added to it, search text is built once per list instead of on every keystroke, the lists aren't made deeply reactive, and scrolling measures once per frame.

**Step 4, WCAG 2.2 AA:** 0 axe violations on 28 screens (14 in light and dark) in light and dark, at desktop and phone width; six problems fixed (grid structure, a faint label, small targets, drag-only editing and zoom, single-key shortcuts, a floating notice). Details and what's left for a person: `docs/accessibility.md`.

**Step 5, help:** `/help` in the app rather than a separate docs site: it works offline and always matches the running version. Linked from the sidebar and the reader header on every page.

**Exit criteria:** the automated WCAG 2.2 AA audit passes and every criterion is reviewed; a screen-reader pass by a person (VoiceOver, NVDA) is still to do. A 10,000-comic library scans in linear time and browses without lag.

## Out of scope for Phase 3

- The desktop app (Phase 4).
- Sync between computers, right-to-left reading (Phase 5).
- Hosting on the droplet: the build is ready for it, deploying it is a separate decision.
