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
  { id: 'keys', title: 'Keyboard shortcuts' },
  { id: 'backups', title: 'Backups and moving to another browser' },
  { id: 'browsers', title: 'Browsers and offline use' },
  { id: 'desktop', title: 'The desktop app' },
  { id: 'privacy', title: 'Privacy' },
  { id: 'accessibility', title: 'Accessibility' },
]

const readerKeys = [
  ['→, Page Down, L', 'Next page (right to left: →, L go back)'],
  ['←, Page Up, H', 'Previous page (right to left: ←, H go on)'],
  ['Space, Shift+Space', 'Next or previous; a tall page scrolls first'],
  ['Home, End', 'First or last page'],
  ['+, −, 0', 'Zoom in, zoom out, back to the fit size (100%)'],
  ['F', 'Full screen'],
  ['Escape', 'Leave full screen, or go back to the library'],
]
const gridKeys = [
  ['Arrow keys', 'Move between covers'],
  ['Home, End', 'First or last cover in the row (with Ctrl: in the whole list)'],
  ['Page Up, Page Down', 'A screen up or down'],
  ['Enter', 'Open the comic'],
  ['Shift+F10, Menu key', 'The cover’s menu: mark read, remove, delete'],
  ['Shift+F10 on a library', 'The library’s menu: rescan, remove'],
]
</script>

<template>
  <AppPanel title="Help">
    <div class="mx-auto max-w-3xl space-y-10 pb-16">
      <div>
        <p class="text-muted">
          PulpFrame reads the comics on your own computer, page by page, zooming in as close as you like. Nothing is uploaded.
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
        <p>A library is one folder. Add as many as you like: one for comics and one for pulps, say. Each library's page has <strong>Rescan</strong>, <strong>Rename</strong> and <strong>Remove</strong>. Right-click a library in the sidebar (or press <kbd>Shift</kbd>+<kbd>F10</kbd> on it) to rescan or remove it from anywhere.</p>
        <ul>
          <li><strong>Rescan</strong> looks for new, changed, moved and deleted files. Comics that haven't changed aren't read again, so a rescan is quick.</li>
          <li><strong>Remove</strong> only takes the library out of PulpFrame: its comics, covers and scan results. Your files are never touched, and your place in each comic is kept, so adding the folder again brings it all back.</li>
          <li>Moved or renamed a file? PulpFrame recognizes a comic by its content, not its name, so your progress follows it.</li>
          <li>A file that can't be read (damaged, or not really a comic) is listed after the scan with the reason. The rest of the library still works.</li>
          <li>Right-click a cover (or press <kbd>Shift</kbd>+<kbd>F10</kbd>) for its menu: open it, mark it read or unread, or remove it.</li>
          <li><strong>Remove from PulpFrame</strong> takes one comic out and keeps it out of later scans. The file stays on your disk. The library's page counts removed comics and can show them again.</li>
          <li><strong>Delete file…</strong> deletes the comic's file from your disk, for good: it doesn't go to the Trash or Recycle Bin. PulpFrame warns you first, and the desktop app asks once more. In Chrome and Edge the browser also asks to let PulpFrame change the folder. Firefox and Safari can't delete files, so there it's not offered.</li>
        </ul>
        <p>Chrome and Edge remember your folders. After the browser restarts they may ask for your OK again: one <strong>Reconnect libraries</strong> click covers them all. The desktop app never needs to ask.</p>
      </section>

      <section id="browsing" aria-labelledby="browsing-h" class="help-section">
        <h2 id="browsing-h">Finding comics</h2>
        <ul>
          <li><strong>Home</strong> shows the comics you're reading, the next issue of each series you've finished one of (<strong>Up next</strong>), and the ones added most recently.</li>
          <li>A comic you've read to the last page has a green check in its cover's corner. A bar along the bottom of the cover shows how far you are in one you're reading.</li>
          <li><strong>All comics</strong>, and each library, can be searched by title, series, number or year, filtered (unread, in progress, finished), and grouped by series or by folder.</li>
          <li>Series and issue numbers come from the comic's <code>ComicInfo.xml</code> when it has one, otherwise from the file name, such as <code>Conan the Barbarian 012 (1971).cbz</code>.</li>
        </ul>
      </section>

      <section id="reading" aria-labelledby="reading-h" class="help-section">
        <h2 id="reading-h">Reading</h2>
        <ul>
          <li>Turn pages with the arrow keys, the buttons at the bottom, or by clicking the left or right part of the page.</li>
          <li>The mouse wheel zooms, at the pointer; it never turns the page. The first zoom on a new page keeps its top in view, where reading starts; once you've moved the page, zoom stays where you are. So do <kbd>+</kbd> and <kbd>−</kbd>, the zoom buttons at the bottom, and a trackpad pinch. The bottom bar shows the zoom, where 100% is the fit size. It works the same on one page or two side by side.</li>
          <li>Drag to move around a zoomed page; <kbd>0</kbd> goes back to the fit size. Turning the page goes back to it too.</li>
          <li><strong>Fit</strong> sizes the page to the screen, to its width, to its height, or at 100%.</li>
          <li><strong>Two pages</strong> shows pages side by side. The cover, and wide pages (a spread scanned as one image), are shown alone.</li>
          <li><strong>Right to left</strong> is for manga. The left arrow key, the left part of the page and the left button go on to the next page; a spread has the earlier page on the right. PulpFrame turns it on by itself for comics whose ComicInfo.xml says they're manga, and remembers your choice for each comic.</li>
          <li><strong>Pages</strong> shows every page as a thumbnail; the slider at the bottom jumps too.</li>
          <li>At the last page, <strong>Next:</strong> opens the next issue of the series.</li>
          <li>Your defaults for these are in <NuxtLink to="/settings" class="text-primary underline">Settings</NuxtLink>.</li>
        </ul>
      </section>

      <section id="keys" aria-labelledby="keys-h" class="help-section">
        <h2 id="keys-h">Keyboard shortcuts</h2>
        <p>Everything in PulpFrame works from the keyboard. If you use speech input, you can turn off the single-letter shortcuts in <NuxtLink to="/settings" class="text-primary underline">Settings</NuxtLink>; the arrow keys and the rest keep working.</p>
        <template v-for="t in [{ caption: 'In the reader', rows: readerKeys }, { caption: 'In a grid of covers', rows: gridKeys }]" :key="t.caption">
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
        <p>Your progress, settings and the catalog live in this browser. In <NuxtLink to="/settings" class="text-primary underline">Settings</NuxtLink>:</p>
        <ul>
          <li><strong>Save a backup</strong> downloads all of it as one file; <strong>Restore a backup…</strong> puts it back, here or in another browser. Your comic files aren't in it.</li>
          <li><strong>Sync between computers</strong> keeps your place the same on all of them, by itself. Choose <strong>Turn on sync</strong> on one computer, then enter the <strong>sync code</strong> it shows on the other. There's no account: the code is the link, so keep it private. PulpFrame syncs when it opens, shortly after you leave a comic, and every few minutes; <strong>Sync now</strong> does it at once.</li>
          <li>The light at the top right of each page shows whether the sync service is <strong>Online</strong>. It links to the <strong>Status</strong> page. Reading never needs the service; only sync does.</li>
          <li><strong>Save progress file</strong> saves just where you are in each comic. On your other computer, <strong>Load progress file…</strong> adds it to what's there: for each comic the more recent place wins, and nothing else changes. That's the way to carry your reading between a desktop and a laptop.</li>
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
          <li>Saving a backup asks where to put the file.</li>
          <li>It needs no network at all: it makes no requests of its own, and its demo comic comes with it.</li>
        </ul>
        <p>The Windows and Linux apps are on PulpFrame's GitHub releases page. The Windows installer isn't signed yet, so if Windows says it protected your PC, choose <strong>More info</strong>, then <strong>Run anyway</strong>. There's no Mac download yet, as a Mac app from the internet has to be signed with a paid Apple account; until then, the Mac app builds on your own Mac with one command (see the README).</p>
      </section>

      <section id="privacy" aria-labelledby="privacy-h" class="help-section">
        <h2 id="privacy-h">Privacy</h2>
        <p>Your comics never leave your computer: PulpFrame reads them straight from your disk and never changes them, unless you choose <strong>Delete file…</strong> on a cover. There's no account. Your progress and settings are stored on this computer only: in this browser, or in the desktop app's data folder.</p>
        <p>If you turn on sync, your progress (which comics, which page, finished or not) is encrypted on this computer before it's sent, with a key made from your sync code. The sync service stores only that encrypted data, under an anonymous number, and can't read it. Comic files are never sent. <strong>Delete synced progress…</strong> in Settings removes it from the service. With sync off, the desktop app never contacts the service.</p>
        <p>The website counts visits with Plausible, which uses no cookies and never learns what you read or search for; the desktop app has no analytics. The <NuxtLink to="/privacy" class="text-primary underline">Privacy page</NuxtLink> has the details.</p>
      </section>

      <section id="accessibility" aria-labelledby="accessibility-h" class="help-section">
        <h2 id="accessibility-h">Accessibility</h2>
        <p>PulpFrame aims to meet WCAG 2.2 at level AA: it works by keyboard, with screen readers, in light and dark, and without animation when your system asks for reduced motion. Pages are scanned images, so a screen reader hears "Page 3 of 22" rather than what the page shows.</p>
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
