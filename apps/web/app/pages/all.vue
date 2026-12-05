<script setup lang="ts">
useHead({ title: 'All comics · PulpFrame' })
const cat = useCatalog()
const issues = ref<IssueCard[]>([])
async function load() {
  const s = cat.store()
  issues.value = s ? await queryIssues(s) : []
}
watch(cat.version, load, { immediate: true })
</script>

<template>
  <AppPanel title="All comics">
    <h1 class="sr-only">All comics</h1>
    <p class="mb-3 text-sm text-muted" data-testid="count">{{ issues.length }} comics</p>
    <CoverGrid :issues="issues" label="All comics" />
  </AppPanel>
</template>
