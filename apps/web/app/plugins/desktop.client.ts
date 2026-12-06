/** The desktop app (Phase 4): starts the self-test when the app was launched for one (PULPFRAME_SELFTEST). */
export default defineNuxtPlugin(() => {
  if (!isDesktop()) return
  const router = useRouter()
  void useDesktop().then(async (d) => {
    if (!d.info.selfTest) return
    void d.invoke('self_test_log', { line: 'starting' })
    const say = (line: string) => void d.invoke('self_test_log', { line })
    let beats = 0
    setInterval(() => say(`heartbeat ${++beats}`), 15_000)
    addEventListener('error', e => say(`error: ${e.message} ${e.filename}:${e.lineno}`))
    addEventListener('unhandledrejection', e => say(`rejection: ${(e.reason as Error)?.message ?? e.reason}`))
    const warn = console.warn, err = console.error
    console.warn = (...a: unknown[]) => { say(`warn: ${a.map(String).join(' ')}`); warn(...a) }
    console.error = (...a: unknown[]) => { say(`console.error: ${a.map(String).join(' ')}`); err(...a) }
    const { runSelfTest } = await import('~/utils/self-test')
    await router.isReady()
    await runSelfTest(d, router)
  })
})
