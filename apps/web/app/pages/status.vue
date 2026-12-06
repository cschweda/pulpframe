<script setup lang="ts">
/** The status page: the sync service's health, and this computer's sync. The top bar's light links here. */
useHead({ title: 'Status · PulpFrame' })
const server = useServerStatus()
const sync = useSync()
// The desktop app contacts pulpframe.com only once sync is on, or when asked to (Check again).
const auto = !isDesktop() || !!sync.code.value
onMounted(() => { if (auto) server.watch() })
onBeforeUnmount(() => { if (auto) server.unwatch() })

const verdict = computed(() => ({
  ok: 'Online',
  degraded: 'Online, with a problem',
  down: 'Not answering',
  unknown: 'Checking…',
})[server.status.value])
const time = (d: Date | null) => d ? d.toLocaleTimeString() : 'not yet'
const checking = ref(false)
async function check() {
  checking.value = true
  try { await server.refresh() } finally { checking.value = false }
}
</script>

<template>
  <AppPanel title="Status">
    <h1 class="sr-only">Status</h1>
    <div class="max-w-2xl space-y-10">
      <section aria-labelledby="service-heading" class="space-y-4">
        <h2 id="service-heading" class="text-lg font-semibold">Sync service</h2>
        <p class="text-sm text-muted">
          Reading never needs a server: your comics and progress stay on this computer. The sync service only matters if you’ve turned on sync in Settings.
        </p>
        <dl class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm break-words" data-testid="status-service">
          <dt class="text-muted">Status</dt>
          <dd class="font-medium" data-testid="status-verdict">{{ verdict }}</dd>
          <template v-if="server.health.value">
            <dt class="text-muted">Version</dt>
            <dd>{{ server.health.value.version }}</dd>
            <dt class="text-muted">Running for</dt>
            <dd>{{ server.health.value.uptime }}</dd>
            <template v-for="s in server.health.value.systems" :key="s.id">
              <dt class="text-muted">{{ s.label }}</dt>
              <dd class="flex items-center gap-2">
                <UIcon :name="s.ok === false ? 'i-lucide-circle-alert' : s.ok ? 'i-lucide-circle-check' : 'i-lucide-circle-help'" :class="s.ok === false ? 'text-error' : s.ok ? 'text-success' : 'text-muted'" class="size-4" aria-hidden="true" />
                {{ s.state }}
              </dd>
            </template>
          </template>
          <dt class="text-muted">Last checked</dt>
          <dd>{{ time(server.checkedAt.value) }}</dd>
        </dl>
        <UButton color="neutral" variant="outline" icon="i-lucide-refresh-cw" :loading="checking" @click="check">Check again</UButton>
      </section>

      <section aria-labelledby="mine-heading" class="space-y-4">
        <h2 id="mine-heading" class="text-lg font-semibold">This computer</h2>
        <dl class="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          <dt class="text-muted">Sync</dt>
          <dd data-testid="status-sync">
            <template v-if="sync.state.value === 'off'">Off. <NuxtLink to="/settings#sync-heading" class="text-primary underline">Turn it on in Settings</NuxtLink>.</template>
            <template v-else-if="sync.state.value === 'syncing'">Syncing…</template>
            <template v-else-if="sync.state.value === 'error'">Not working: {{ sync.error.value }}</template>
            <template v-else>On</template>
          </dd>
          <template v-if="sync.state.value !== 'off'">
            <dt class="text-muted">Last synced</dt>
            <dd>{{ time(sync.lastSync.value) }}</dd>
          </template>
        </dl>
      </section>
    </div>
  </AppPanel>
</template>
