# PulpFrame

**Read your comics frame by frame.**

![PulpFrame](public/og-image.jpg)

PulpFrame is a free, open-source comic book library and reader that runs entirely in your browser. Point it at your folders of comics (and old pulp magazines), then read them page by page or in a guided, panel-by-panel frame view, in full color.

- **Your files never leave your computer.** PulpFrame reads comics straight from your disk. Nothing is uploaded and there are no accounts.
- **Multiple libraries.** Add as many folders as you like.
- **Formats:** CBZ, CBR, CB7, PDF and folders of images.
- **Frame view that remembers.** Panels are detected once, cached, and can be corrected by hand.

> **Status:** Planning. Phase 0 (technical spike) is next. Desktop Chrome and Edge are the first target; a desktop app built from the same code comes later.

## Docs

- [Design document](docs/design.md)
- [Claude Code kickoff prompt — Phase 0 spike](docs/kickoff-prompt.md)

## Branding

The social-sharing image lives in `public/og-image.jpg`. Its source is `design/og-image.html`; re-render it with `python design/render-og.py`. Fonts in `design/fonts/` (Anton, Alfa Slab One, Space Grotesk, Oswald) are under the SIL Open Font License; see the `OFL-*.txt` files.

## License

To be decided before the first release.

---

pulpframe.com · by Christopher Schweda
