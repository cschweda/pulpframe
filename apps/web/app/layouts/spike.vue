<template>
  <div>
    <header class="flex items-center gap-4 border-b border-default px-4 py-2">
      <NuxtLink to="/spike" class="font-bold tracking-wide">PulpFrame <span class="font-normal text-muted">· Phase 0 spike</span></NuxtLink>
      <NuxtLink to="/" class="ml-auto text-sm text-primary underline">Back to the app</NuxtLink>
    </header>
    <main id="main" tabindex="-1" class="focus:outline-none">
      <slot />
    </main>
  </div>
</template>
