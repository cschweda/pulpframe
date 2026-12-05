<script setup lang="ts">
/**
 * Offline support (Phase 3): says once when PulpFrame works offline, and offers
 * a new version when one is ready. The update waits for the reader: reloading
 * by itself could interrupt a page or an unsaved panel correction. Shown in the
 * notices under each page's title, never over the content (WCAG 2.4.11).
 */
const pwa = useNuxtApp().$pwa
const cat = useCatalog()

watch(() => pwa?.offlineReady, (ready) => {
  if (ready) cat.announce('PulpFrame is ready to work offline.')
}, { immediate: true })
</script>

<template>
  <div v-if="pwa?.needRefresh" class="flex flex-wrap items-center gap-3 border-b border-default bg-elevated px-4 py-3" data-testid="update-ready">
    <UIcon name="i-lucide-sparkles" class="size-5" />
    <p class="flex-1">A new version of PulpFrame is ready.</p>
    <UButton @click="pwa.updateServiceWorker(true)">Reload now</UButton>
    <UButton color="neutral" variant="ghost" @click="pwa.cancelPrompt()">Later</UButton>
  </div>
</template>
