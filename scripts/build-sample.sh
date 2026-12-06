#!/usr/bin/env bash
# Build the sample comic that ships with PulpFrame (samples/, committed): the
# cover and the first story, "The Sea Witch", of Pirates Comics 1 (Hillman,
# 1950), public domain. Small enough to keep in the repo and in the desktop app,
# so the app can show how it works with no download and no network.
#
# Usage (from the repo root):  bash scripts/build-sample.sh
# Needs: the fixture from scripts/fetch-fixtures.sh, unzip, zip, and djpeg/cjpeg
# (brew install jpeg-turbo). Sources and licenses: fixtures/comics/SOURCES.md
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/fixtures/comics/Pirates Comics 001 (Hillman, 1950).cbz"
out="$root/samples"
rel="Pirates Comics/Pirates Comics 001 (1950) - The Sea Witch.cbz"
[[ -s "$src" ]] || { echo "Missing $src: run scripts/fetch-fixtures.sh first" >&2; exit 1; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
unzip -q "$src" -d "$tmp/src"
mkdir "$tmp/cbz"
n=0
# Page 1 is the cover, page 2 an advertisement, pages 3-11 the story.
for p in 01 03 04 05 06 07 08 09 10 11; do
  n=$((n + 1))
  djpeg "$tmp/src/PiratesComics01 $p.jpg" | cjpeg -quality 80 -optimize -progressive > "$tmp/cbz/$(printf %02d $n).jpg"
done
cat > "$tmp/cbz/ComicInfo.xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<ComicInfo>
  <Series>Pirates Comics</Series>
  <Number>1</Number>
  <Title>The Sea Witch</Title>
  <Year>1950</Year>
  <Month>2</Month>
  <Publisher>Hillman Periodicals</Publisher>
  <Summary>The cover and the first story of Pirates Comics 1 (February–March 1950). Public domain; scanned pages from the Internet Archive (hillman-pirates-comics-001), recompressed for size. PulpFrame's sample comic.</Summary>
  <PageCount>10</PageCount>
</ComicInfo>
XML

mkdir -p "$out/$(dirname "$rel")"
rm -f "$out/$rel"
# Stored, not deflated: the pages are JPEGs already. A fixed date keeps the file the same on every build.
touch -t 202612010000 "$tmp"/cbz/*
(cd "$tmp/cbz" && TZ=UTC zip -q -0 -X "$out/$rel" ComicInfo.xml ./*.jpg)
size=$(wc -c < "$out/$rel" | tr -d ' ')
cat > "$out/manifest.json" <<JSON
{
  "name": "PulpFrame sample",
  "credits": [
    "Pirates Comics 1 (Hillman, 1950), its cover and first story, \"The Sea Witch\": public domain, scans from the Internet Archive."
  ],
  "comics": [
    {
      "path": "$rel",
      "size": $size,
      "mtime": 1796083200000
    }
  ]
}
JSON
echo "$rel: $((size / 1024)) KB"
