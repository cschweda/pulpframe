#!/usr/bin/env bash
# Extract the fixed set of public-domain pages used for the panel-detector test
# set (design.md §10) into fixtures/pages/. Their labels are committed in
# packages/panels/fixtures/labels/; the images are not (re-create them with this
# script). Pages are copied byte for byte, never re-encoded.
#
# Usage (from the repo root, after scripts/fetch-fixtures.sh):
#   bash scripts/extract-label-pages.sh
# Needs: bsdtar (macOS's built-in tar), which reads RAR4 and ZIP.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/fixtures/comics"
out="$root/fixtures/pages"
mkdir -p "$out"

extract() { # extract <archive> <member> <output name>
  local dest="$out/$3"
  [[ -s "$dest" ]] && return
  # bsdtar reads member names as patterns, so escape [ ] * ?
  local member; member="$(printf '%s' "$2" | sed 's/[][*?]/\\&/g')"
  tar -xOf "$src/$1" "$member" > "$dest.part" && mv "$dest.part" "$dest"
}

# Jumbo Comics #105 (Fiction House, 1947): every 3rd page from 3 to 51.
jumbo="Jumbo Comics 105 (Fiction House, 1947).cbr"
jdir="0108 Jumbo Comics 105 [1947-11.Fiction House] (c2c.Cimmerian32)"
for n in $(seq 3 3 51); do
  printf -v p '%04d' "$n"; printf -v q '%03d' "$n"
  extract "$jumbo" "$jdir/Image $p.jpg" "jumbo-105-p$q.jpg"
done

# Pirates Comics #1 (Hillman, 1950): every 5th page from 3 to 48.
pirates="Pirates Comics 001 (Hillman, 1950).cbz"
for n in $(seq 3 5 48); do
  printf -v p '%02d' "$n"; printf -v q '%03d' "$n"
  extract "$pirates" "PiratesComics01 $p.jpg" "pirates-001-p$q.jpg"
done

echo "$(ls "$out" | wc -l | tr -d ' ') pages in fixtures/pages/"
