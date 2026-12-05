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
  // The static build has no server, so every icon must be in the client bundle.
  icon: { clientBundle: { scan: true } },
  // Keep every byte local: no font or icon CDN requests from the spike.
  fonts: { providers: { google: false, googleicons: false, bunny: false, fontshare: false, fontsource: false, adobe: false } },
})
