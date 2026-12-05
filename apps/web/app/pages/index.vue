<script setup lang="ts">
useHead({ title: 'Home · PulpFrame' })
const cat = useCatalog()
const recent = ref<IssueCard[]>([])

async function load() {
  const s = cat.store()
  recent.value = s ? await queryIssues(s, '1', [], 'i.added_at DESC, i.id DESC', 24) : []
}
watch(cat.version, load, { immediate: true })

const adding = ref(false)
async function add() {
  adding.value = true
  try {
    const ref = await cat.addLibrary()
    if (ref) await navigateTo(`/libraries/${ref.id}`)
  } finally {
    adding.value = false
  }
}
</script>

<template>
  <AppPanel title="Home">
    <div v-if="cat.db.value === 'owner' && !cat.libraries.value.length" class="mx-auto max-w-xl py-16 text-center" data-testid="empty-home">
      <UIcon name="i-lucide-book-open" class="mx-auto size-12 text-primary" />
      <h1 class="mt-4 text-2xl font-bold">Read your comics, frame by frame</h1>
      <p class="mt-2 text-muted">
        Pick a folder of comics (CBZ, CBR, CB7, PDF or folders of images). PulpFrame reads it where it is:
        nothing is uploaded, and your files are never changed.
      </p>
      <UButton class="mt-6" size="lg" icon="i-lucide-folder-plus" :loading="adding" @click="add">Add a library…</UButton>
    </div>
    <template v-else>
      <h1 class="sr-only">Home</h1>
      <section v-if="recent.length" aria-labelledby="recent-heading">
        <h2 id="recent-heading" class="mb-3 text-lg font-semibold">Recently added</h2>
        <CoverGrid :issues="recent" label="Recently added" />
      </section>
    </template>
  </AppPanel>
</template>
