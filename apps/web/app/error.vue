<script setup lang="ts">
/**
 * PulpFrame's own error page (an address with no page, mostly). It replaces
 * Nuxt's built-in one, whose inline "go back" script the Content Security
 * Policy blocks (red/blue audit 2).
 */
import type { NuxtError } from '#app'

const props = defineProps<{ error: NuxtError }>()
const missing = computed(() => props.error.statusCode === 404)
useHead({ title: () => `${missing.value ? 'Not found' : 'Something went wrong'} · PulpFrame` })
</script>

<template>
  <UApp>
    <main id="main" class="grid min-h-dvh place-items-center p-6 text-center">
      <div class="max-w-md">
        <img src="/icon.svg" alt="" width="48" height="48" class="mx-auto size-12">
        <h1 class="mt-4 text-2xl font-bold">{{ missing ? 'There’s no page here' : 'Something went wrong' }}</h1>
        <p class="mt-2 text-muted" data-testid="error-message">
          <template v-if="missing">The address may be mistyped, or the page has moved.</template>
          <template v-else>PulpFrame hit a problem ({{ error.statusCode }}). Your comics and progress are safe.</template>
        </p>
        <div class="mt-6 flex justify-center">
          <UButton icon="i-lucide-house" @click="clearError({ redirect: '/' })">PulpFrame home</UButton>
        </div>
      </div>
    </main>
  </UApp>
</template>
