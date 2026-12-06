<script setup lang="ts">
useHead({ title: 'Home · PulpFrame' })
const cat = useCatalog()
const recent = ref<IssueCard[]>([])
const reading = ref<IssueCard[]>([])
const next = ref<IssueCard[]>([])
const unread = ref(0)

async function load() {
  const s = cat.store()
  if (!s) return
  ;[recent.value, reading.value] = await Promise.all([
    queryIssues(s, '1', [], 'i.added_at DESC, i.id DESC', 12),
    // Started, not finished, most recently read first.
    queryIssues(s, 'p.page_index > 0 AND p.finished = 0', [], 'p.updated_at DESC', 12),
  ])
  next.value = await upNext(s)
  unread.value = (await s.query<{ n: number }>(`SELECT count(*) AS n FROM issue i LEFT JOIN progress p ON p.fingerprint = i.fingerprint WHERE p.fingerprint IS NULL OR (p.page_index = 0 AND p.finished = 0)`))[0]?.n ?? 0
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

/** The demo is the four-comic demo library, or the one sample comic (the desktop app, a fresh clone). */
const demoIsSample = !!useRuntimeConfig().public.demoIsSample

const demoError = ref('')
const addingDemo = ref(false)
async function tryDemo() {
  addingDemo.value = true
  demoError.value = ''
  try {
    const ref = await cat.addDemo()
    await navigateTo(`/libraries/${ref.id}`)
  } catch (e) {
    demoError.value = navigator.onLine ? `The demo library isn't available right now (${(e as Error).message}).` : 'The demo library needs a network connection. Your own libraries work offline.'
  } finally {
    addingDemo.value = false
  }
}
</script>

<template>
  <AppPanel title="Home">
    <div v-if="cat.db.value === 'owner' && !cat.libraries.value.length" class="mx-auto max-w-xl py-10 text-center" data-testid="empty-home">
      <img
        src="/welcome-1200.webp" srcset="/welcome-720.webp 720w, /welcome-1200.webp 1200w" sizes="(min-width: 768px) 672px, 92vw"
        width="1200" height="630" data-testid="welcome-image"
        alt="PulpFrame, a comic book library and reader: page by page, up close. Reads CBZ, CBR, CB7 and PDF in full color. Free and open source; your files never leave your computer."
        class="mx-auto w-full max-w-2xl rounded-xl shadow-lg ring-1 ring-default md:-mx-12 md:w-[calc(100%+6rem)] md:max-w-none"
      >
      <h1 class="mt-8 text-2xl font-bold">Read your comics up close</h1>
      <p class="mt-2 text-muted">
        Pick the one folder that holds your comics, such as <span class="font-mono">comics/</span>: everything in its subfolders
        is included, however many there are (CBZ, CBR, CB7, PDF or folders of images). PulpFrame reads them where they are:
        nothing is uploaded, and your files are never changed.
      </p>
      <div class="mt-6 flex flex-wrap justify-center gap-3">
        <UButton size="lg" icon="i-lucide-folder-plus" :loading="adding" @click="add">Add a library…</UButton>
        <UButton size="lg" color="neutral" variant="outline" icon="i-lucide-sparkles" :loading="addingDemo" data-testid="try-demo" @click="tryDemo">Try the demo</UButton>
      </div>
      <p v-if="demoIsSample" class="mt-3 text-sm text-muted">The demo is a public-domain comic from 1950 that comes with PulpFrame: the cover and first story of <i>Pirates Comics</i> 1.</p>
      <p v-else class="mt-3 text-sm text-muted">The demo is four public-domain comics from 1940 to 1950, downloaded as you read them.</p>
      <p v-if="cat.folderMode() === 'session'" class="mt-3 text-sm text-muted" data-testid="session-note">
        This browser can't keep a folder connected, so you pick it again on each visit. Your progress is kept.
        Chrome and Edge remember the folder.
      </p>
      <p v-if="demoError" role="alert" class="mt-3 text-sm text-error">{{ demoError }}</p>
    </div>
    <template v-else>
      <h1 class="sr-only">Home</h1>
      <section v-if="reading.length" aria-labelledby="reading-heading" class="mb-8">
        <h2 id="reading-heading" class="mb-3 text-lg font-semibold">Continue reading</h2>
        <CoverGrid :issues="reading" label="Continue reading" />
      </section>
      <section v-if="next.length" aria-labelledby="next-heading" class="mb-8">
        <h2 id="next-heading" class="mb-3 text-lg font-semibold">Up next</h2>
        <CoverGrid :issues="next" label="Up next" />
      </section>
      <section v-if="recent.length" aria-labelledby="recent-heading" class="mb-8">
        <h2 id="recent-heading" class="mb-3 text-lg font-semibold">Recently added</h2>
        <CoverGrid :issues="recent" label="Recently added" />
      </section>
      <p v-if="unread" class="text-sm">
        <NuxtLink to="/all?show=unread&group=none" class="text-primary underline" data-testid="unread-link">{{ unread }} unread {{ unread === 1 ? 'comic' : 'comics' }}</NuxtLink>
      </p>
    </template>
  </AppPanel>
</template>
