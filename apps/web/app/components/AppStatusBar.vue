<script setup lang="ts">
/** The bar along the bottom of every app page: the version it's running, the changelog, and the code. */
const REPO = 'https://github.com/cschweda/pulpframe'
const { appVersion, commit } = useRuntimeConfig().public as { appVersion: string, commit: string }
</script>

<template>
  <footer class="flex h-8 shrink-0 items-center gap-4 border-t border-default px-4 text-xs text-muted" data-testid="status-bar">
    <span data-testid="app-version">
      PulpFrame {{ appVersion }}<template v-if="commit"> · <a :href="`${REPO}/commit/${commit}`" class="font-mono hover:text-default hover:underline" :aria-label="`Built from commit ${commit} (GitHub)`">{{ commit }}</a></template>
    </span>
    <span class="flex-1" />
    <a :href="`${REPO}/blob/main/CHANGELOG.md`" class="inline-flex items-center gap-1 hover:text-default hover:underline" data-testid="changelog-link">
      <UIcon name="i-lucide-scroll-text" class="size-3.5" aria-hidden="true" />Changelog
    </a>
    <a :href="REPO" class="inline-flex items-center gap-1 hover:text-default hover:underline" data-testid="github-link">
      <UIcon name="i-lucide-github" class="size-3.5" aria-hidden="true" />GitHub
    </a>
  </footer>
</template>
