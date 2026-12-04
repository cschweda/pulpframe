"""Render design/og-image.html to public/og-image.jpg (1200x630).

Usage (from the repo root):
    pip install playwright pillow && playwright install chromium
    python design/render-og.py
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image

root = Path(__file__).resolve().parent.parent
html = root / "design" / "og-image.html"
png = root / "design" / "og-image.png"
jpg = root / "public" / "og-image.jpg"

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1200, "height": 630})
    page.goto(html.as_uri())
    page.wait_for_timeout(800)  # let fonts load
    page.screenshot(path=str(png))
    browser.close()

Image.open(png).convert("RGB").save(jpg, quality=90, optimize=True)
png.unlink()
print(f"Wrote {jpg}")
