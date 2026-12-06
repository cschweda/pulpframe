# Phase 2 plan: Frame view

> **On hold (6 December 2026):** frame view, fixing panels and panel-map files are out of the app for now. In real comics, panel shapes and moving across a page panel by panel were too hit-and-miss. Reading is page by page with zoom (the wheel, a pinch, + and −, with the zoom shown at the bottom). The detector (`packages/panels`) and the saved maps stay, for a later return. The UI was removed in the commit after `0acb6b2`.

From `design.md` §10: background detection (tuned for older scanned newsprint), cached panel maps, guided reader, panel editor, export/import of panel maps as JSON. Exit criterion: guided reading is preferred over page view on a laptop screen for most issues.

## What Phase 0 and Phase 1 already give us

- The detector (`packages/panels`, `gutter-cut-4`) in a worker, scored against the labelled newsprint pages, with balloon reading for pages without gutters and a whole-page fallback.
- Panel maps in SQLite by fingerprint (`packages/store/src/panel-maps.ts`): an edited map is never replaced by a detected one.
- On the `/panels` test page: the guided view (one `<img>`, a CSS transform between panels, a matte, drag and zoom, double-click a panel), and the Fix panels editor.
- The Phase 1 reader (`/read/:id`) with progress, settings, and a `progress.mode` / `panel_index` column waiting for this phase.

## Steps

1. **Panel maps as a service** (`usePanelMaps`):
   - A page's map: the saved one if it is edited, or detected by the current detector version; otherwise detect it in the worker and save it as `auto`.
   - Saved maps keep the detector's `uncertain` and `byBalloons` flags (optional fields in the JSON, so older rows still read).
   - Background detection: the next pages ahead of the reader first, then the rest of the comic when idle; one page at a time, so reading never waits behind it.
2. **Frame view in the reader:**
   - A Page / Panels switch (key `v`), remembered as a setting; progress keeps the mode and panel.
   - The guided stage from the spike as a component: original image, CSS transform, matte (black, white or blurred), drag, zoom, double-click a panel, reduced motion.
   - Next at the last panel: the whole next page first, then its panels (a setting, on by default); back from the first panel goes to the previous page's last panel.
   - Spreads: frame view reads one page at a time.
   - Pages without panels, PDF pages drawn by pdf.js: shown whole.
   - Announcements: "Panel 2 of 5, page 3".
3. **Fix panels in the reader:** the spike's editor as a component, opened for the current page (key `e`); saving updates the view at once.
4. **Panel maps as JSON:**
   - Export one comic's maps (from the reader) or all of them (from Settings), keyed by fingerprint and page name, with the detector version and whether each was edited.
   - Import: edited maps from the file replace detected ones; an edited map already here is only replaced if the user says so.
5. **Settings:** start in frame view, matte, whole-page-first (animation speed dropped: reduced motion covers the case that matters); the Phase 0 spike page keeps its debug view for tuning.

**Accessibility throughout:** keyboard for everything (the editor already is), announcements for panel changes, reduced motion, each new screen checked with axecap and contrastcap.

## Out of scope for Phase 2

- Detector retraining or a learned model (`docs/phase0-results.md` recommendations 28–30).
- Right-to-left reading order (Phase 5).
- Sharing panel maps with other people (Phase 6).
