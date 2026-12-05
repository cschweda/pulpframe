#!/usr/bin/env bash
# Download the public-domain / Creative Commons test comics into fixtures/comics/
# and build the derived test archives (solid CB7, small CBZ). Safe to re-run:
# files that already exist are skipped.
#
# Usage (from the repo root):  bash scripts/fetch-fixtures.sh
# Needs: curl, zip, 7zz (brew install sevenzip)
# Sources and licenses: fixtures/comics/SOURCES.md
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
out="$root/fixtures/comics"
mkdir -p "$out"
command -v 7zz >/dev/null || { echo "7zz not found: brew install sevenzip" >&2; exit 1; }

fetch() { # fetch <url> <file name>
  local dest="$out/$2"
  if [[ -s "$dest" ]]; then echo "skip  $2"; return; fi
  echo "get   $2"
  curl -fL --retry 3 --progress-bar -o "$dest.part" "$1"
  mv "$dest.part" "$dest"
}

ia="https://archive.org/download"

# --- Internet Archive, Public Domain Mark 1.0 ---
fetch "$ia/pirates-comics-002/Pirates_Comics_002.cbr" \
  "Pirates Comics 002 (Hillman, 1950).cbr"
fetch "$ia/hillman-pirates-comics-001/Hillman___Pirates_Comics_001.cbz" \
  "Pirates Comics 001 (Hillman, 1950).cbz"
fetch "$ia/jumbo-comics-105-november-1947/Jumbo%20Comics%20105%20November%201947.cbr" \
  "Jumbo Comics 105 (Fiction House, 1947).cbr"
fetch "$ia/superworld-comics-001/Superworld%20Comics%20001%20%28Komos%20Publications%29%20%281940%29%20%28c2c%29%20%28Ambroise%20%27Dipthong%27%20Jones%2BMark%20Bowen%29%20FIXED.cbz" \
  "Superworld Comics 001 (Komos, 1940).cbz"
fetch "$ia/superworld-comics-001/Superworld%20Comics%20001%20%28Komos%20Publications%29%20%281940%29%20%28c2c%29%20%28Ambroise%20%27Dipthong%27%20Jones%2BMark%20Bowen%29%20FIXED.pdf" \
  "Superworld Comics 001 (Komos, 1940).pdf"
fetch "$ia/adventure-v-069-n-03-1929-01-15/Adventure%20v069%20n03%20%5B1929-01-15%5D.cbr" \
  "Adventure v069 n03 (pulp, 1929-01-15).cbr"

# --- Pepper&Carrot episode 1, CC-BY 4.0, David Revoy ---
pc="$out/.pepper-and-carrot-ep01"
mkdir -p "$pc"
for n in 00 01 02 03 04; do
  f="en_Pepper-and-Carrot_by-David-Revoy_E01P$n.jpg"
  [[ -s "$pc/$f" ]] || curl -fsSL --retry 3 -o "$pc/$f" \
    "https://www.peppercarrot.com/0_sources/ep01_Potion-of-Flight/hi-res/$f"
done
cbz="$out/Pepper and Carrot 01 (CC-BY, David Revoy).cbz"
[[ -s "$cbz" ]] || (cd "$pc" && zip -q -0 "$cbz" ./*.jpg && echo "built $(basename "$cbz")")

# --- Derived: SOLID 7z archives, built from the CBZs ---
# (Homebrew's 7-Zip lists RAR files but can't extract them; its RAR decoder is
#  left out, so the solid archives are built from ZIP-based comics.)
solid7z() { # solid7z <source cbz> <output cb7>
  local src="$out/$1" dest="$out/$2"
  if [[ -s "$dest" ]]; then echo "skip  $2"; return; fi
  local tmp; tmp="$(mktemp -d)"
  7zz x -bso0 -bsp0 -o"$tmp" "$src"
  (cd "$tmp" && 7zz a -bso0 -bsp0 -t7z -ms=on "$dest" .)
  rm -rf "$tmp"
  echo "built $2"
}
solid7z "Pirates Comics 001 (Hillman, 1950).cbz" "Pirates Comics 001 (Hillman, 1950) SOLID.cb7"
solid7z "Superworld Comics 001 (Komos, 1940).cbz" "Superworld Comics 001 (Komos, 1940) SOLID.cb7"

echo
echo "Solid-archive check (Solid = + means solid):"
set +o pipefail # grep -m1 closes the pipe early; that's not a failure here
for f in "$out"/*.cbr "$out"/*.cb7; do
  printf '  %-60s %s\n' "$(basename "$f")" "$(7zz l -slt "$f" 2>/dev/null | grep -m1 '^Solid')"
done
