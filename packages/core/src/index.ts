/** Natural sort ("page 2" before "page 10"), the order used for pages and files everywhere. */
export const naturalCompare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare
export * from './fingerprint'
export * from './metadata'
export * from './range-file'
export * from './scan'
