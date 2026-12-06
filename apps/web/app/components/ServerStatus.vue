<script setup lang="ts">
/**
 * The status light in every page's top bar: is the sync service up? It asks
 * the service's health check (no user data in it) and links to /status.
 *
 * What an answer does and doesn't establish (as in file-accessibility-audit):
 *   200 with a verdict  → online, or degraded (the service names what's wrong)
 *   5xx, or no answer   → offline
 *   anything else       → checking: a 429 or a proxy's page proves nothing either way
 * Every 60 seconds while online; every 3 seconds, five times, after a failure.
 */
const status = useServerStatus()
const sync = useSync()
// The desktop app contacts pulpframe.com only once sync is on; the website asks its own server.
const active = computed(() => !isDesktop() || !!sync.code.value)
let watching = false
function follow(on: boolean) {
  if (on && !watching) status.watch()
  if (!on && watching) status.unwatch()
  watching = on
}
onMounted(() => watch(active, follow, { immediate: true }))
onBeforeUnmount(() => follow(false))

const look = computed(() => !active.value ? { dot: 'bg-muted', text: 'Sync off', label: 'Sync is off' } : ({
  ok: { dot: 'bg-success', text: 'Online', label: 'Sync service online' },
  degraded: { dot: 'bg-warning', text: 'Degraded', label: 'Sync service degraded' },
  down: { dot: 'bg-error', text: 'Offline', label: 'Sync service offline' },
  unknown: { dot: 'bg-muted', text: 'Checking', label: 'Checking the sync service' },
})[status.status.value])
const tip = computed(() => {
  if (!active.value) return 'Sync is off, so PulpFrame doesn’t contact the sync service.'
  const h = status.health.value
  if (status.status.value === 'down') return 'The sync service isn’t answering. Reading works anyway: only sync needs it.'
  if (!h) return 'Checking the sync service…'
  return [`Sync service ${h.version}, up ${h.uptime}`, ...h.degraded].join(' · ')
})
</script>

<template>
  <UTooltip :text="tip">
    <NuxtLink
      to="/status" class="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
      :aria-label="`${look.label}. Status page`" data-testid="server-status" :data-status="active ? status.status.value : 'off'"
    >
      <span class="relative flex size-2.5" aria-hidden="true">
        <span v-if="active && status.status.value === 'ok'" class="absolute inline-flex size-full rounded-full opacity-60 motion-safe:animate-ping" :class="look.dot" />
        <span class="relative inline-flex size-2.5 rounded-full" :class="look.dot" />
      </span>
      <span class="hidden sm:inline" aria-hidden="true">{{ look.text }}</span>
    </NuxtLink>
  </UTooltip>
</template>
