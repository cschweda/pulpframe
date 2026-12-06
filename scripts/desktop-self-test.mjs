#!/usr/bin/env node
/**
 * Run the desktop app's self-test (apps/web/app/utils/self-test.ts): make a
 * folder of test comics from the committed colour fixtures (one CBZ, one CB7,
 * one PDF, one folder of images, and files the scan must ignore), then start
 * the built app on it. Exits with the app's status.
 *
 *   node scripts/desktop-self-test.mjs [path/to/app/binary]
 *
 * The default binary is the release build from `pnpm --filter @pulpframe/desktop build`.
 */
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const exe = process.platform === 'win32' ? 'pulpframe.exe' : 'pulpframe'
const bin = resolve(process.argv[2] ?? join(root, 'apps/desktop/src-tauri/target/release', exe))
if (!existsSync(bin)) {
  console.error(`No app at ${bin}: build it first (pnpm --filter @pulpframe/desktop build).`)
  process.exit(2)
}

const color = join(root, 'fixtures/color')
const lib = mkdtempSync(join(tmpdir(), 'pulpframe-self-test-'))
mkdirSync(join(lib, 'Series One'))
copyFileSync(join(color, 'Color test.cbz'), join(lib, 'Series One', 'Series One 001.cbz'))
copyFileSync(join(color, 'Color test.cb7'), join(lib, 'Series One', 'Series One 002 #2 & 50%.cb7'))
copyFileSync(join(color, 'Color test.pdf'), join(lib, 'Pulp 1934.pdf'))
mkdirSync(join(lib, 'Scans', 'Loose Pages'), { recursive: true })
for (const p of ['01 untagged.jpg', '06 Display P3.jpg', '10 sRGB green.png']) copyFileSync(join(color, 'pages', p), join(lib, 'Scans', 'Loose Pages', p))
writeFileSync(join(lib, '._Pulp 1934.pdf'), 'macOS resource fork')
writeFileSync(join(lib, 'notes.txt'), 'not a comic')

console.log(`Self-test: ${bin}\n  on ${lib}`)
const report = join(lib, '..', `${lib.split(/[\\/]/).at(-1)}-report.txt`)
const child = spawn(bin, [], { env: { ...process.env, PULPFRAME_SELFTEST: lib, PULPFRAME_SELFTEST_REPORT: report }, stdio: ['ignore', 'ignore', 'inherit'] })
const timer = setTimeout(() => { console.error('Self-test timed out'); child.kill() }, 90_000)
child.on('exit', (code) => {
  clearTimeout(timer)
  const out = existsSync(report) ? readFileSync(report, 'utf8') : '(no report)\n'
  process.stdout.write(out)
  const passed = code === 0 && out.includes('PULPFRAME SELF-TEST PASSED')
  process.exit(passed ? 0 : 1)
})
