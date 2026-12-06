# Changelog

What's changed in PulpFrame, newest first. The website at [pulpframe.com](https://pulpframe.com) is updated as changes land; the desktop app gets them in its next release ([downloads](https://github.com/cschweda/pulpframe/releases)).

## Unreleased (on pulpframe.com)

- **Sync between computers** (opt-in). Your reading progress follows you, with no account: turn it on in Settings and type the sync code into your other computers. Progress is encrypted on your computer before it's sent; the sync service can't read it.
- **A status light** in the top bar, and a Status page, show whether the sync service is up.
- **Right to left** reading for manga: arrows, clicks and spreads mirror, and the choice is kept per comic.
- **The next issue** is offered at a comic's last page, and on Home as *Up next*.
- **A progress file** you can save and load, which merges with what's already here.
- **The demo** is four public-domain comics from 1940 to 1950.
- **Libraries:** right-click one in the sidebar (or press Shift+F10) to rescan or remove it. The list of files a scan couldn't read can be closed.
- **Zoom** on a page you haven't moved keeps its top in view.
- **A welcome card** on the home page, the colour logo by the name, and a status bar with the version, this changelog and the code.
- **Privacy page**, and anonymous visitor counts on pulpframe.com (Plausible: no cookies, and never what you read or search for).
- **Security fixes** from a second red/blue audit, of sync, the website and the new features; see [Security audits](README.md#security-audits). Among them: the sync service keeps its limits across restarts and shares its space fairly; *Mark as unread* now syncs; restoring a backup no longer changes sync; deleting or turning off sync mid-sync can't be undone by that sync; and a new page for addresses that don't exist.

## 0.1.2 (6 December 2026)

- **Security fixes.** A red/blue audit attacked 0.1.1 with malicious comics, PDFs, backups and the desktop app's access to the disk; see [Security audits](README.md#security-audits). Updating is recommended.
- **A menu on every cover:** open, mark read or unread, remove from PulpFrame (the file stays), or delete the file after a warning.
- **See what you've read:** a comic read to its last page has a green check on its cover.

## 0.1.1 (6 December 2026)

- **The mouse wheel always zooms**, at the pointer, and never turns the page. A pinch, `+` and `−`, and buttons at the bottom zoom too, and the zoom shows as a percentage. Drag moves a zoomed page.
- Frame view (panel by panel) is out of the app for now.

## 0.1.0 (6 December 2026)

The first release: libraries of CBZ, CBR, CB7, PDF and folders of images; frame view; full colour; keyboard shortcuts; backups; help in the app; and desktop apps for Windows and Linux.
