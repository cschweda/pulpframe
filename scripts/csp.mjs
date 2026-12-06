#!/usr/bin/env node
/**
 * Add a Content Security Policy to every page of the static build (red/blue
 * audit, P6). The policy goes in a <meta> tag, first in <head>, so it holds on
 * any host. Nuxt's pages carry a few inline scripts (its config, the colour
 * mode, the import map); each is allowed by its SHA-256 hash, worked out here
 * after every build, so no other inline script can run.
 *
 * Usage: node scripts/csp.mjs [dir]   (default apps/web/.output/public)
 * Headers a <meta> can't carry (frame-ancestors) are set in deploy/nginx.conf.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2] ?? 'apps/web/.output/public'

function* htmlFiles(d) {
  for (const name of readdirSync(d)) {
    const p = join(d, name)
    if (statSync(p).isDirectory()) yield* htmlFiles(p)
    else if (name.endsWith('.html')) yield p
  }
}

const policy = (hashes, analytics) => [
  `default-src 'self'`,
  // The app's own scripts, its inline ones by hash, and WebAssembly (SQLite, libarchive, pdf.js).
  `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(' ')}${analytics ? ' https://plausible.io' : ''}`,
  `worker-src 'self' blob:`,
  // Nuxt UI and the colour mode set styles at run time.
  `style-src 'self' 'unsafe-inline'`,
  // Pages and covers are blob: URLs; PDF pages are drawn on canvases.
  `img-src 'self' blob: data:`,
  `font-src 'self' data:`,
  // Only this site: the demo library and the sample (and Plausible's page views, where
  // the page has it). Comics are read from disk, never fetched.
  `connect-src 'self' blob: data:${analytics ? ' https://plausible.io' : ''}`,
  `media-src 'self' blob:`,
  `manifest-src 'self'`,
  `object-src 'none'`,
  `base-uri 'self'`,
  `form-action 'self'`,
].join('; ')

let pages = 0
for (const file of htmlFiles(dir)) {
  let html = readFileSync(file, 'utf8')
  html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
  const hashes = new Set()
  // Inline scripts: no src attribute. JSON data blocks aren't run, so need no hash.
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (/type="application\/json"/.test(m[1])) continue
    hashes.add(`'sha256-${createHash('sha256').update(m[2], 'utf8').digest('base64')}'`)
  }
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy([...hashes], html.includes('https://plausible.io/'))}">`
  if (!/<head[^>]*>/.test(html)) throw new Error(`No <head> in ${file}`)
  html = html.replace(/<head[^>]*>/, h => `${h}${meta}`)
  writeFileSync(file, html)
  pages++
}
console.log(`CSP added to ${pages} pages in ${dir}`)
