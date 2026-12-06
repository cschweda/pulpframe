<script setup lang="ts">
const { removing, busy, error, confirmRemove } = useLibraryMenu()
const cancel = ref<{ $el: HTMLElement } | null>(null)
// Focus Cancel, the safe choice, when the dialog opens (red/blue audit 2).
function focusCancel(e: Event) {
  e.preventDefault()
  cancel.value?.$el.focus()
}
</script>

<template>
  <UModal
    :open="!!removing"
    description="PulpFrame forgets this library: its comics, covers and scan results. Your comic files aren't touched."
    :content="{ onOpenAutoFocus: focusCancel }"
    @update:open="v => { if (!v && !busy) removing = null }"
  >
    <template #title>
      Remove “<bdi>{{ removing?.name }}</bdi>”?
    </template>
    <template #body>
      <p class="text-sm text-muted">Your reading progress is kept, in case you add the folder again. Add it back any time with <strong>Add a library…</strong></p>
      <p v-if="error" role="alert" class="mt-2 text-sm text-error" data-testid="library-remove-error">{{ error }}</p>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton ref="cancel" label="Cancel" color="neutral" variant="outline" :disabled="busy" data-testid="library-remove-cancel" @click="removing = null" />
        <UButton label="Remove library" color="error" icon="i-lucide-trash-2" :loading="busy" data-testid="library-remove-confirm" @click="confirmRemove" />
      </div>
    </template>
  </UModal>
</template>
