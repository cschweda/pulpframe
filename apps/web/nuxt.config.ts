import { execSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The status bar's version: the app's (the desktop app's tauri.conf.json is the one
// place it's set) and the commit it was built from, where git is there to ask.
const appVersion: string = JSON.parse(readFileSync(new URL('../desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8')).version
let commit = ''
try { commit = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch {}

// pdf.js's decoders (JPEG 2000, JBIG2), CMaps and standard fonts, served from
// /pdfjs/ by the app itself: no CDN. pdfjs-dist is a dependency of @pulpframe/archive.
const pdfjsDir = dirname(createRequire(new URL('../../packages/archive/package.json', import.meta.url)).resolve('pdfjs-dist/package.json'))

// Goal 7's public-domain test pages (scripts/extract-label-pages.sh; not committed) and their labels.
const panelPagesDir = fileURLToPath(new URL('../../fixtures/pages', import.meta.url))
const panelLabelsDir = fileURLToPath(new URL('../../packages/panels/fixtures/labels', import.meta.url))
const panelPages = existsSync(panelPagesDir) ? readdirSync(panelPagesDir).filter(f => /\.(jpe?g|png|webp)$/i.test(f)).sort() : []
// The demo library (scripts/build-demo.py; not committed), served at /demo/ in development.
const demoDir = fileURLToPath(new URL('../../fixtures/demo', import.meta.url))
// The sample comic (scripts/build-sample.sh; committed, 4 MB), served at /sample/ by
// every build, the desktop app's included: it works with no download and no network.
const sampleDir = fileURLToPath(new URL('../../samples', import.meta.url))
// The desktop app's build (Tauri runs `pnpm generate` with TAURI_ENV_* set): no
// service worker (the app is on disk already), and none of the development-only
// files (the 95 MB demo, test pages) in the bundle.
const desktop = !!process.env.TAURI_ENV_PLATFORM

// Privacy-friendly analytics for pulpframe.com: Plausible's snippet, loaded by a
// check of the address. Its reports carry the kind of page only (see the privacy page). scripts/csp.mjs lets plausible.io in for pages that use it.
const plausible = String.raw`if (location.hostname === 'pulpframe.com') {
  var s = document.createElement('script'); s.async = true; s.src = 'https://plausible.io/js/pa-_ckGgEvw0VSzSCebBtB-G.js'; document.head.appendChild(s);
  window.plausible=window.plausible||function(){(plausible.q=plausible.q||[]).push(arguments)},plausible.init=plausible.init||function(i){plausible.o=i||{}};
  /* Only the kind of page goes, from a fixed list: no searches, no comic or library IDs, nothing
     typed by hand (red/blue audit 2). Page views and time on page only: no link, download or form events. */
  plausible.init({ outboundLinks: false, fileDownloads: false, formSubmissions: false, transformRequest: function (p) {
    if (p.n !== 'pageview' && p.n !== 'engagement') return null
    var u = new URL(p.u), first = u.pathname.toLowerCase().split('/')[1] || ''
    var known = { '': '/', all: '/all', settings: '/settings', help: '/help', status: '/status', privacy: '/privacy', read: '/read/_ID_', libraries: '/libraries/_ID_' }
    p.u = u.origin + (known.hasOwnProperty(first) ? known[first] : '/other'); delete p.p; return p
  } })
}`
// "Try the demo" adds the demo library where it's built, and the sample comic
// elsewhere: in the desktop app, and in a fresh clone of the repo.
// PULPFRAME_DEMO_URL: the demo library is served from there instead, not from
// this build (pulpframe.com: /demo/, uploaded to the droplet, docs/deploy.md).
const hostedDemo = desktop ? '' : process.env.PULPFRAME_DEMO_URL ?? ''
const demoIsSample = !hostedDemo && (desktop || !existsSync(join(demoDir, 'manifest.json')))
const panelLabels = existsSync(panelLabelsDir) ? readdirSync(panelLabelsDir).filter(f => f.endsWith('.json')).sort() : []

/** Test pages' files and the demo library, served by the dev server and the web build. */
function devAssets() {
  return [
    // Goal 6's colour-test files (synthetic, made by scripts/build-color-fixtures.py).
    { dir: fileURLToPath(new URL('../../fixtures/color', import.meta.url)), baseURL: '/color-test' },
    ...(panelPages.length ? [{ dir: panelPagesDir, baseURL: '/panel-test' }] : []),
    ...(panelLabels.length ? [{ dir: panelLabelsDir, baseURL: '/panel-labels' }] : []),
    ...(existsSync(demoDir) ? [{ dir: demoDir, baseURL: '/demo' }] : []),
  ]
}

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  ssr: false,
  modules: [
    '@nuxt/ui',
    '@vite-pwa/nuxt',
    // Nuxt UI puts reka-ui in build.transpile, and Nuxt turns every transpiled
    // package into optimizeDeps.exclude, which beats vite.optimizeDeps.include
    // below. Transpiling only matters for server rendering (this app is ssr: false).
    (_options, nuxt) => {
      nuxt.hook('modules:done', () => {
        const t = nuxt.options.build.transpile
        for (let i = t.length - 1; i >= 0; i--) if (t[i] === 'reka-ui') t.splice(i, 1)
      })
    },
  ],
  css: ['~/assets/css/main.css'],
  devtools: { enabled: false },
  typescript: { strict: true },
  app: {
    head: {
      htmlAttrs: { lang: 'en' },
      title: 'PulpFrame',
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/icon.svg' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      ],
      meta: [{ name: 'theme-color', content: '#2b1d17' }],
      // Plausible (anonymous page views, no cookies) on pulpframe.com only: never in the
      // desktop app, on localhost, or on someone else's copy of PulpFrame.
      script: desktop ? [] : [{ innerHTML: plausible }],
    },
  },
  // Offline (Phase 3): a service worker keeps the built app, so PulpFrame opens
  // with no network. Comics are read from the reader's own disk and never cached
  // here; the demo library (/demo/) is left to the network.
  pwa: {
    disable: desktop,
    registerType: 'prompt',
    // SQLite, libarchive and pdf.js's worker are bigger than the 2 MB default.
    maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
    manifest: {
      name: 'PulpFrame',
      short_name: 'PulpFrame',
      description: 'Read your comics up close. Your files never leave your computer.',
      theme_color: '#2b1d17',
      background_color: '#2b1d17',
      display: 'standalone',
      start_url: '/',
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    generateSW: {
      globPatterns: ['**/*.{js,mjs,css,html,wasm,svg,png,webp}'],
      // Test pages' files, the demo, and pdf.js's decoders and fonts (cached when first used, below).
      globIgnores: ['demo/**', 'sample/**', 'color-test/**', 'panel-test/**', 'panel-labels/**', 'pdfjs/**'],
      navigateFallbackDenylist: [/^\/demo\//, /^\/sync\//, /^\/sample\//, /^\/pdfjs\//, /^\/color-test\//, /^\/panel-(test|labels)\//],
      runtimeCaching: [
        { urlPattern: /\/pdfjs\//, handler: 'CacheFirst', options: { cacheName: 'pdfjs', expiration: { maxEntries: 400 } } },
      ],
      cleanupOutdatedCaches: true,
    },
    client: { installPrompt: true },
    devOptions: { enabled: false },
  },
  nitro: {
    // The sync service (apps/sync) in development: `pnpm --filter @pulpframe/sync start`.
    devProxy: { '/sync/': { target: `http://127.0.0.1:${process.env.SYNC_PORT || 3920}/sync/`, changeOrigin: true } },
    publicAssets: [
      ...['wasm', 'cmaps', 'standard_fonts'].map(d => ({ dir: join(pdfjsDir, d), baseURL: `/pdfjs/${d}`, maxAge: 60 * 60 * 24 * 30 })),
      { dir: sampleDir, baseURL: '/sample' },
    ...desktop ? [] : devAssets(),
    ],
  },
  runtimeConfig: {
    // demoUrl: where the demo library is served; NUXT_PUBLIC_DEMO_URL points it at the droplet.
    // demoIsSample: it's the one sample comic, not the four-comic demo (the home page says which).
    // syncUrl: the sync service, when it isn't this site's /sync/ (the desktop app uses pulpframe.com's).
    public: { syncUrl: process.env.PULPFRAME_SYNC_URL ?? '', panelPages, panelLabels, demoUrl: demoIsSample ? '/sample/' : hostedDemo || '/demo/', demoIsSample, appVersion, commit },
  },
  vite: {
    // SQLite-WASM finds sqlite3.wasm next to its own module (import.meta.url); pre-bundling would move it.
    optimizeDeps: {
      exclude: ['@sqlite.org/sqlite-wasm'],
      // Pre-bundled, so a page load in development is a few requests, not ~600
      // separate reka-ui modules: bursts of those overflowed macOS's listen
      // queue (128) when several tests loaded pages at once, and the refused
      // script requests left pages blank.
      // @tauri-apps/api is imported only in the desktop app (lazily): found late, it made
      // Vite re-bundle mid-test and fail the pages already loading.
      include: ['reka-ui', 'libarchive-wasm', '@tauri-apps/api/core'],
    },
  },
  // The static build has no server, so every icon must be in the client bundle.
  icon: { clientBundle: { scan: true } },
  // Keep every byte local: no font or icon CDN requests from the spike.
  fonts: { providers: { google: false, googleicons: false, bunny: false, fontshare: false, fontsource: false, adobe: false } },
})
