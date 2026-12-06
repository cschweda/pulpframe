#!/usr/bin/env node
/**
 * Serve the static build the way deploy/nginx.conf does: the same fallback to
 * 200.html for the app's routes, and the same headers. For checking a build
 * (and its Content Security Policy) before it goes to the droplet.
 *
 * Usage: node deploy/preview.mjs [dir] [port]   (default apps/web/.output/public, 3400)
 */
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'

const root = normalize(process.argv[2] ?? 'apps/web/.output/public')
const port = Number(process.argv[3] ?? 3400)
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.cbz': 'application/vnd.comicbook+zip', '.cb7': 'application/x-cb7', '.pdf': 'application/pdf',
  '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.txt': 'text/plain',
}
// The headers deploy/nginx.conf sends on every response.
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
}

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const file = join(root, normalize(path))
  if (!file.startsWith(root)) { res.writeHead(403).end(); return }
  // try_files $uri $uri/index.html /200.html
  const isFile = p => existsSync(p) && statSync(p).isFile()
  const found = [file, join(file, 'index.html')].find(isFile) ?? join(root, '200.html')
  res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[extname(found)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' })
  createReadStream(found).pipe(res)
}).listen(port, '0.0.0.0', () => console.log(`Serving ${root} on http://localhost:${port}`))
