<script setup lang="ts">
defineProps<{ issues: IssueCard[], label: string }>()
</script>

<template>
  <ul class="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-x-3 gap-y-4" :aria-label="label" data-testid="cover-grid">
    <li v-for="i in issues" :key="i.id">
      <CoverCard :issue="i" />
    </li>
  </ul>
</template>
