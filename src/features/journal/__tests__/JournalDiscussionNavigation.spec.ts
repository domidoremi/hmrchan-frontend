import { DOMWrapper, flushPromises } from '@vue/test-utils'
import { createApp, h, reactive, type App } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resolveAuthRedirectTarget } from '@/utils/authRedirect'
import JournalPage from '../JournalPage.vue'
import JournalShell from '../JournalShell.vue'
import { registerDialogNavigation } from '../dialogNavigation'
import { installDialogMethods } from './journalDialogHost'
import { createJournalTestI18n } from './journalTestI18n'

const { get, post, ensureAccount, addToast } = vi.hoisted(() => ({
  get: vi.fn<(url: string) => Promise<unknown>>(),
  post: vi.fn(),
  ensureAccount: vi.fn(),
  addToast: vi.fn(),
}))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  apiClient: { get, post },
}))
vi.mock('@/services/authSurface', () => ({ ensureAuthStoreLoaded: ensureAccount }))
vi.mock('@/stores', () => ({
  useAuthStore: () => auth,
  useFavoritesStore: () => ({ items: [] }),
  useToastStore: () => ({ toasts: [], addToast, removeToast: vi.fn() }),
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
  installViewportMotion: () => ({ refresh: vi.fn(), suspend: vi.fn(), dispose: vi.fn() }),
}))
vi.mock('../runtime/motion.js', () => ({
  createMotionPreference: ({ changed }: { changed(value: string): void }) => {
    changed('reduced')
    return { set: vi.fn() }
  },
  motionTiming: {},
}))

const auth = reactive({
  isAuthenticated: false,
  isInitialized: false,
  user: undefined as { id: string } | undefined,
})
const draftKey = 'momichan:discussion-draft:v1:reader'
const id = '019ab001-0000-7000-8000-000000000001'
const detail = '/community/discussions/' + id
const source = '/community?q=summer#threads'
const reference = {
  post_id: '019ab002-0000-7000-8000-000000000002',
  title: 'Concert <Live> & Q&A',
  media_id: 'cover',
}
const postPath = '/post/' + reference.post_id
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
  auth.user = undefined
  ensureAccount.mockReset().mockImplementation(async () => {
    auth.isInitialized = true
  })
  post.mockReset()
  addToast.mockReset()
})

afterEach(() => {
  app?.unmount()
  app = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.removeItem(draftKey)
  document.body.innerHTML = ''
})

async function mountCommunity(
  listItem: typeof item & { referenced_post?: typeof reference } = item,
  loadDetail: () => unknown = () => listItem,
  beforeMount?: (router: ReturnType<typeof createRouter>) => void
) {
  get.mockReset().mockImplementation(async (url) => {
    const path = url.split('?')[0]
    if (path === '/discussions/search') return { items: [listItem], has_more: false }
    if (path === '/discussions/' + id) return loadDetail()
    if (path === '/discussions/' + id + '/comments') return { items: [], has_more: false }
    throw new Error('Unexpected request: ' + url)
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/community', name: 'community', component: JournalPage },
      { path: '/search', name: 'search', component: { template: '<div />' } },
      { path: '/login', name: 'login', component: { template: '<div />' } },
      { path: '/post/:id', name: 'post-detail', component: { template: '<div />' } },
      {
        path: '/community/discussions/:id',
        name: 'discussion-detail',
        component: { template: '<div />' },
      },
    ],
  })
  registerDialogNavigation(router)
  await router.push(source)
  beforeMount?.(router)
  const i18n = createJournalTestI18n('en')
  // The shell needs its own connected dialog during both navigation and teardown.
  app = createApp({ render: () => h(JournalShell, null, { default: () => h(RouterView) }) })
  app.use(router).use(i18n).mount(document.body)
  const page = new DOMWrapper(document.body)
  const { dialog } = installDialogMethods(page.get<HTMLDialogElement>('#app-dialog').element)
  await vi.dynamicImportSettled()
  await flushPromises()
  return { router, i18n, dialog, wrapper: page }
}

async function openDiscussion(...options: Parameters<typeof mountCommunity>) {
  const community = await mountCommunity(...options)
  const { wrapper: page, dialog } = community
  await page.get('.idol-thread-open').trigger('click')
  await flushPromises()
  expect(dialog.open).toBe(true)
  expect(page.get('#dialog-title').text()).toBe(item.title)
  return community
}

async function compose() {
  auth.user = { id: 'reader' }
  auth.isAuthenticated = true
  auth.isInitialized = true
  const community = await mountCommunity()
  await community.wrapper.get('.archive-community header button').trigger('click')
  await vi.dynamicImportSettled()
  await flushPromises()
  const body = community.wrapper.get<HTMLTextAreaElement>('#discussion-form textarea')
  await body.setValue('Unfinished reply to the concert news')
  body.element.focus()
  body.element.setSelectionRange(4, 8)
  return { ...community, body }
}

it.each(['conflict', 'replacement after save', 'storage failure'])(
  'keeps the editor and selection on the search shortcut after a draft %s',
  async (problem) => {
    const { body, wrapper, i18n, dialog } = await compose()
    const other = JSON.stringify({
      title: 'Other',
      content: 'Other draft',
      version: 1,
      savedAt: Date.now(),
    })
    const saved = problem === 'replacement after save'
    if (saved) {
      window.dispatchEvent(new Event('pagehide'))
      window.dispatchEvent(new Event('pageshow'))
    }
    const previous = JSON.parse(localStorage.getItem(draftKey) ?? 'null')
    expect(previous?.content).toBe(saved ? body.element.value : undefined)
    if (problem !== 'storage failure') localStorage.setItem(draftKey, other)
    else
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('Full', 'QuotaExceededError')
      })
    await body.trigger('keydown', { key: 'k', ctrlKey: true })
    await flushPromises()
    expect(wrapper.find('#global-search').exists()).toBe(false)
    expect(dialog.querySelector('textarea')).toBe(body.element)
    expect(document.activeElement).toBe(body.element)
    expect([body.element.selectionStart, body.element.selectionEnd]).toEqual([4, 8])
    expect(body.element.value).toBe('Unfinished reply to the concert news')
    expect(wrapper.get('.draft-status').text()).toBe(i18n.global.t('spatial.draftFailed'))
    expect(localStorage.getItem(draftKey)).toBe(problem === 'storage failure' ? null : other)
  }
)

it('retries saving on the search shortcut after storage recovers', async () => {
  const { wrapper, body } = await compose()
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new DOMException('Full', 'QuotaExceededError')
  })
  await body.trigger('keydown', { key: 'k', metaKey: true })
  await flushPromises()
  expect(wrapper.find('#global-search').exists()).toBe(false)
  await body.trigger('keydown', { key: 'k', metaKey: true })
  await flushPromises()
  expect(wrapper.find('#global-search').exists()).toBe(true)
  expect(JSON.parse(localStorage.getItem(draftKey)!)).toMatchObject({ content: body.element.value })
})

it('waits for composition to finish before accepting the search shortcut', async () => {
  const { wrapper, body, dialog } = await compose()
  await body.trigger('compositionstart')
  body.element.value = 'まだ入力中'
  await body.trigger('input', { isComposing: true })
  await body.trigger('keydown', { key: 'k', ctrlKey: true, isComposing: false })
  await flushPromises()
  expect(dialog.querySelector('textarea')).toBe(body.element)
  expect(document.activeElement).toBe(body.element)
  expect(body.element.value).toBe('まだ入力中')
  await body.trigger('compositionend')
  await body.trigger('keydown', { key: 'k', ctrlKey: true })
  await flushPromises()
  expect(wrapper.find('#global-search').exists()).toBe(true)
  expect(JSON.parse(localStorage.getItem(draftKey)!)).toMatchObject({ content: 'まだ入力中' })
})

it('restores the saved discussion draft after using the search shortcut and Back', async () => {
  const { wrapper, body } = await compose()
  const content = body.element.value
  await body.trigger('keydown', { key: 'k', metaKey: true })
  await flushPromises()
  expect(wrapper.find('#global-search').exists()).toBe(true)
  expect(JSON.parse(localStorage.getItem(draftKey)!)).toMatchObject({ content })
  await wrapper.get('#app-dialog [data-dialog-back]').trigger('click')
  await flushPromises()
  expect(wrapper.get<HTMLTextAreaElement>('#discussion-form textarea').element.value).toBe(content)
})

it('opens discovery from the header, including from results or when already there', async () => {
  const { wrapper, router, dialog } = await mountCommunity()
  const open = async () => {
    await wrapper.get('.header-actions [data-action="search"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-search-home]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/search')
    expect(dialog.open).toBe(false)
  }
  await open()
  await router.push('/search?q=summer&tab=authors')
  await open()
  await open()
})

async function pendingDiscovery(start = source, early = false) {
  const wait = Promise.withResolvers<void>()
  const guard = vi.fn().mockReturnValueOnce(wait.promise)
  const page = await mountCommunity(
    undefined,
    undefined,
    early ? (router) => router.beforeEach(guard) : undefined
  )
  if (start !== source) {
    await page.router.push(start)
    await flushPromises()
  }
  const open = async () => {
    await page.wrapper.get('.header-actions [data-action="search"]').trigger('click')
    await flushPromises()
  }
  await open()
  if (!early) page.router.beforeEach(guard)
  await page.wrapper.get('[data-search-home]').trigger('click')
  await flushPromises()
  expect(guard).toHaveBeenCalledOnce()
  return {
    ...page,
    open,
    finish: async () => {
      wait.resolve()
      await flushPromises()
    },
  }
}

it('does not navigate after closing quick search while discovery is loading', async () => {
  const { wrapper, dialog, router, finish } = await pendingDiscovery()
  await wrapper.get('#app-dialog [data-close]').trigger('click')
  await finish()
  expect(router.currentRoute.value.fullPath).toBe(source)
  expect(dialog.open).toBe(false)
  expect(addToast).not.toHaveBeenCalled()
})

it('cancels pending discovery at the start of the dialog closing animation', async () => {
  const { wrapper, dialog, router, finish } = await pendingDiscovery()
  // Full motion keeps the dialog open and its input connected until the fade completes.
  vi.spyOn(dialog, 'close').mockImplementationOnce(() => {})
  await wrapper.get('#app-dialog [data-close]').trigger('click')
  expect(dialog.open).toBe(true)
  expect(wrapper.get('#global-search').element.isConnected).toBe(true)
  await finish()
  expect(router.currentRoute.value.fullPath).toBe(source)
  expect(addToast).not.toHaveBeenCalled()
  dialog.close()
})

it.each([source, '/search?q=first&tab=authors'])(
  'does not dismiss a replacement quick search when discovery resolves from %s',
  async (start) => {
    const { wrapper, router, open, finish } = await pendingDiscovery(start)
    await wrapper.get('#app-dialog [data-close]').trigger('click')
    await open()
    await wrapper.get('#global-search').setValue('New query')
    await finish()
    expect(router.currentRoute.value.fullPath).toBe(start)
    expect(wrapper.get<HTMLInputElement>('#app-dialog[open] #global-search').element.value).toBe(
      'New query'
    )
    expect(addToast).not.toHaveBeenCalled()
  }
)

it('does not submit an outdated query after editing it on the results page', async () => {
  const start = '/search?q=first'
  const { wrapper, router, finish } = await pendingDiscovery(start)
  await wrapper.get('#global-search').setValue('Ocean')
  await finish()
  expect(router.currentRoute.value.fullPath).toBe(start)
  expect(addToast).not.toHaveBeenCalled()
  await wrapper.get('[data-search-all]').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/search?q=Ocean')
})

it('leaves unfinished IME input alone when a previous discovery navigation resolves', async () => {
  const { wrapper, router, finish } = await pendingDiscovery()
  const field = wrapper.get<HTMLInputElement>('#global-search')
  await field.trigger('compositionstart')
  await finish()
  expect(router.currentRoute.value.fullPath).toBe(source)
  expect(field.element.isConnected).toBe(true)
  expect(addToast).not.toHaveBeenCalled()
  field.element.value = '作者'
  await field.trigger('compositionend')
  await field.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual({ q: '作者' })
})

it('can submit a new query before a previous search navigation resolves', async () => {
  const { wrapper, router, finish } = await pendingDiscovery()
  const field = wrapper.get<HTMLInputElement>('#global-search')
  await field.setValue('Ocean')
  await field.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  try {
    expect(router.currentRoute.value.fullPath).toBe('/search?q=Ocean')
  } finally {
    await finish()
  }
  expect(router.currentRoute.value.fullPath).toBe('/search?q=Ocean')
  expect(addToast).not.toHaveBeenCalled()
})

it.each(['before', 'after'])(
  'allows a separate visit to the same URL when a guard registered %s the shell is waiting',
  async (timing) => {
    const { wrapper, router, finish } = await pendingDiscovery(source, timing === 'before')
    await wrapper.get('#app-dialog [data-close]').trigger('click')
    try {
      await router.push('/search')
      expect(router.currentRoute.value.fullPath).toBe('/search')
    } finally {
      await finish()
    }
    expect(router.currentRoute.value.fullPath).toBe('/search')
  }
)

it('allows a separate navigation that immediately supersedes a dismissed search', async () => {
  const { router, wrapper } = await mountCommunity()
  await wrapper.get('.header-actions [data-action="search"]').trigger('click')
  await flushPromises()
  wrapper.get<HTMLButtonElement>('[data-search-home]').element.click()
  wrapper.get<HTMLButtonElement>('#app-dialog [data-close]').element.click()
  await router.push('/search')
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/search')
})

it('does not prompt for a new reply after returning from pending search', async () => {
  const { wrapper, router } = await openDiscussion()
  const pending = Promise.withResolvers<void>()
  router.beforeEach(() => pending.promise)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  await wrapper.get('#comment-form input').trigger('keydown', { key: 'k', ctrlKey: true })
  await flushPromises()
  await wrapper.get('#global-search').setValue('Ocean')
  await wrapper.get('[data-search-all]').trigger('click')
  await flushPromises()
  await wrapper.get('[data-dialog-back]').trigger('click')
  await flushPromises()
  await wrapper.get('#comment-form input').setValue('New reply')
  pending.resolve()
  await flushPromises()
  expect(confirm).not.toHaveBeenCalled()
  expect(router.currentRoute.value.fullPath).toBe(source)
  expect(wrapper.get<HTMLInputElement>('#comment-form input').element.value).toBe('New reply')
})

it('keeps the reply and search dialog when leaving for discovery is declined', async () => {
  const { wrapper, router, dialog } = await openDiscussion()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const reply = wrapper.get<HTMLInputElement>('#comment-form input')
  await reply.setValue('A reply in progress')
  await reply.trigger('keydown', { key: 'k', ctrlKey: true })
  await flushPromises()
  await wrapper.get('[data-search-home]').trigger('click')
  await flushPromises()
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(router.currentRoute.value.fullPath).toBe(source)
  expect(dialog.open).toBe(true)
  expect(addToast).not.toHaveBeenCalled()
  await wrapper.get('[data-dialog-back]').trigger('click')
  await flushPromises()
  expect(wrapper.get<HTMLInputElement>('#comment-form input').element.value).toBe(
    'A reply in progress'
  )
})

it('keeps a reply on the search shortcut without asking to discard it', async () => {
  const { wrapper } = await openDiscussion()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const reply = wrapper.get<HTMLInputElement>('#comment-form input')
  await reply.setValue('A reply in progress')
  await reply.trigger('keydown', { key: 'k', ctrlKey: true })
  await flushPromises()
  expect(wrapper.find('#global-search').exists()).toBe(true)
  expect(confirm).not.toHaveBeenCalled()
  await wrapper.get('#app-dialog [data-dialog-back]').trigger('click')
  await flushPromises()
  expect(wrapper.get<HTMLInputElement>('#comment-form input').element.value).toBe(
    'A reply in progress'
  )
})

it.each([
  ['#discussion-details', detail],
  ['#discussion-reference', postPath],
])(
  'opens %s only after a single draft confirmation, without search or reply data',
  async (selector, path) => {
    const { router, dialog, wrapper } = await openDiscussion({
      ...item,
      referenced_post: reference,
    })
    const link = wrapper.get<HTMLAnchorElement>(selector)
    expect(link.attributes('href')).toBe(path)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const input = wrapper.get<HTMLInputElement>('#comment-form input')
    await input.setValue('Not ready yet')
    link.element.click()
    await flushPromises()
    expect(confirm).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.fullPath).toBe(source)
    expect(dialog.open).toBe(true)
    expect(input.element.value).toBe('Not ready yet')

    link.element.click()
    await flushPromises()
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(router.currentRoute.value.fullPath).toBe(path)
    expect(dialog.open).toBe(false)
    expect(post).not.toHaveBeenCalled()
  }
)

it('shows a newly hydrated reference as text and translates both links in place', async () => {
  const { i18n, wrapper } = await openDiscussion(item, () => ({
    ...item,
    is_closed: true,
    referenced_post: reference,
  }))
  const link = wrapper.get<HTMLAnchorElement>('#discussion-reference')
  expect(link.attributes('href')).toBe(postPath)
  expect(link.text()).toContain(reference.title)
  expect(link.find('live').exists()).toBe(false)
  expect(wrapper.find('#comment-form').exists()).toBe(false)
  link.element.focus()
  for (const locale of ['en', 'ja', 'zh-TW', 'zh-CN'] as const) {
    i18n.global.locale.value = locale
    await flushPromises()
    expect(wrapper.get('#discussion-details').text()).toBe(
      i18n.global.t('journal.community.openDiscussion')
    )
    expect(link.text()).toContain(i18n.global.t('community.referencedPost'))
    expect(link.text()).toContain(reference.title)
    expect(document.activeElement).toBe(link.element)
  }
})

it.each([null, { post_id: 'internal-only', title: 'Other' }])(
  'drops the outdated reference when the detail has no public target (%j)',
  async (replacement) => {
    const pending = Promise.withResolvers<unknown>()
    const { wrapper, router } = await openDiscussion(
      { ...item, referenced_post: reference },
      () => pending.promise
    )
    const ready = Promise.withResolvers<void>()
    router.beforeEach(() => ready.promise)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await wrapper.get('#comment-form input').setValue('Keep this draft')
    wrapper.get<HTMLAnchorElement>('#discussion-reference').element.click()
    await flushPromises()
    pending.resolve({ ...item, referenced_post: replacement })
    await flushPromises()
    expect(wrapper.find('#discussion-reference').exists()).toBe(false)
    ready.resolve()
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(source)
    expect(confirm).not.toHaveBeenCalled()
    expect(wrapper.get<HTMLInputElement>('#comment-form input').element.value).toBe(
      'Keep this draft'
    )
    expect(wrapper.get('#discussion-details').attributes('href')).toBe(detail)
  }
)

it('cancels an old link after another dialog and Back, even when the same discussion is visible again', async () => {
  const { wrapper, router, dialog } = await openDiscussion()
  const ready = Promise.withResolvers<void>()
  router.beforeEach(() => ready.promise)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  wrapper.get<HTMLAnchorElement>('#discussion-details').element.click()
  await flushPromises()
  await wrapper.get('.header-actions [data-action="search"]').trigger('click')
  await flushPromises()
  await wrapper.get('#app-dialog [data-dialog-back]').trigger('click')
  await flushPromises()
  await wrapper.get('#comment-form input').setValue('New draft')
  ready.resolve()
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe(source)
  expect(dialog.open).toBe(true)
  expect(wrapper.get('#dialog-title').text()).toBe(item.title)
  expect(wrapper.get<HTMLInputElement>('#comment-form input').element.value).toBe('New draft')
  expect(confirm).not.toHaveBeenCalled()
})

it.each(['#discussion-details', '#discussion-submit'])(
  'does not block an independent navigation to the same URL after dismissing %s',
  async (selector) => {
    auth.isInitialized = true
    const { wrapper, router, dialog } = await openDiscussion()
    const target =
      selector === '#discussion-submit'
        ? router.resolve({ path: '/login', query: { redirect: detail } }).fullPath
        : detail
    const pending = Promise.withResolvers<void>()
    const guard = vi.fn().mockReturnValueOnce(pending.promise)
    router.beforeEach(guard)
    wrapper.get<HTMLElement>(selector).element.click()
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
  }
)

it('preserves a focused reference and an ongoing navigation when hydration only changes its title', async () => {
  const pending = Promise.withResolvers<unknown>()
  const { wrapper, router, i18n } = await openDiscussion(
    { ...item, referenced_post: reference },
    () => pending.promise
  )
  const ready = Promise.withResolvers<void>()
  router.beforeEach(() => ready.promise)
  const link = wrapper.get<HTMLAnchorElement>('#discussion-reference').element
  link.focus()
  link.click()
  await flushPromises()
  pending.resolve({ ...item, referenced_post: { uuid: reference.post_id, title: '  ' } })
  await flushPromises()
  const loaded = wrapper.get('#discussion-reference')
  expect(link.isConnected).toBe(false)
  expect(loaded.text()).toContain(i18n.global.t('post.untitled'))
  expect(document.activeElement).toBe(loaded.element)
  ready.resolve()
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe(postPath)
})

it('leaves modified and non-primary clicks to the browser even with a draft', async () => {
  const { wrapper, router, dialog } = await openDiscussion({ ...item, referenced_post: reference })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  await wrapper.get('#comment-form input').setValue('Keep')
  for (const options of [
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
  ]) {
    const link = wrapper.get('#discussion-reference').element
    const event = new MouseEvent('click', { cancelable: true, bubbles: true, ...options })
    let intercepted = true
    window.addEventListener(
      'click',
      (event) => {
        intercepted = event.defaultPrevented
        event.preventDefault()
      },
      { once: true }
    )
    link.dispatchEvent(event)
    expect(intercepted).toBe(false)
  }
  await flushPromises()
  expect(confirm).not.toHaveBeenCalled()
  expect(router.currentRoute.value.fullPath).toBe(source)
  expect(dialog.open).toBe(true)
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
