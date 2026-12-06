/**
 * The library menu (right-click, the Menu key or Shift+F10 on a library in the
 * sidebar): open, rescan, remove. Removing asks first, in one dialog shared by
 * the sidebar and the library page (LibraryRemoveDialog in app.vue).
 */
import type { ContextMenuItem } from '@nuxt/ui'
import type { LibraryRef } from '@pulpframe/sources'

const removing = ref<LibraryRef | null>(null)
const busy = ref(false)

export function useLibraryMenu() {
  const cat = useCatalog()
  const router = useRouter()

  function items(id: string): ContextMenuItem[][] {
    const lib = cat.libraries.value.find(l => l.ref.id === id)
    if (!lib) return []
    return [
      [{ type: 'label', label: lib.ref.name }],
      [
        { label: 'Open', icon: 'i-lucide-folder-open', onSelect: () => navigateTo(`/libraries/${id}`) },
        {
          label: 'Rescan', icon: 'i-lucide-refresh-cw', description: 'Look for new, changed or deleted files',
          disabled: !!cat.scanning.value || lib.access !== 'granted', onSelect: () => { void cat.scan(lib.ref) },
        },
      ],
      [{ label: 'Remove library…', icon: 'i-lucide-trash-2', color: 'error', description: 'Your comic files stay on your disk', onSelect: () => { removing.value = lib.ref } }],
    ]
  }

  async function confirmRemove() {
    const ref = removing.value
    if (!ref) return
    busy.value = true
    try {
      await cat.removeLibrary(ref)
      removing.value = null
      if (router.currentRoute.value.path === `/libraries/${ref.id}`) await navigateTo('/')
    } finally {
      busy.value = false
    }
  }

  return { items, removing, busy, confirmRemove }
}
