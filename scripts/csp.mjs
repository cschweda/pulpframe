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
 *
 * The service worker (sw.js) lists each page it keeps for offline use with a
 * hash of the page as built, before the policy was added. The hashes are
 * updated here to the pages as served, so a change to the policy alone still
 * changes sw.js and reaches every browser that has the app (red/blue audit 2).
 *
 * Plausible (pulpframe.com's visitor counts) is let in by its one script and
 * its one reporting address only, not all of plausible.io (red/blue audit 2).
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { existsSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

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
  `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(' ')}${analytics ? ` ${analytics}` : ''}`,
  `worker-src 'self' blob:`,
  // Nuxt UI and the colour mode set styles at run time.
  `style-src 'self' 'unsafe-inline'`,
  // Pages and covers are blob: URLs; PDF pages are drawn on canvases.
  `img-src 'self' blob: data:`,
  `font-src 'self' data:`,
  // Only this site: the demo library and the sample (and Plausible's page views, where
  // the page has it). Comics are read from disk, never fetched.
  `connect-src 'self' blob: data:${analytics ? ' https://plausible.io/api/event' : ''}`,
  `media-src 'self' blob:`,
  `manifest-src 'self'`,
  `object-src 'none'`,
  `base-uri 'self'`,
  `form-action 'self'`,
].join('; ')

let pages = 0
const served = new Map()
for (const file of htmlFiles(dir)) {
  let html = readFileSync(file, 'utf8')
  html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
  const hashes = new Set()
  // Inline scripts: no src attribute. JSON data blocks aren't run, so need no hash.
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (/type="application\/json"/.test(m[1])) continue
    hashes.add(`'sha256-${createHash('sha256').update(m[2], 'utf8').digest('base64')}'`)
  }
  const plausibleScript = /https:\/\/plausible\.io\/js\/[\w.-]+\.js/.exec(html)?.[0] ?? ''
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy([...hashes], plausibleScript)}">`
  if (!/<head[^>]*>/.test(html)) throw new Error(`No <head> in ${file}`)
  html = html.replace(/<head[^>]*>/, h => `${h}${meta}`)
  writeFileSync(file, html)
  served.set(relative(dir, file).split(sep).join('/'), html)
  pages++
}

// The service worker's hashes of the pages, brought up to date.
const swPath = join(dir, 'sw.js')
let updated = 0
if (existsSync(swPath)) {
  let sw = readFileSync(swPath, 'utf8')
  for (const [rel, html] of served) {
    const url = rel === 'index.html' ? '/' : rel.replace(/\/index\.html$/, '').replace(/\.html$/, '')
    const md5 = createHash('md5').update(html, 'utf8').digest('hex')
    const entry = new RegExp(`(url:[\`"']${url.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}[\`"'],revision:[\`"'])[0-9a-f]+([\`"'])`)
    if (entry.test(sw)) { sw = sw.replace(entry, `$1${md5}$2`); updated++ }
  }
  writeFileSync(swPath, sw)
}
console.log(`CSP added to ${pages} pages in ${dir}${existsSync(swPath) ? `; ${updated} of them updated in sw.js` : ''}`)
