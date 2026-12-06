<script setup lang="ts">
const route = useRoute()
const cat = useCatalog()
const id = computed(() => String(route.params.id))
const lib = computed(() => cat.libraries.value.find(l => l.ref.id === id.value) ?? null)
useHead({ title: () => `${lib.value?.ref.name ?? 'Library'} · PulpFrame` })

// Shallow: thousands of rows that are replaced, never changed in place.
const issues = shallowRef<IssueCard[]>([])
async function load() {
  const s = cat.store()
  issues.value = s ? await queryIssues(s, 'i.library_id = ?', [id.value]) : []
}
watch([cat.version, id], load, { immediate: true })

// Comics removed from PulpFrame with the cover menu: counted, and brought back on request.
const hidden = ref(0)
watch([cat.version, id, () => cat.db.value], async () => { hidden.value = cat.store() ? await cat.hiddenCount(id.value) : 0 }, { immediate: true })

const scanningThis = computed(() => cat.scanning.value?.libraryId === id.value)
const lastScan = computed(() => cat.lastScan.value?.libraryId === id.value ? cat.lastScan.value.result : null)

// Rename
const renaming = ref(false)
const newName = ref('')
function startRename() {
  newName.value = lib.value?.ref.name ?? ''
  renaming.value = true
}
async function saveRename() {
  if (lib.value && newName.value.trim()) await cat.renameLibrary(lib.value.ref, newName.value)
  renaming.value = false
}

// Remove
const confirming = ref(false)
async function remove() {
  if (!lib.value) return
  await cat.removeLibrary(lib.value.ref)
  confirming.value = false
  await navigateTo('/')
}

const credits = ref<string[]>([])
watch(lib, async (l) => { credits.value = l ? await cat.credits(l.ref) : [] }, { immediate: true })

const lastScanned = computed(() => lib.value?.lastScannedAt ? new Date(lib.value.lastScannedAt).toLocaleString() : 'never')
</script>

<template>
  <AppPanel :title="lib?.ref.name ?? 'Library'">
    <template #actions>
      <template v-if="lib">
        <UButton
          icon="i-lucide-refresh-cw" color="neutral" variant="outline" :loading="scanningThis"
          :disabled="!!cat.scanning.value || lib.access !== 'granted'" @click="cat.scan(lib.ref)"
        >
          Rescan
        </UButton>
        <UButton icon="i-lucide-pencil" color="neutral" variant="ghost" @click="startRename">Rename</UButton>
        <UButton icon="i-lucide-trash-2" color="neutral" variant="ghost" @click="confirming = true">Remove</UButton>
      </template>
    </template>

    <div v-if="!lib && cat.db.value === 'owner'" class="py-12 text-center text-muted">This library isn't in PulpFrame any more.</div>
    <template v-else-if="lib">
      <h1 class="sr-only">{{ lib.ref.name }}</h1>
      <p class="mb-3 text-sm text-muted" data-testid="library-summary">
        {{ issues.length }} comics · last scanned {{ lastScanned }}
        <template v-if="hidden">
          · {{ hidden }} removed from PulpFrame
          <UButton
            variant="link" size="sm" class="p-0 align-baseline" :disabled="!!cat.scanning.value || lib.access !== 'granted'"
            data-testid="show-hidden" @click="cat.showHidden(lib.ref)"
          >
            Show {{ hidden === 1 ? 'it' : 'them' }} again
          </UButton>
        </template>
      </p>
      <UAlert
        v-if="lastScan?.failed.length" class="mb-4" color="warning" variant="subtle" icon="i-lucide-triangle-alert"
        :title="`${lastScan.failed.length} ${lastScan.failed.length === 1 ? 'file' : 'files'} couldn't be read`"
        data-testid="scan-failures"
      >
        <template #description>
          <ul class="mt-1 list-disc pl-5">
            <li v-for="f in lastScan.failed.slice(0, 10)" :key="f.relPath"><span class="font-mono">{{ f.relPath }}</span>: {{ f.error }}</li>
          </ul>
        </template>
      </UAlert>
      <p v-if="!issues.length && !scanningThis" class="py-12 text-center text-muted">No comics found in this folder yet.</p>
      <ComicBrowser v-if="issues.length" :issues="issues" :label="`Comics in ${lib.ref.name}`" />
      <footer v-if="credits.length" class="mt-8 border-t border-default pt-4 text-xs text-muted" data-testid="credits">
        <h2 class="mb-1 font-semibold">Credits</h2>
        <p v-for="c in credits" :key="c">{{ c }}</p>
      </footer>
    </template>

    <UModal v-model:open="renaming" title="Rename library">
      <template #body>
        <form id="rename-form" @submit.prevent="saveRename">
          <UFormField label="Name">
            <UInput v-model="newName" autofocus class="w-full" />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <UButton color="neutral" variant="ghost" @click="renaming = false">Cancel</UButton>
        <UButton type="submit" form="rename-form">Save</UButton>
      </template>
    </UModal>

    <UModal v-model:open="confirming" :title="`Remove “${lib?.ref.name}”?`" description="PulpFrame forgets this folder. Your comic files aren't touched, and your reading progress is kept in case you add the folder again.">
      <template #footer>
        <UButton color="neutral" variant="ghost" @click="confirming = false">Cancel</UButton>
        <UButton color="error" @click="remove">Remove library</UButton>
      </template>
    </UModal>
  </AppPanel>
</template>
