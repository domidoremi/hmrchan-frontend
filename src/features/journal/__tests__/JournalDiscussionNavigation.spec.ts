import { DOMWrapper, flushPromises } from '@vue/test-utils'
import { createApp, h, reactive, type App } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resolveAuthRedirectTarget } from '@/utils/authRedirect'
import JournalPage from '../JournalPage.vue'
import JournalShell from '../JournalShell.vue'
import { installDialogMethods } from './journalDialogHost'
import { createJournalTestI18n } from './journalTestI18n'

const { get, post, ensureAccount } = vi.hoisted(() => ({
  get: vi.fn<(url: string) => Promise<unknown>>(),
  post: vi.fn(),
  ensureAccount: vi.fn(),
}))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  apiClient: { get, post },
}))
vi.mock('@/services/authSurface', () => ({ ensureAuthStoreLoaded: ensureAccount }))
vi.mock('@/stores', () => ({
  useAuthStore: () => auth,
  useFavoritesStore: () => ({ items: [] }),
  useToastStore: () => ({ toasts: [], addToast: vi.fn(), removeToast: vi.fn() }),
}))
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({
    settings: { appearancePreset: 'fluent-workspace' },
    setAnimationIntensity: vi.fn(),
  }),
}))
vi.mock('@/utils/modernAPIs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/modernAPIs')>()),
  createResizeObserver: () => null,
  createVisibilityObserver: () => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }),
}))
vi.mock('../runtime/viewport-motion.js', () => ({
  installViewportMotion: () => ({ refresh: vi.fn(), dispose: vi.fn() }),
}))
vi.mock('../runtime/motion.js', () => ({
  createMotionPreference: ({ changed }: { changed(value: string): void }) => {
    changed('reduced')
    return { set: vi.fn() }
  },
  motionTiming: {},
}))

const auth = reactive({ isAuthenticated: false, isInitialized: false })
const id = '019ab001-0000-7000-8000-000000000001'
const detail = '/community/discussions/' + id
const source = '/community?q=summer#threads'
const item = {
  uuid: id,
  title: 'Summer',
  content: 'The summer concert',
  category: 'sharing',
  user: { name: 'Author' },
  created_at: '2026-12-01T00:00:00Z',
}
let app: App | undefined

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  auth.isAuthenticated = false
  auth.isInitialized = false
  ensureAccount.mockReset().mockImplementation(async () => {
    auth.isInitialized = true
  })
  post.mockReset()
  get.mockReset().mockImplementation(async (url) => {
    const path = url.split('?')[0]
    if (path === '/discussions/search') return { items: [item], has_more: false }
    if (path === '/discussions/' + id) return item
    if (path === '/discussions/' + id + '/comments') return { items: [], has_more: false }
    throw new Error('Unexpected request: ' + url)
  })
})

afterEach(() => {
  app?.unmount()
  app = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

async function openDiscussion() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/community', name: 'community', component: JournalPage },
      { path: '/login', name: 'login', component: { template: '<div />' } },
      {
        path: '/community/discussions/:id',
        name: 'discussion-detail',
        component: { template: '<div />' },
      },
    ],
  })
  await router.push(source)
  const i18n = createJournalTestI18n('en')
  // The shell needs its own connected dialog during both navigation and teardown.
  app = createApp({ render: () => h(JournalShell, null, { default: () => h(RouterView) }) })
  app.use(router).use(i18n).mount(document.body)
  const page = new DOMWrapper(document.body)
  const { dialog } = installDialogMethods(page.get<HTMLDialogElement>('#app-dialog').element)
  await vi.dynamicImportSettled()
  await flushPromises()
  await page.get('.idol-thread-open').trigger('click')
  await flushPromises()
  expect(dialog.open).toBe(true)
  expect(page.get('#dialog-title').text()).toBe(item.title)
  return { router, i18n, dialog, wrapper: page }
}

it('lets an independent login to the same URL proceed after dismissing a pending sign-in', async () => {
  auth.isInitialized = true
  const { wrapper, router, dialog } = await openDiscussion()
  const target = router.resolve({ path: '/login', query: { redirect: detail } }).fullPath
  const pending = Promise.withResolvers<void>()
  const guard = vi.fn().mockReturnValueOnce(pending.promise)
  router.beforeEach(guard)
  wrapper.get<HTMLButtonElement>('#discussion-submit').element.click()
  await flushPromises()
  expect(guard).toHaveBeenCalledOnce()
  await wrapper.get('#app-dialog [data-close]').trigger('click')
  expect(dialog.open).toBe(false)
  try {
    await router.push(target)
    expect(router.currentRoute.value.fullPath).toBe(target)
  } finally {
    pending.resolve()
    await flushPromises()
  }
  expect(router.currentRoute.value.fullPath).toBe(target)
})

it('checks the draft once before leaving a real community dialog for the selected discussion login', async () => {
  const { router, dialog, wrapper } = await openDiscussion()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const input = wrapper.get<HTMLInputElement>('#comment-form input')
  await input.setValue('A draft to keep')
  const submit = wrapper.get<HTMLButtonElement>('#discussion-submit').element
  submit.click()
  await flushPromises()
  expect(confirm).toHaveBeenCalledOnce()
  expect(router.currentRoute.value.fullPath).toBe(source)
  expect(dialog.open).toBe(true)
  expect(input.element.value).toBe('A draft to keep')
  expect(document.activeElement).toBe(input.element)

  submit.click()
  await flushPromises()
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(dialog.open).toBe(false)
  expect(router.currentRoute.value).toMatchObject({ name: 'login', query: { redirect: detail } })
  expect(router.currentRoute.value.fullPath).toBe(
    router.resolve({ path: '/login', query: { redirect: detail } }).fullPath
  )
  expect(post).not.toHaveBeenCalled()
  const redirect = router.currentRoute.value.query['redirect']
  expect(typeof redirect).toBe('string')
  await router.replace(resolveAuthRedirectTarget(String(redirect)))
  expect(router.currentRoute.value).toMatchObject({ name: 'discussion-detail', fullPath: detail })
})
