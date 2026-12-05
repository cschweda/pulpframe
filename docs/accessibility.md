# Accessibility: WCAG 2.2 AA audit

PulpFrame aims to conform to WCAG 2.2 at level AA. This is the Phase 3 audit (December 5, 2026), criterion by criterion.

The comics themselves are the reader's own files: scanned pages are images with no text we can extract, so a page is announced as "Page 3 of 22" (and in frame view, "Panel 2 of 5, page 3"). Describing what a page shows is outside what the app can do.

## How it was checked

- **Automated, every screen with real data.** `e2e/a11y-snapshots.spec.ts` walks the app with a library and the demo library added, and saves 14 screens in light and in dark (28 pages, with the app's CSS inlined): empty home, home, a library with a scan failure, the rename and remove dialogs, the demo library, All comics, a search with no match, the reader in page view and in frame view, the panel editor, Settings, Help, and the Firefox/Safari "pick the folder again" notice.
  - **axecap** (axe-core 4.14, WCAG 2.2 A and AA rules), at a desktop and a phone-sized viewport: **0 violations on all 28** after the fixes below.
  - **contrastcap** (pixel-level contrast, AA): 0 failures after the fixes, apart from two flags that turned out to come from the snapshot method, not the app. One was the "Pages" button: the header behind it is solid dark (#0f172a-ish), and the pixel sample came from the page image below it. The other was the name field in the dark rename dialog: the snapshot caught the dialog mid-fade. In the live app its text is white on `oklch(0.208 0.042 265.755)`, about 16:1.
- **Keyboard.** The end-to-end tests drive every task from the keyboard in Chromium, Firefox and WebKit: adding a library, the cover grid (arrow keys), the reader (keys, the page slider), frame view, the panel editor (pick, move, resize, delete, reorder, save, Escape), Settings and the dialogs.
- **By hand**, against each criterion below.

To repeat the automated part:

```bash
A11Y_SNAPSHOTS=/tmp/a11y pnpm test:e2e e2e/a11y-snapshots.spec.ts --project=chromium
cd /tmp/a11y && python3 -m http.server 3500 &
for f in *.html; do axecap --quiet audit "http://127.0.0.1:3500/$f"; done
for f in *.html; do contrastcap --quiet summary "http://127.0.0.1:3500/$f"; done
```

## Fixed in this audit

| Criterion | Problem | Fix |
|---|---|---|
| 1.3.1 Info and relationships | The cover grid (`role="grid"`) held section headings (`<h2>`) directly; a grid may only contain rows. | Each heading is a row with a row header; rows carry `aria-rowindex`, and `aria-rowcount` counts all rows, since only the rows near the screen are in the page. |
| 1.4.3 Contrast (minimum) | The format label on a cover with no thumbnail ("PDF") was too faint in light mode. | Darker text (`text-toned`). |
| 2.5.8 Target size (minimum) | The × on each box in the panel editor was smaller than 24 × 24 px. | 24 × 24 px. |
| 2.5.7 Dragging movements | In the panel editor, moving and resizing a box needed a drag (or the keyboard). In frame view, zoom needed a wheel, a pinch or the keyboard. | The editor has buttons for the picked panel: move left, up, down, right; narrower, wider, shorter, taller. "Add a panel" replaces drawing. Frame view has Zoom in, Zoom out and Back to the panel buttons. |
| 2.1.4 Character key shortcuts | The reader's single-letter shortcuts (V, E, F, H, L, +, −, 0) worked anywhere on the page, with no way to turn them off. | Settings → Reading → **Single-key shortcuts** turns them off. The arrow keys, Page Up/Down, Home, End, Space and Escape always work. |
| 2.4.11 Focus not obscured (minimum) | The "new version ready" notice floated over the bottom-right corner, where it could hide a focused cover. | It's in the notice strip under the page title, in the flow of the page. |

## Criterion by criterion

Pass = conforms; N/A = no content of that kind.

### Perceivable

| Criterion | Level | Result | Notes |
|---|---|---|---|
| 1.1.1 Non-text content | A | Pass | Pages: "Page N of M"; covers are decorative next to the comic's name; every icon-only button has a label. |
| 1.2.1–1.2.5 Time-based media | A/AA | N/A | No audio or video. |
| 1.3.1 Info and relationships | A | Pass | Landmarks (navigation, main), headings, labelled sections, grid roles, form labels. Fixed above. |
| 1.3.2 Meaningful sequence | A | Pass | DOM order matches reading order. |
| 1.3.3 Sensory characteristics | A | Pass | Instructions name controls, not shapes or places ("Pick … again", "Add a panel"). |
| 1.3.4 Orientation | AA | Pass | Not locked. |
| 1.3.5 Identify input purpose | AA | N/A | No fields ask for personal data. |
| 1.4.1 Use of colour | A | Pass | Reading progress is also text ("Page 5 of 32"); the picked panel in the editor is also marked in the list (`aria-pressed`). |
| 1.4.2 Audio control | A | N/A | No audio. |
| 1.4.3 Contrast (minimum) | AA | Pass | axe and contrastcap, light and dark. Fixed above. |
| 1.4.4 Resize text | AA | Pass | Sizes in rem; the layout reflows (1.4.10). |
| 1.4.5 Images of text | AA | Pass | The app's own text is text. Comic pages are the reader's content. |
| 1.4.10 Reflow | AA | Pass | The sidebar collapses; audited at a phone-sized viewport. The reader is a 2-D image, which the criterion exempts. |
| 1.4.11 Non-text contrast | AA | Pass | Focus rings use the primary colour (≥ 3:1 on both themes); form control borders from Nuxt UI's theme. |
| 1.4.12 Text spacing | AA | Pass | No fixed-height text boxes clip extra spacing, except the cover caption: it's two lines with an ellipsis, and the full name is in the link's accessible name and on the comic's page. |
| 1.4.13 Content on hover or focus | AA | N/A | No hover-only content or tooltips. |

### Operable

| Criterion | Level | Result | Notes |
|---|---|---|---|
| 2.1.1 Keyboard | A | Pass | Every task, tested in three browsers. |
| 2.1.2 No keyboard trap | A | Pass | Dialogs and the editor close with Escape; focus returns. |
| 2.1.4 Character key shortcuts | A | Pass | Fixed above. |
| 2.2.1 Timing adjustable | A | N/A | Nothing times out. |
| 2.2.2 Pause, stop, hide | A | Pass | Panel moves are short transitions (450 ms), off with reduced motion; nothing auto-advances. |
| 2.3.1 Three flashes | A | Pass | Nothing flashes. |
| 2.4.1 Bypass blocks | A | Pass | "Skip to content" link. |
| 2.4.2 Page titled | A | Pass | "All comics · PulpFrame", the comic's name in the reader. |
| 2.4.3 Focus order | A | Pass | Follows the layout; the grid is one tab stop with arrow keys inside. |
| 2.4.4 Link purpose (in context) | A | Pass | Cover links are named by the comic. |
| 2.4.5 Multiple ways | AA | Pass | Sidebar, All comics, search, Continue reading. |
| 2.4.6 Headings and labels | AA | Pass | |
| 2.4.7 Focus visible | AA | Pass | Visible focus ring on every control. |
| 2.4.11 Focus not obscured (minimum) | AA | Pass | No sticky or floating content over the page body. Fixed above. |
| 2.5.1 Pointer gestures | A | Pass | Pinch zoom in frame view has buttons and keys. |
| 2.5.2 Pointer cancellation | A | Pass | Actions run on click/pointer up. |
| 2.5.3 Label in name | A | Pass | Visible labels are part of the accessible names ("Zoom in (+)"). |
| 2.5.4 Motion actuation | A | N/A | No motion input. |
| 2.5.7 Dragging movements | AA | Pass | Fixed above. Panning a zoomed panel by dragging stays as a convenience: every part of the page can be reached by going to its panel (double-click it, or Next and Previous) and zooming with the buttons. |
| 2.5.8 Target size (minimum) | AA | Pass | Fixed above; the page slider's thumb and all buttons are at least 24 px. |

### Understandable

| Criterion | Level | Result | Notes |
|---|---|---|---|
| 3.1.1 Language of page | A | Pass | `lang="en"`. |
| 3.1.2 Language of parts | AA | N/A | |
| 3.2.1 On focus | A | Pass | |
| 3.2.2 On input | A | Pass | Settings apply as they change and say so; nothing navigates away. |
| 3.2.3 Consistent navigation | AA | Pass | The same sidebar on every app page. |
| 3.2.4 Consistent identification | AA | Pass | |
| 3.2.6 Consistent help | A | Pass | Help is in the sidebar footer on every app page, and in the reader's header. |
| 3.3.1 Error identification | A | Pass | Scan failures list each file and why; errors in the reader use `role="alert"`. |
| 3.3.2 Labels or instructions | A | Pass | |
| 3.3.3 Error suggestion | AA | Pass | e.g. "Pick the folder for … again to read it", "The demo library needs a network connection". |
| 3.3.4 Error prevention (legal, financial, data) | AA | Pass | Restoring a backup and removing a library ask first; removing a library never touches its files. |
| 3.3.7 Redundant entry | A | N/A | No multi-step forms. |
| 3.3.8 Accessible authentication (minimum) | AA | N/A | No sign-in. |

### Robust

| Criterion | Level | Result | Notes |
|---|---|---|---|
| 4.1.2 Name, role, value | A | Pass | Nuxt UI (Reka UI) controls; switches, selects and the slider expose their state. |
| 4.1.3 Status messages | AA | Pass | A polite live region announces scans, page and panel changes, saves, and offline readiness. |

## Still to do by a person

- **A screen-reader pass with VoiceOver (Safari) and NVDA (Firefox or Chrome)** of the main tasks. The roles, names and announcements are tested automatically, but how the reading flow actually sounds needs a person.
- **Browser zoom at 200% and 400%** on a real screen, as a check on the reflow audit.
