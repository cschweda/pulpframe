import { existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// pdf.js's decoders (JPEG 2000, JBIG2), CMaps and standard fonts, served from
// /pdfjs/ by the app itself: no CDN. pdfjs-dist is a dependency of @pulpframe/archive.
const pdfjsDir = dirname(createRequire(new URL('../../packages/archive/package.json', import.meta.url)).resolve('pdfjs-dist/package.json'))

// Goal 7's public-domain test pages (scripts/extract-label-pages.sh; not committed) and their labels.
const panelPagesDir = fileURLToPath(new URL('../../fixtures/pages', import.meta.url))
const panelLabelsDir = fileURLToPath(new URL('../../packages/panels/fixtures/labels', import.meta.url))
const panelPages = existsSync(panelPagesDir) ? readdirSync(panelPagesDir).filter(f => /\.(jpe?g|png|webp)$/i.test(f)).sort() : []
const panelLabels = existsSync(panelLabelsDir) ? readdirSync(panelLabelsDir).filter(f => f.endsWith('.json')).sort() : []

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  ssr: false,
  modules: ['@nuxt/ui'],
  css: ['~/assets/css/main.css'],
  devtools: { enabled: false },
  typescript: { strict: true },
  app: {
    head: {
      htmlAttrs: { lang: 'en' },
      title: 'PulpFrame — Phase 0 spike',
    },
  },
  nitro: {
    publicAssets: [
      ...['wasm', 'cmaps', 'standard_fonts'].map(d => ({ dir: join(pdfjsDir, d), baseURL: `/pdfjs/${d}`, maxAge: 60 * 60 * 24 * 30 })),
      // Goal 6's colour-test files (synthetic, made by scripts/build-color-fixtures.py).
      { dir: fileURLToPath(new URL('../../fixtures/color', import.meta.url)), baseURL: '/color-test' },
      ...(panelPages.length ? [{ dir: panelPagesDir, baseURL: '/panel-test' }] : []),
      ...(panelLabels.length ? [{ dir: panelLabelsDir, baseURL: '/panel-labels' }] : []),
    ],
  },
  runtimeConfig: {
    public: { panelPages, panelLabels },
  },
  vite: {
    // SQLite-WASM finds sqlite3.wasm next to its own module (import.meta.url); pre-bundling would move it.
    optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  },
  // The static build has no server, so every icon must be in the client bundle.
  icon: { clientBundle: { scan: true } },
  // Keep every byte local: no font or icon CDN requests from the spike.
  fonts: { providers: { google: false, googleicons: false, bunny: false, fontshare: false, fontsource: false, adobe: false } },
})
