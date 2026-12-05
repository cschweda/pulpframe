<script setup lang="ts">
/**
 * Offline support (Phase 3): says once when PulpFrame works offline, and offers
 * a new version when one is ready. The update waits for the reader: reloading
 * by itself could interrupt a page or an unsaved panel correction.
 */
const pwa = useNuxtApp().$pwa
const cat = useCatalog()

watch(() => pwa?.offlineReady, (ready) => {
  if (ready) cat.announce('PulpFrame is ready to work offline.')
}, { immediate: true })
</script>

<template>
  <div
    v-if="pwa?.needRefresh" role="region" aria-label="Update"
    class="fixed right-4 bottom-4 z-50 flex max-w-sm flex-wrap items-center gap-3 rounded-lg border border-default bg-default p-4 shadow-lg"
    data-testid="update-ready"
  >
    <p class="w-full">A new version of PulpFrame is ready.</p>
    <UButton @click="pwa.updateServiceWorker(true)">Reload now</UButton>
    <UButton color="neutral" variant="ghost" @click="pwa.cancelPrompt()">Later</UButton>
  </div>
</template>
