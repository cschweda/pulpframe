<script setup lang="ts">
definePageMeta({ layout: 'spike' })
const goals = [
  { n: '7a', title: 'Panel labelling tool', to: '/label', ready: true, note: 'Draw the correct panels for the detector test set.' },
  { n: '1', title: 'Folder access', to: '/library', ready: true, note: 'Pick a folder, keep the connection, list comics.' },
  { n: '2', title: 'Archive reading', to: '/archive', ready: true, note: 'CBZ, CBR, CB7 in a worker; solid archives; 300 MB benchmark.' },
  { n: '3', title: 'PDF pages', to: '/archive', ready: true, note: 'Embedded JPEG extraction, pdf.js fallback.' },
  { n: '6', title: 'Full-color display', to: '/color', ready: true, note: 'Original bytes through <img>, colour profiles.' },
  { n: '4', title: 'Local database', to: '/store', ready: true, note: 'SQLite-WASM in OPFS behind Store; single-tab lock.' },
  { n: '5', title: 'Fingerprinting', to: '/fingerprint', ready: true, note: 'Stable across renames; re-link after tagging.' },
  { n: '7b–d', title: 'Panel detector + scoring', to: '/panels', ready: true, note: 'Detector, scoring script, debug and guided views.' },
]
</script>

<template>
  <div class="mx-auto max-w-3xl p-6">
    <h1 class="mb-1 text-2xl font-bold">Phase 0 spike</h1>
    <p class="mb-6 text-muted">Each goal from <code>docs/kickoff-prompt.md</code>, in build order.</p>
    <ol class="space-y-2">
      <li v-for="g in goals" :key="g.n" class="flex items-start gap-3 rounded border border-default p-3">
        <span class="w-12 shrink-0 font-mono text-muted">{{ g.n }}</span>
        <div class="flex-1">
          <NuxtLink v-if="g.ready && g.to" :to="g.to" class="font-semibold text-primary underline">{{ g.title }}</NuxtLink>
          <span v-else class="font-semibold">{{ g.title }} <span class="text-sm font-normal text-muted">(not built yet)</span></span>
          <p class="text-sm text-muted">{{ g.note }}</p>
        </div>
      </li>
    </ol>
  </div>
</template>
