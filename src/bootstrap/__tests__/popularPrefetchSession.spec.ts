import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { transitionAuthSessionScope } from '../../services/authSessionScope'

const mocks = vi.hoisted(() => ({
  setAuthenticated: vi.fn<(value: boolean) => void>(),
  scheduleTask: vi.fn<(task: () => unknown) => Promise<void>>(async () => {}),
  loadPopularPrefetch: vi.fn<() => Promise<void>>(async () => {}),
  prefetchPopularContent: vi.fn<
    (canStart: () => boolean) => Promise<{ prefetched: number; skipped: number }>
  >(async () => ({ prefetched: 1, skipped: 0 })),
}))

vi.mock('../../App.vue', () => ({ default: { render: () => null } }))
vi.mock('../../router', () => ({
  default: { install: vi.fn(), isReady: vi.fn(), onError: vi.fn() },
}))
vi.mock('../../i18n', () => ({ default: { install: vi.fn() }, preloadActiveLocale: vi.fn() }))
vi.mock('../../stores/settings', () => ({ useSettingsStore: () => ({ settings: {} }) }))
vi.mock('../../services/authSurface', async () => {
  const { ref } = await import('vue')
  const isAuthenticated = ref(false)
  mocks.setAuthenticated.mockImplementation((value) => (isAuthenticated.value = value))
  return { useAuthSurface: () => ({ isAuthenticated }), ensureAuthStoreLoaded: vi.fn() }
})
vi.mock('../../utils/modernAPIs', () => ({ scheduleTask: mocks.scheduleTask }))
vi.mock('../../utils/clientReporter', () => ({
  reportClientEvent: vi.fn(),
  reportClientError: vi.fn(),
}))
vi.mock('../../utils/prefetch', () => ({
  disposePrefetch: vi.fn(),
  prefetchCriticalRoutes: vi.fn(),
  setupHoverPrefetch: vi.fn(),
}))
vi.mock('../../utils/cache/smartPrefetch', async () => {
  await mocks.loadPopularPrefetch()
  return { prefetchPopularContent: mocks.prefetchPopularContent }
})

async function setSession(principal: string | null) {
  transitionAuthSessionScope(principal)
  mocks.setAuthenticated(Boolean(principal))
  await nextTick()
}

function triggerPopularPrefetch() {
  const firstNewTask = mocks.scheduleTask.mock.calls.length
  window.dispatchEvent(new Event('scroll'))
  const newTasks = mocks.scheduleTask.mock.calls.slice(firstNewTask)
  expect(newTasks).toHaveLength(1)
  return newTasks[0]![0]
}

afterEach(async () => {
  await setSession(null)
  vi.unstubAllEnvs()
  document.body.innerHTML = ''
})

it('drops old popular prefetches across same-account sign-ins, including a late import', async () => {
  document.body.innerHTML = '<div id="app-root"></div>'
  vi.stubEnv('VITE_ENABLE_DATA_PREFETCH', 'true')
  await import('../../main')

  await setSession('reader')
  const staleTimer = triggerPopularPrefetch()
  await setSession(null)
  await setSession('reader')
  await staleTimer()
  await vi.dynamicImportSettled()
  expect(mocks.loadPopularPrefetch).not.toHaveBeenCalled()

  const importStarted = Promise.withResolvers<void>()
  const releaseImport = Promise.withResolvers<void>()
  mocks.loadPopularPrefetch.mockImplementationOnce(() => {
    importStarted.resolve()
    return releaseImport.promise
  })
  const pending = triggerPopularPrefetch()()
  await importStarted.promise
  await setSession(null)
  await setSession('reader')
  releaseImport.resolve()
  await pending
  await vi.dynamicImportSettled()
  expect(mocks.prefetchPopularContent).not.toHaveBeenCalled()

  await triggerPopularPrefetch()()
  await vi.dynamicImportSettled()
  expect(mocks.prefetchPopularContent).toHaveBeenCalledExactlyOnceWith(expect.any(Function))
  const [canStart] = mocks.prefetchPopularContent.mock.calls[0]!
  expect(canStart()).toBe(true)
  await setSession(null)
  await setSession('reader')
  expect(canStart()).toBe(false)
})
