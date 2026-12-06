# Phase 5 plan: sync and manga

From `design.md` §10: progress following you between computers (export and import first, then an opt-in sync service that moves only small progress data, never comics), and right-to-left manga reading. **Exit criterion:** progress follows you from desktop to laptop.

## Steps

1. **Right to left (manga).** **Done.**
   - **What turns which way:**
     - A comic whose ComicInfo.xml says `Manga: YesAndRightToLeft` opens right to left, and **Right to left** in the reader's bar turns it on or off for any comic.
     - The choice is kept per comic, by fingerprint (`comic_pref`, migration 6), so it follows the file through moves and renames.
     - Right to left, every control turns toward its own edge: ← and H go on, → and L go back, the left third of the page goes on, the left button is **Next page**, and the slider runs from the right.
     - Page Up, Page Down and Space keep meaning back and on.
   - **Layout:** a spread puts the earlier page on the right, and the page overview runs right to left.
2. **Next issue.** **Done.**
   - At the last page, a **Next:** button opens the next issue of the series, ordered by volume, number, year, then file name, across all libraries, skipping another copy of the same comic. Screen readers hear it too.
   - Home's **Up next** shows the next unstarted issue of each series you've finished one of, newest first.
   - On the way: leaving the reader now saves your place at once and refreshes the covers. Before, the library you went back to could still show the comic as unread.
3. **Progress file.** **Done.** Settings → **Your progress on another computer**.
   - **What it holds:** a small JSON file with each comic's page, whether it's finished, and its reading direction, all by fingerprint.
   - **Loading merges:** for each comic the newer entry wins, a finished comic stays finished, and nothing else is replaced. Loading the same file twice changes nothing.
   - **Where it works:** between any two copies of PulpFrame, browser or desktop, with no server.
   - **Checks:** the file is checked as hostile input. It must be under 32 MB, with sane fingerprints and pages, and with no dates in the future, which would otherwise win every merge for ever. Bad entries are left out and counted.
   - **Code:** `packages/store/src/progress-file.ts`.
4. **Sync service (opt-in).** **Done.** Settings → **Sync between computers**; design in `design.md` §14, decision 1.
   - **Service:** `apps/sync`, plain Node with no dependencies, run by pm2 on the droplet (127.0.0.1:3920, behind Nginx at `/sync/`). One encrypted blob per sync code, ETags so two computers saving at once can't lose either's change, rate and size limits, blobs unused for 400 days removed.
   - **App:** `packages/store/src/sync.ts` (codes, keys, sealing, one sync), `apps/web/app/composables/useSync.ts` (when to sync), and the status light (`ServerStatus.vue`) and page (`/status`).
   - **Identity:** an anonymous sync code, a long random key shown once and entered on the second computer. No email, no account.
   - **Privacy:** progress is encrypted in the app with a key derived from the code, so the server stores only ciphertext under an opaque ID.
   - **What moves:** the same data as the progress file, merged the same way.

## Out of scope for Phase 5

- Frame view (on hold, see the README); panel reading order returns with it.
- Syncing comic files: never.
