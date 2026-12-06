<script setup lang="ts">
/**
 * Help (Phase 3 step 5): part of the app, so it works offline and always
 * matches the version in use. Linked from the same place on every page
 * (WCAG 3.2.6).
 */
useHead({ title: 'Help · PulpFrame' })

const contents = [
  { id: 'start', title: 'Getting started' },
  { id: 'libraries', title: 'Libraries and folders' },
  { id: 'browsing', title: 'Finding comics' },
  { id: 'reading', title: 'Reading' },
  { id: 'frames', title: 'Frame view' },
  { id: 'fixing', title: 'Fixing panels' },
  { id: 'keys', title: 'Keyboard shortcuts' },
  { id: 'backups', title: 'Backups and moving to another browser' },
  { id: 'browsers', title: 'Browsers and offline use' },
  { id: 'desktop', title: 'The desktop app' },
  { id: 'privacy', title: 'Privacy' },
  { id: 'accessibility', title: 'Accessibility' },
]

const readerKeys = [
  ['→, Page Down, L', 'Next page, or next panel in frame view'],
  ['←, Page Up, H', 'Previous page or panel'],
  ['Space, Shift+Space', 'Next or previous; a tall page scrolls first'],
  ['Home, End', 'First or last page'],
  ['V', 'Frame view on or off'],
  ['E', 'Fix the panels on this page'],
  ['+, −, 0', 'Frame view: zoom in, zoom out, back to the panel'],
  ['F', 'Full screen'],
  ['Escape', 'Leave full screen, close the panel editor, or go back to the library'],
]
const gridKeys = [
  ['Arrow keys', 'Move between covers'],
  ['Home, End', 'First or last cover in the row (with Ctrl: in the whole list)'],
  ['Page Up, Page Down', 'A screen up or down'],
  ['Enter', 'Open the comic'],
]
const editorKeys = [
  ['Arrow keys', 'Move the picked panel (Shift: further)'],
  ['Alt + arrow keys', 'Make the picked panel bigger or smaller'],
  ['Delete, Backspace', 'Remove the picked panel'],
  ['Escape', 'Close the editor'],
]
</script>

<template>
  <AppPanel title="Help">
    <div class="mx-auto max-w-3xl space-y-10 pb-16">
      <div>
        <p class="text-muted">
          PulpFrame reads the comics on your own computer, page by page or panel by panel. Nothing is uploaded.
        </p>
        <nav aria-labelledby="contents-heading" class="mt-6 rounded-lg border border-default p-4">
          <h2 id="contents-heading" class="font-semibold">Contents</h2>
          <ul class="mt-2 grid gap-1 sm:grid-cols-2">
            <li v-for="c in contents" :key="c.id"><a :href="`#${c.id}`" class="text-primary underline-offset-2 hover:underline">{{ c.title }}</a></li>
          </ul>
        </nav>
      </div>

      <section id="start" aria-labelledby="start-h" class="help-section">
        <h2 id="start-h">Getting started</h2>
        <ol>
          <li>Choose <strong>Add a library…</strong> and pick the one folder that holds your comics, such as <code>comics/</code>. Every subfolder is included, however deep and however many comics.</li>
          <li>PulpFrame scans the folder: it reads each comic's cover, page count and details. Covers appear as they're found. The first scan of a big library takes a while; after that, only new and changed files are read.</li>
          <li>Pick a cover to read. PulpFrame remembers where you stopped.</li>
        </ol>
        <p>No comics to hand? <strong>Try the demo</strong> on the home page adds a few public-domain comics to read. In the desktop app it's a sample comic that comes with the app: the cover and first story of <i>Pirates Comics</i> 1 (1950).</p>
        <p>Formats: CBZ, CBR, CB7, PDF, and folders of images (JPEG, PNG, GIF, WebP, AVIF, JPEG XL where the browser supports it).</p>
      </section>

      <section id="libraries" aria-labelledby="libraries-h" class="help-section">
        <h2 id="libraries-h">Libraries and folders</h2>
        <p>A library is one folder. Add as many as you like: one for comics and one for pulps, say. Each library's page has <strong>Rescan</strong>, <strong>Rename</strong> and <strong>Remove</strong>.</p>
        <ul>
          <li><strong>Rescan</strong> looks for new, changed, moved and deleted files. Comics that haven't changed aren't read again, so a rescan is quick.</li>
          <li><strong>Remove</strong> only takes the library out of PulpFrame. Your files are never touched, and your place in each comic is kept, so adding the folder again brings it all back.</li>
          <li>Moved or renamed a file? PulpFrame recognizes a comic by its content, not its name, so your progress and panel corrections follow it.</li>
          <li>A file that can't be read (damaged, or not really a comic) is listed after the scan with the reason. The rest of the library still works.</li>
        </ul>
        <p>Chrome and Edge remember your folders. After the browser restarts they may ask for your OK again: one <strong>Reconnect libraries</strong> click covers them all. The desktop app never needs to ask.</p>
      </section>

      <section id="browsing" aria-labelledby="browsing-h" class="help-section">
        <h2 id="browsing-h">Finding comics</h2>
        <ul>
          <li><strong>Home</strong> shows the comics you're reading and the ones added most recently.</li>
          <li><strong>All comics</strong>, and each library, can be searched by title, series, number or year, filtered (unread, in progress, finished), and grouped by series or by folder.</li>
          <li>Series and issue numbers come from the comic's <code>ComicInfo.xml</code> when it has one, otherwise from the file name, such as <code>Conan the Barbarian 012 (1971).cbz</code>.</li>
        </ul>
      </section>

      <section id="reading" aria-labelledby="reading-h" class="help-section">
        <h2 id="reading-h">Reading</h2>
        <ul>
          <li>Turn pages with the arrow keys, the buttons at the bottom, the mouse wheel, or by clicking the left or right part of the page.</li>
          <li><strong>Fit</strong> sizes the page to the screen, to its width, to its height, or at 100%.</li>
          <li><strong>Two pages</strong> shows pages side by side. The cover, and wide pages (a spread scanned as one image), are shown alone.</li>
          <li><strong>Pages</strong> shows every page as a thumbnail; the slider at the bottom jumps too.</li>
          <li>Your defaults for these are in <NuxtLink to="/settings" class="text-primary underline">Settings</NuxtLink>.</li>
        </ul>
      </section>

      <section id="frames" aria-labelledby="frames-h" class="help-section">
        <h2 id="frames-h">Frame view</h2>
        <p>Frame view shows one panel at a time, with its balloons and captions, as large as the screen allows. Turn it on with the <strong>Panels</strong> switch or the <kbd>V</kbd> key.</p>
        <ul>
          <li>Next and Previous move panel by panel. After the last panel comes the next page, shown whole first and then panel by panel (Settings can skip the whole page).</li>
          <li>Double-click a panel to go to it. Zoom with the buttons at the bottom, <kbd>+</kbd> and <kbd>−</kbd>, the mouse wheel or a pinch; drag to look around; <kbd>0</kbd> goes back to the panel.</li>
          <li><strong>Matte</strong> sets what covers the rest of the page: black, white, or the page blurred.</li>
          <li>Pages with no clear panels (covers, ads, letters pages, text pages) are shown whole.</li>
          <li>PulpFrame finds the panels itself the first time a page is shown, and remembers them. It's tuned for older scanned comics, but it won't always be right: that's what fixing panels is for.</li>
        </ul>
      </section>

      <section id="fixing" aria-labelledby="fixing-h" class="help-section">
        <h2 id="fixing-h">Fixing panels</h2>
        <p>On a page where frame view gets the panels wrong, choose <strong>Fix panels</strong> (or press <kbd>E</kbd>).</p>
        <ul>
          <li>Draw a box around each panel, <strong>including its balloons and captions</strong>. Drag on the page to add a box, drag a box to move it, drag a corner to resize it.</li>
          <li>Without dragging: <strong>Add a panel</strong>, pick it in the list, then use the move and size buttons, or the arrow keys.</li>
          <li>The list gives the reading order; move panels earlier or later, or <strong>Sort into reading order</strong>.</li>
          <li><strong>Show this page whole</strong> is for pages that shouldn't be split.</li>
          <li><strong>Save</strong> and frame view uses your panels at once, from then on. <strong>Use the detector's panels</strong> undoes your correction.</li>
        </ul>
        <p>Corrections are kept by each comic's content, so they survive renaming and moving the file. <strong>Save this comic's panels as a file</strong> shares them; Settings saves or loads all of them.</p>
      </section>

      <section id="keys" aria-labelledby="keys-h" class="help-section">
        <h2 id="keys-h">Keyboard shortcuts</h2>
        <p>Everything in PulpFrame works from the keyboard. If you use speech input, you can turn off the single-letter shortcuts in <NuxtLink to="/settings" class="text-primary underline">Settings</NuxtLink>; the arrow keys and the rest keep working.</p>
        <template v-for="t in [{ caption: 'In the reader', rows: readerKeys }, { caption: 'In a grid of covers', rows: gridKeys }, { caption: 'In the panel editor', rows: editorKeys }]" :key="t.caption">
          <table class="w-full text-left text-sm">
            <caption class="mb-1 text-left font-semibold">{{ t.caption }}</caption>
            <thead class="sr-only"><tr><th scope="col">Keys</th><th scope="col">Does</th></tr></thead>
            <tbody>
              <tr v-for="[k, does] in t.rows" :key="k" class="border-t border-default">
                <th scope="row" class="w-56 py-1.5 pr-4 font-mono font-normal">{{ k }}</th>
                <td class="py-1.5">{{ does }}</td>
              </tr>
            </tbody>
          </table>
        </template>
      </section>

      <section id="backups" aria-labelledby="backups-h" class="help-section">
        <h2 id="backups-h">Backups and moving to another browser</h2>
        <p>Your progress, panel corrections, settings and the catalog live in this browser. In <NuxtLink to="/settings" class="text-primary underline">Settings</NuxtLink>:</p>
        <ul>
          <li><strong>Save a backup</strong> downloads all of it as one file; <strong>Restore a backup…</strong> puts it back, here or in another browser. Your comic files aren't in it.</li>
          <li><strong>Panel maps</strong> saves or loads just the panel corrections, to share them or merge them with another browser's.</li>
          <li><strong>Keep my data</strong> asks the browser not to clear PulpFrame's storage when space runs low.</li>
          <li>RAR and 7z comics are unpacked once into a cache so pages turn quickly; set its size or clear it under <strong>Storage</strong>.</li>
        </ul>
      </section>

      <section id="browsers" aria-labelledby="browsers-h" class="help-section">
        <h2 id="browsers-h">Browsers and offline use</h2>
        <ul>
          <li>PulpFrame works in current versions of <strong>Chrome, Edge, Firefox and Safari</strong> on a computer.</li>
          <li><strong>Chrome and Edge</strong> remember your folders between visits.</li>
          <li><strong>Firefox and Safari</strong> can't keep a folder connected, so after you close the tab each library asks you to pick its folder again. Your progress and corrections are kept, and only changes are scanned.</li>
          <li>After your first visit, PulpFrame works <strong>offline</strong>: it opens and reads your comics with no network. Only the website's demo library needs one. Chrome and Edge can also install it as an app (Settings → Offline).</li>
          <li>PulpFrame can be open in one tab at a time; another tab offers <strong>Use here</strong>.</li>
        </ul>
      </section>

      <section id="desktop" aria-labelledby="desktop-h" class="help-section">
        <h2 id="desktop-h">The desktop app</h2>
        <p>PulpFrame also comes as an app for macOS, Windows and Linux. It's the same reader with the same features, and it works in a few ways a browser can't:</p>
        <ul>
          <li>It remembers your folders by their place on disk, so it never asks to reconnect or to pick a folder again.</li>
          <li>A library on a drive that isn't plugged in says so. Plug the drive in and choose <strong>Look again</strong>; your place is kept.</li>
          <li>Your catalog, progress and corrections are kept in the app's own data folder, not in a browser. A backup from the app can be restored in a browser, and the other way round.</li>
          <li>Saving a backup or panel maps asks where to put the file.</li>
          <li>It needs no network at all: it makes no requests of its own, and its demo comic comes with it.</li>
        </ul>
        <p>The Windows and Linux apps are on PulpFrame's GitHub releases page. The Windows installer isn't signed yet, so if Windows says it protected your PC, choose <strong>More info</strong>, then <strong>Run anyway</strong>. There's no Mac download yet, as a Mac app from the internet has to be signed with a paid Apple account; until then, the Mac app builds on your own Mac with one command (see the README).</p>
      </section>

      <section id="privacy" aria-labelledby="privacy-h" class="help-section">
        <h2 id="privacy-h">Privacy</h2>
        <p>Your comics never leave your computer: PulpFrame reads them straight from your disk and never changes them. There's no account. Your progress and settings are stored on this computer only: in this browser, or in the desktop app's data folder.</p>
      </section>

      <section id="accessibility" aria-labelledby="accessibility-h" class="help-section">
        <h2 id="accessibility-h">Accessibility</h2>
        <p>PulpFrame aims to meet WCAG 2.2 at level AA: it works by keyboard, with screen readers, in light and dark, and without animation when your system asks for reduced motion. Pages are scanned images, so a screen reader hears "Page 3 of 22" or "Panel 2 of 5" rather than what the page shows.</p>
        <p>Something in the way? Please <a href="https://github.com/cschweda/pulpframe/issues" class="text-primary underline">open an issue</a>.</p>
      </section>
    </div>
  </AppPanel>
</template>

<style scoped>
.help-section { scroll-margin-top: 1rem; }
.help-section :deep(h2) { font-size: 1.25rem; font-weight: 600; margin-bottom: 0.75rem; }
.help-section :deep(p) { margin-top: 0.5rem; }
.help-section :deep(ul), .help-section :deep(ol) { margin-top: 0.5rem; padding-left: 1.25rem; display: grid; gap: 0.375rem; }
.help-section :deep(ul) { list-style: disc; }
.help-section :deep(ol) { list-style: decimal; }
.help-section :deep(table) { margin-top: 1rem; }
.help-section :deep(kbd) { font-family: ui-monospace, monospace; font-size: 0.875em; padding: 0 0.3em; border: 1px solid var(--ui-border); border-radius: 0.25rem; }
</style>
