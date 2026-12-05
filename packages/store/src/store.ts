/**
 * Storage behind one interface (design.md §11): OpfsStore on the web,
 * TauriStore (native SQLite) in the desktop app. Same SQL, same migrations.
 */
export interface Store {
  exec(sql: string, params?: unknown[]): Promise<void>
  query<T>(sql: string, params?: unknown[]): Promise<T[]>
  /** Runs `fn` in one transaction: committed if it resolves, rolled back if it throws. */
  transaction<T>(fn: (tx: Store) => Promise<T>): Promise<T>
  /** The whole database as a SQLite file (design.md §12 backup). */
  exportBackup(): Promise<Blob>
  /**
   * One statement run for many rows in a single round trip, with one prepared
   * statement. Not in design.md §11's interface. In the Phase 0 benchmark it
   * was about 2.5x faster than one exec per row (0.012 vs 0.03 ms a row), so
   * it's a convenience for library scans rather than a necessity.
   */
  execMany(sql: string, rows: unknown[][]): Promise<void>
}
