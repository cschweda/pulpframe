<script setup lang="ts">
const { confirming, busy, error, confirmDelete } = useComicMenu()
const cat = useCatalog()
const desktop = computed(() => cat.libraries.value.find(l => l.ref.id === confirming.value?.library_id)?.ref.kind === 'native')
</script>

<template>
  <UModal
    :open="!!confirming" title="Delete this comic’s file?"
    @update:open="v => { if (!v && !busy) confirming = null }"
  >
    <template #description>
      “<bdi>{{ confirming?.name }}</bdi>” will be deleted from your disk for good. It won’t go to the Trash or Recycle Bin, and this can’t be undone.
    </template>
    <template #body>
      <p class="text-sm text-muted break-all" data-testid="delete-path"><bdi>{{ confirming?.rel_path }}</bdi></p>
      <p v-if="desktop" class="mt-2 text-sm">The app asks once more before it deletes anything.</p>
      <p v-else class="mt-2 text-sm">Your browser may ask to let PulpFrame change this folder.</p>
      <p v-if="!error" class="mt-2 text-sm">To keep the file and just take it out of PulpFrame, choose <strong>Remove from PulpFrame</strong> instead.</p>
      <p v-if="error" role="alert" class="mt-2 text-sm text-error" data-testid="delete-error">{{ error }}</p>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="outline" autofocus :disabled="busy" @click="confirming = null" />
        <UButton label="Delete file" color="error" icon="i-lucide-trash-2" :loading="busy" data-testid="delete-confirm" @click="confirmDelete" />
      </div>
    </template>
  </UModal>
</template>
