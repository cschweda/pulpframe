<template>
  <UApp>
    <a href="#main" class="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded focus:bg-default focus:p-2">Skip to content</a>
    <header class="flex items-center gap-4 border-b border-default px-4 py-2">
      <NuxtLink to="/" class="font-bold tracking-wide">PulpFrame <span class="font-normal text-muted">· Phase 0 spike</span></NuxtLink>
    </header>
    <main id="main" tabindex="-1" class="focus:outline-none">
      <NuxtPage />
    </main>
  </UApp>
</template>
