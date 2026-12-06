<script setup lang="ts">
const { removing, busy, confirmRemove } = useLibraryMenu()
</script>

<template>
  <UModal
    :open="!!removing" :title="`Remove “${removing?.name}”?`"
    description="PulpFrame forgets this library: its comics, covers and scan results. Your comic files aren't touched."
    @update:open="v => { if (!v && !busy) removing = null }"
  >
    <template #body>
      <p class="text-sm text-muted">Your reading progress is kept, in case you add the folder again. Add it back any time with <strong>Add a library…</strong></p>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="outline" autofocus :disabled="busy" @click="removing = null" />
        <UButton label="Remove library" color="error" icon="i-lucide-trash-2" :loading="busy" data-testid="library-remove-confirm" @click="confirmRemove" />
      </div>
    </template>
  </UModal>
</template>
