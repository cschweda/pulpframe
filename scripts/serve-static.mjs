// Serves the static build (apps/web/.output/public) the way the droplet's Nginx
// will: files as they are, and 200.html for app routes with no file of their own.
// Used by the offline (PWA) tests. Usage: node scripts/serve-static.mjs [port]
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../apps/web/.output/public/', import.meta.url))
const port = Number(process.argv[2] ?? 3400)
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.pdf': 'application/pdf',
  '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf',
}

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)
  let file = normalize(join(root, path))
  if (!file.startsWith(root)) { res.writeHead(403).end(); return }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  if (!existsSync(file)) file = join(root, '200.html')
  res.writeHead(200, {
    'content-type': types[extname(file)] ?? 'application/octet-stream',
    // The service worker must always be checked for a new version.
    'cache-control': file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=0',
  })
  createReadStream(file).pipe(res)
}).listen(port, () => console.log(`Serving ${root} on http://localhost:${port}`))
