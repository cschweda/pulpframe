#!/usr/bin/env bash
# Build the ~300 MB benchmark comics (design.md §12, kickoff goal 2) from the
# public-domain fixtures: every page of Superworld Comics #1 and Adventure
# (1929-01-15), as a stored CBZ and as a solid 7z. Not committed.
#
# Usage (from the repo root, after scripts/fetch-fixtures.sh):
#   bash scripts/build-bench-archives.sh
# Needs: bsdtar (macOS tar), zip, 7zz (brew install sevenzip).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/fixtures/comics"
out="$src/bench"
mkdir -p "$out"
cbz="$out/Public Domain Omnibus (300 MB).cbz"
cb7="$out/Public Domain Omnibus (300 MB) SOLID.cb7"
[[ -s "$cbz" && -s "$cb7" ]] && { echo "Already built: $out"; exit 0; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/a" "$work/b"
tar -xf "$src/Superworld Comics 001 (Komos, 1940).cbz" -C "$work/a"
tar -xf "$src/Adventure v069 n03 (pulp, 1929-01-15).cbr" -C "$work/b"

# Flatten into 0001.jpg… so the page order is unambiguous.
pages="$work/pages"; mkdir -p "$pages"
n=0
while IFS= read -r f; do
  n=$((n + 1)); ext="${f##*.}"
  printf -v name '%04d.%s' "$n" "$(tr 'A-Z' 'a-z' <<<"$ext")"
  mv "$f" "$pages/$name"
done < <(
  for d in "$work/a" "$work/b"; do
    find "$d" -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' \) ! -name '._*' ! -path '*/__MACOSX/*' | sort -V
  done
)

(cd "$pages" && rm -f "$cbz" && zip -q -0 "$cbz" ./*)
(cd "$pages" && rm -f "$cb7" && 7zz a -bd -ms=on -mx=5 "$cb7" ./* >/dev/null)
ls -l "$out"
echo "$n pages"
