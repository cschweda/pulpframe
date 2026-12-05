/**
 * Catalog operations shared by every Store (design.md §5).
 */
import type { Store } from './store'

/**
 * Move everything keyed by `oldFp` to `newFp` (the §5 fallback, after a
 * tagging tool rewrote the file) and remember the alias. Run inside a
 * transaction. If the new fingerprint already has data, the newer progress
 * wins, and an edited panel map beats a detected one.
 */
export async function relinkFingerprint(tx: Store, oldFp: string, newFp: string, at = new Date().toISOString()): Promise<void> {
  if (oldFp === newFp) return
  await tx.exec(`
    INSERT INTO progress (fingerprint, page_index, panel_index, mode, finished, updated_at)
    SELECT ?, page_index, panel_index, mode, finished, updated_at FROM progress WHERE fingerprint = ?
    ON CONFLICT (fingerprint) DO UPDATE SET
      page_index = excluded.page_index, panel_index = excluded.panel_index, mode = excluded.mode,
      finished = excluded.finished, updated_at = excluded.updated_at
    WHERE excluded.updated_at > progress.updated_at`, [newFp, oldFp])
  await tx.exec(`DELETE FROM progress WHERE fingerprint = ?`, [oldFp])
  await tx.exec(`
    INSERT INTO panel_map (fingerprint, page_index, page_name, panels_json, source, detector_version, updated_at)
    SELECT ?, page_index, page_name, panels_json, source, detector_version, updated_at FROM panel_map WHERE fingerprint = ?
    ON CONFLICT (fingerprint, page_index) DO UPDATE SET
      page_name = excluded.page_name, panels_json = excluded.panels_json, source = excluded.source,
      detector_version = excluded.detector_version, updated_at = excluded.updated_at
    WHERE (excluded.source = 'edited' AND panel_map.source = 'auto')
       OR (excluded.source = panel_map.source AND excluded.updated_at > panel_map.updated_at)`, [newFp, oldFp])
  await tx.exec(`DELETE FROM panel_map WHERE fingerprint = ?`, [oldFp])
  // Earlier aliases follow along, so lookups never need more than one hop.
  await tx.exec(`UPDATE fingerprint_alias SET fingerprint = ? WHERE fingerprint = ?`, [newFp, oldFp])
  await tx.exec(`DELETE FROM fingerprint_alias WHERE old_fingerprint = ?`, [newFp])
  await tx.exec(`INSERT OR REPLACE INTO fingerprint_alias (old_fingerprint, fingerprint, reason, linked_at) VALUES (?, ?, 'retagged', ?)`, [oldFp, newFp, at])
}

/** The fingerprint a file's data lives under now (itself, unless it was re-linked). */
export async function resolveFingerprint(store: Store, fp: string): Promise<string> {
  const rows = await store.query<{ fingerprint: string }>(`SELECT fingerprint FROM fingerprint_alias WHERE old_fingerprint = ?`, [fp])
  return rows[0]?.fingerprint ?? fp
}
