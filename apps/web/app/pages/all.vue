<script setup lang="ts">
useHead({ title: 'All comics · PulpFrame' })
const cat = useCatalog()
// Shallow: thousands of rows that are replaced, never changed in place.
const issues = shallowRef<IssueCard[]>([])
async function load() {
  const s = cat.store()
  issues.value = s ? await queryIssues(s) : []
}
watch(cat.version, load, { immediate: true })
const names = computed(() => new Map(cat.libraries.value.map(l => [l.ref.id, l.ref.name])))
</script>

<template>
  <AppPanel title="All comics">
    <h1 class="sr-only">All comics</h1>
    <ComicBrowser :issues="issues" label="All comics" :library-names="names" />
  </AppPanel>
</template>
