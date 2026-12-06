# Test comics: sources and licenses

The files in this folder are **not committed** (they total several hundred MB). Download them with:

```bash
bash scripts/fetch-fixtures.sh
```

Only public-domain or Creative Commons material belongs here. Copyrighted test comics go in the git-ignored `local-comics/` folder at the repo root.

| File | Source | License | Used for |
|---|---|---|---|
| Pirates Comics 002 (Hillman, 1950).cbr | [Internet Archive: pirates-comics-002](https://archive.org/details/pirates-comics-002) | Public Domain Mark 1.0 | Small CBR |
| Pirates Comics 001 (Hillman, 1950).cbz | [Internet Archive: hillman-pirates-comics-001](https://archive.org/details/hillman-pirates-comics-001) | Public Domain Mark 1.0 | Small CBZ |
| Pirates Comics 001 (Hillman, 1950) SOLID.cb7 | Built by the script from the CBZ above | Public Domain Mark 1.0 | Small solid 7z |
| Jumbo Comics 105 (Fiction House, 1947).cbr | [Internet Archive: jumbo-comics-105-november-1947](https://archive.org/details/jumbo-comics-105-november-1947) | Public Domain Mark 1.0 | Newsprint scan, mid-size CBR |
| Superworld Comics 001 (Komos, 1940).cbz | [Internet Archive: superworld-comics-001](https://archive.org/details/superworld-comics-001) | Public Domain Mark 1.0 | Large CBZ (~140 MB) |
| Superworld Comics 001 (Komos, 1940) SOLID.cb7 | Built by the script from the CBZ above | Public Domain Mark 1.0 | Large solid 7z (~140 MB) |
| Superworld Comics 001 (Komos, 1940).pdf | Same item | Public Domain Mark 1.0 | Scanned (image-only) PDF |
| Adventure v069 n03 (pulp, 1929-01-15).cbr | [Internet Archive: adventure-v-069-n-03-1929-01-15](https://archive.org/details/adventure-v-069-n-03-1929-01-15) | Public Domain Mark 1.0 (US publication, 1929) | Pulp magazine, large CBR, text pages |
| Pepper and Carrot 01 (CC-BY, David Revoy).cbz | [Pepper&Carrot episode 1](https://www.peppercarrot.com/) by David Revoy, packaged by the script | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Modern digital pages |

**Attribution (CC-BY 4.0):** *Pepper&Carrot* episode 1, "The Potion of Flight", by David Revoy, www.peppercarrot.com. The script packages the original page images into a CBZ without modifying them.

**No solid RAR here.** All three downloaded CBRs are RAR4 and not solid, and a solid RAR can only be made with the paid `rar` tool. Solid-RAR testing uses a file from `local-comics/`.

Public-domain status is taken from the Internet Archive's Public Domain Mark on each item. These are US publications from 1929–1950. Re-check an item's status before adding it to the public demo library.

## The sample comic (committed)

`bash scripts/build-sample.sh` builds `samples/` from Pirates Comics 001 above: its cover and first story, "The Sea Witch" (10 pages; the original's pages 1 and 3–11), with the JPEGs recompressed to keep the file at 4 MB, and a ComicInfo.xml. It's public domain (Public Domain Mark 1.0), so unlike the files here it's committed. It ships in every build and is the desktop app's demo.

## Demo library

`python3 scripts/build-demo.py` builds the app's demo library in `fixtures/demo/` (not committed). It's **public domain only**: Pirates Comics 1 and 2, Jumbo Comics 105 and Superworld Comics 1, each re-checked at the Internet Archive on 6 December 2026 (Public Domain Mark 1.0). Pepper&Carrot, being CC-BY rather than public domain, was taken out then. Superworld's pages are halved in size and saved again as JPEG at quality 70 (140 MB down to 49 MB), because the app downloads each demo comic whole. A `manifest.json` carries the credits.

The dev server serves the folder at `/demo/`. On pulpframe.com it's uploaded once to `~/pulpframe-demo` on the droplet, outside the releases, and Nginx serves it there (docs/deploy.md); the deploy script turns it on when it finds it.
