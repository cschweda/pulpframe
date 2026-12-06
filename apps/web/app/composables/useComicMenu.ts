/**
 * The cover menu (right-click, the Menu key or Shift+F10 on a cover): open,
 * mark read or unread, remove from PulpFrame, delete the file. Deleting asks
 * first, in one dialog shared by every cover (ComicDeleteDialog in app.vue).
 */
import type { ContextMenuItem } from '@nuxt/ui'
import type { ComicRef } from './useCatalog'

const confirming = ref<ComicRef | null>(null)
const busy = ref(false)
const error = ref('')

export function useComicMenu() {
  const cat = useCatalog()

  function items(issue: IssueCard): ContextMenuItem[][] {
    const c: ComicRef = { id: issue.id, library_id: issue.library_id, rel_path: issue.rel_path, fingerprint: issue.fingerprint, name: issueName(issue) }
    const read = !!issue.finished
    const groups: ContextMenuItem[][] = [
      [{ type: 'label', label: c.name }],
      [
        { label: 'Open', icon: 'i-lucide-book-open', onSelect: () => navigateTo(`/read/${issue.id}`) },
        { label: read ? 'Mark as unread' : 'Mark as read', icon: read ? 'i-lucide-circle' : 'i-lucide-circle-check', disabled: !issue.fingerprint, onSelect: () => cat.setRead(c, !read) },
      ],
      [{ label: 'Remove from PulpFrame', icon: 'i-lucide-eye-off', description: 'The file stays on your disk', onSelect: () => cat.hideComic(c) }],
    ]
    if (cat.canDeleteFile(issue)) {
      groups.push([{ label: 'Delete file…', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => { error.value = ''; confirming.value = c } }])
    }
    return groups
  }

  async function confirmDelete() {
    const c = confirming.value
    if (!c) return
    busy.value = true
    error.value = ''
    try {
      if (await cat.deleteComicFile(c)) confirming.value = null
      else error.value = 'Nothing was deleted: permission to change the folder wasn’t given.'
    } catch (e) {
      error.value = `The file couldn’t be deleted: ${(e as Error).message}`
    } finally {
      busy.value = false
    }
  }

  return { items, confirming, busy, error, confirmDelete }
}
