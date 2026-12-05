<script setup lang="ts">
const cat = useCatalog()
onMounted(() => { void cat.start() })
</script>

<template>
  <div class="h-dvh overflow-hidden">
    <slot />
    <p class="sr-only" role="status" aria-live="polite" data-testid="announce">{{ cat.announcement.value }}</p>
  </div>
</template>
