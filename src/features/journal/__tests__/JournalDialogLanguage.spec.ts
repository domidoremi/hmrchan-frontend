import { defineComponent, h, nextTick, reactive, shallowRef } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { getMediaStreamUrl } from '@/utils/mediaOptimizer'
import { createJournalRuntime, type JournalRuntime } from '../runtime'
import { useJournalDialogs } from '../useJournalDialogs'
import { useJournalSaveScope } from '../context'
import { journalFavoriteFeedback } from '../feedback'
import type { JournalPost } from '../models'
import { createJournalTestI18n, type JournalTestLocale } from './journalTestI18n'

const mocks = vi.hoisted(() => ({
  route: { path: '/explore', fullPath: '/explore', query: {} },
  auth: { user: { id: 'owner' }, isAuthenticated: true },
  favorites: {
    items: [] as { post_id: string }[],
    getFavoriteStatus: vi.fn(),
    addFavorite: vi.fn(),
    removeFavoriteByPostId: vi.fn(),
    restoreFavorite: vi.fn(),
  },
  ensureAccount: vi.fn(),
  getPost: vi.fn(),
  unlikePost: vi.fn(),
  listPosts: vi.fn(),
  searchPosts: vi.fn(),
  searchAuthors: vi.fn(),
  getAuthor: vi.fn(),
  listAuthorPosts: vi.fn(),
  routerPush: vi.fn(),
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => mocks.favorites,
}))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => mocks.route,
  useRouter: () => ({
    push: mocks.routerPush,
    resolve: () => ({ fullPath: '/search' }),
  }),
}))
vi.mock('@/services/authSurface', () => ({ ensureAuthStoreLoaded: mocks.ensureAccount }))
vi.mock('@/api/postService', () => ({
  postService: {
    getPost: mocks.getPost,
    listPosts: mocks.listPosts,
    unlikePost: mocks.unlikePost,
  },
}))
vi.mock('@/api/searchService', () => ({
  searchService: { searchPosts: mocks.searchPosts, searchAuthors: mocks.searchAuthors },
}))
vi.mock('@/api/authorService', () => ({
  authorService: { getAuthor: mocks.getAuthor, listAuthorPosts: mocks.listAuthorPosts },
}))
vi.mock('../models', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../models')>()),
  postModel: (post: JournalPost) => post,
  platforms: { x: 'X' },
}))
vi.mock('@/utils/modernAPIs', () => ({
  createVisibilityObserver: () => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }),
}))
vi.mock('../runtime/viewport-motion.js', () => ({
  installViewportMotion: () => ({ refresh: vi.fn(), dispose: vi.fn() }),
}))
vi.mock('../runtime/layout-motion.js', () => ({
  createLayoutMotion: () => ({ layout: vi.fn(), cancel: vi.fn() }),
}))
vi.mock('../runtime/motion.js', () => ({
  createMotionPreference: ({ changed }: { changed(value: string): void }) => {
    changed('reduced')
    return { set: vi.fn() }
  },
  motionTiming: {},
}))

const id = '019ab001-0000-7000-8000-000000000001'
const favoriteId = '019ab001-0000-7000-8000-000000000002'
const post = (title = '作者原題「夏」'): JournalPost => ({
  id,
  title,
  text: '作者正文 <&>',
  image: '/preview.webp',
  author: '作者原名',
  authorId: null,
  avatar: '/avatar.webp',
  time: '原時間',
  likes: null,
  platform: 'x',
  type: '作者原分類',
  tags: ['原标签'],
})
let runtime: JournalRuntime
let wrapper: VueWrapper
let dialogs: ReturnType<typeof useJournalDialogs>
let i18n: ReturnType<typeof createJournalTestI18n>
let dialog: HTMLDialogElement
let originalDocumentLanguage = ''
const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
async function language(locale: JournalTestLocale) {
  document.documentElement.lang = locale
  i18n.global.locale.value = locale
  await nextTick()
  runtime.refreshLocalizedControls()
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-11T12:00:00Z'))
  originalDocumentLanguage = document.documentElement.lang
  document.documentElement.lang = 'en'
  mocks.route = reactive({ path: '/explore', fullPath: '/explore', query: {} })
  mocks.auth = reactive({ user: { id: 'owner' }, isAuthenticated: true })
  mocks.favorites.items = []
  mocks.favorites.getFavoriteStatus.mockReset().mockResolvedValue(false)
  mocks.favorites.addFavorite.mockResolvedValue({ success: true })
  mocks.favorites.removeFavoriteByPostId.mockResolvedValue({ success: true })
  mocks.favorites.restoreFavorite.mockReset().mockResolvedValue({ success: true })
  mocks.ensureAccount.mockResolvedValue(undefined)
  mocks.routerPush.mockReset().mockResolvedValue(undefined)
  mocks.getPost.mockReset().mockResolvedValue({
    ...post(),
    media_files: [
      { id: 'one', file_type: 'image/jpeg' },
      { id: 'two', file_type: 'image/png' },
    ],
  })
  mocks.listPosts.mockResolvedValue({ items: [post()], has_more: false })
  mocks.searchPosts.mockResolvedValue({ items: [post()], has_more: false })
  mocks.searchAuthors.mockReset()
  mocks.getAuthor.mockReset().mockResolvedValue({ id, avatar_url: '/author.webp', post_count: 3 })
  mocks.listAuthorPosts.mockReset().mockResolvedValue({ items: [post()] })
  document.body.innerHTML =
    '<main id="main-content"></main><dialog id="app-dialog"><div class="dialog-head"><button data-close>Close</button></div><div id="dialog-content"></div></dialog><div id="toast"></div>'
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  })
  document.querySelector<HTMLElement>('#dialog-content')!.getAnimations = () => []
  dialog = document.querySelector<HTMLDialogElement>('#app-dialog')!
  dialog.showModal = vi.fn(() => {
    dialog.open = true
  })
  dialog.close = () => {
    dialog.open = false
    dialog.dispatchEvent(new Event('close'))
  }
  i18n = createJournalTestI18n('en')
  runtime = createJournalRuntime(vi.fn(), {
    translate: (key, named) => i18n.global.t(key, named ?? {}),
  })
  vi.spyOn(runtime.UI, 'toast').mockImplementation(() => undefined)
  wrapper = mount(
    defineComponent({
      setup() {
        dialogs = useJournalDialogs(
          shallowRef(runtime),
          useJournalSaveScope(() => mocks.auth.user?.id)
        )
        return () => h('div')
      },
    }),
    { global: { plugins: [i18n] } }
  )
})
afterEach(() => {
  wrapper.unmount()
  runtime.dispose()
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.documentElement.lang = originalDocumentLanguage
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  document.body.innerHTML = ''
})

async function failedSearch(query = 'keyboard retry') {
  mocks.searchPosts.mockRejectedValueOnce(new Error('offline'))
  dialogs.openSearch(query)
  await flushPromises()
  return {
    input: document.querySelector<HTMLInputElement>('#global-search')!,
    retry: document.querySelector<HTMLButtonElement>('[data-search-retry]')!,
    close: document.querySelector<HTMLButtonElement>('[data-close]')!,
  }
}

function holdSearch() {
  let resolve!: (value: { items: JournalPost[]; has_more: boolean }) => void
  let reject!: (reason: Error) => void
  mocks.searchPosts.mockReturnValueOnce(
    new Promise((complete, fail) => {
      resolve = complete
      reject = fail
    })
  )
  return { resolve, reject }
}

describe('complete search from quick preview', () => {
  const field = () => document.querySelector<HTMLInputElement>('#global-search')!
  const submit = () => document.querySelector<HTMLButtonElement>('[data-search-all]')!
  const home = () => document.querySelector<HTMLButtonElement>('[data-search-home]')!
  const enter = (options: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
      ...options,
    })
    field().dispatchEvent(event)
    return event
  }

  it('can open search history before the recent preview settles, without searching for spaces', async () => {
    const recent = Promise.withResolvers<{ items: JournalPost[]; has_more: boolean }>()
    mocks.listPosts.mockReturnValueOnce(recent.promise)
    dialogs.openSearch('   ')
    expect(home().hidden).toBe(false)
    expect(submit().hidden).toBe(true)
    expect(home().textContent).toBe(i18n.global.t('journal.search.historyAndDiscover'))
    home().click()
    await flushPromises()
    expect(mocks.routerPush).toHaveBeenCalledExactlyOnceWith({ name: 'search' })
    expect(mocks.searchPosts).not.toHaveBeenCalled()
    expect(dialog.open).toBe(false)
    recent.resolve({ items: [post()], has_more: false })
    await flushPromises()
    expect(dialog.open).toBe(false)
  })

  it('updates the discovery action in place on account restoration and language changes', async () => {
    Object.assign(mocks.auth, { user: null, isAuthenticated: false })
    dialogs.openSearch()
    await flushPromises()
    const button = home()
    button.focus()
    for (const locale of ['ja', 'zh-CN', 'zh-TW', 'en'] as const) {
      await language(locale)
      expect(button.textContent).toBe(i18n.global.t('journal.search.openPage'))
    }
    Object.assign(mocks.auth, { user: { id: 'reader' }, isAuthenticated: true })
    await nextTick()
    expect(button.textContent).toBe(i18n.global.t('journal.search.historyAndDiscover'))
    for (const locale of ['zh-TW', 'zh-CN', 'ja', 'en'] as const) {
      await language(locale)
      expect(button.textContent).toBe(i18n.global.t('journal.search.historyAndDiscover'))
      expect(document.activeElement).toBe(button)
    }
  })

  it('only offers the action matching the committed input, including after clearing it', async () => {
    dialogs.openSearch()
    await flushPromises()
    field().dispatchEvent(new CompositionEvent('compositionstart'))
    home().click()
    expect(mocks.routerPush).not.toHaveBeenCalled()
    field().value = 'ねこ'
    field().dispatchEvent(new CompositionEvent('compositionend'))
    expect(home().hidden).toBe(true)
    expect(submit().hidden).toBe(false)
    home().click()
    expect(mocks.routerPush).not.toHaveBeenCalled()
    field().value = ''
    field().dispatchEvent(new Event('input'))
    expect(home().hidden).toBe(false)
    expect(submit().hidden).toBe(true)
    expect(document.activeElement).toBe(field())
    enter()
    submit().click()
    expect(mocks.routerPush).not.toHaveBeenCalled()
    home().click()
    await flushPromises()
    expect(mocks.routerPush).toHaveBeenCalledExactlyOnceWith({ name: 'search' })
  })

  it('deduplicates opening discovery and keeps it retryable after a navigation error', async () => {
    const pending = Promise.withResolvers<unknown>()
    mocks.routerPush.mockReturnValueOnce(pending.promise)
    dialogs.openSearch()
    await flushPromises()
    home().focus()
    home().click()
    home().click()
    expect(mocks.routerPush).toHaveBeenCalledOnce()
    expect(home().getAttribute('aria-busy')).toBe('true')
    pending.reject(new Error('offline'))
    await flushPromises()
    expect(runtime.UI.toast).toHaveBeenCalledTimes(1)
    expect(dialog.open).toBe(true)
    expect(document.activeElement).toBe(home())
    expect(home().hasAttribute('aria-busy')).toBe(false)
    home().click()
    await flushPromises()
    expect(mocks.routerPush).toHaveBeenCalledTimes(2)
    expect(dialog.open).toBe(false)
  })

  it('ignores a failed discovery navigation after the dialog has been replaced', async () => {
    const pending = Promise.withResolvers<unknown>()
    mocks.routerPush.mockReturnValueOnce(pending.promise)
    dialogs.openSearch()
    home().click()
    dialogs.openSearch('replacement')
    pending.reject(new Error('Late failure'))
    await flushPromises()
    expect(dialog.open).toBe(true)
    expect(field().value).toBe('replacement')
    expect(submit().disabled).toBe(false)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it('opens the complete results without waiting for a preview response', async () => {
    const pending = holdSearch()
    dialogs.openSearch('  summer & sky #中文  ')
    expect(submit().disabled).toBe(false)
    submit().click()
    await flushPromises()
    expect(mocks.routerPush).toHaveBeenCalledExactlyOnceWith({
      name: 'search',
      query: { q: 'summer & sky #中文' },
    })
    expect(dialog.open).toBe(false)
    pending.resolve({ items: [post()], has_more: true })
    await flushPromises()
    expect(dialog.open).toBe(false)
  })

  it('submits the current text with Enter before the quick-preview debounce', async () => {
    dialogs.openSearch()
    await flushPromises()
    field().value = '  fresh  query  '
    field().dispatchEvent(new Event('input', { bubbles: true }))
    expect(enter().defaultPrevented).toBe(true)
    await flushPromises()
    expect(mocks.routerPush).toHaveBeenCalledExactlyOnceWith({
      name: 'search',
      query: { q: 'fresh  query' },
    })
    expect(mocks.searchPosts).not.toHaveBeenCalled()
  })

  it.each(['explicit', 'inferred'] as const)(
    'waits for %s IME composition to finish',
    async (mode) => {
      dialogs.openSearch()
      await flushPromises()
      if (mode === 'explicit') field().dispatchEvent(new CompositionEvent('compositionstart'))
      field().value = '作者'
      field().dispatchEvent(
        new InputEvent('input', { bubbles: true, isComposing: mode === 'inferred' })
      )
      enter()
      submit().click()
      expect(submit().disabled).toBe(true)
      expect(mocks.routerPush).not.toHaveBeenCalled()
      field().dispatchEvent(new CompositionEvent('compositionend'))
      expect(submit().disabled).toBe(false)
      enter()
      await flushPromises()
      expect(mocks.routerPush).toHaveBeenCalledExactlyOnceWith({
        name: 'search',
        query: { q: '作者' },
      })
    }
  )

  it.each([
    { isComposing: true },
    { keyCode: 229 },
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { shiftKey: true },
  ])('ignores an Enter reserved by the keyboard: %j', async (options) => {
    dialogs.openSearch('query')
    await flushPromises()
    expect(enter(options).defaultPrevented).toBe(false)
    expect(mocks.routerPush).not.toHaveBeenCalled()
    expect(dialog.open).toBe(true)
  })

  it('keeps empty or whitespace-only text in discovery', async () => {
    dialogs.openSearch('   ')
    expect(submit().disabled).toBe(true)
    enter()
    await flushPromises()
    expect(mocks.routerPush).not.toHaveBeenCalled()
    expect(dialog.open).toBe(true)
    expect(dialog.querySelector('.results-count')?.textContent).toBe(
      i18n.global.t('journal.search.recent')
    )
    dialogs.openSearch()
    await flushPromises()
    expect(mocks.listPosts).toHaveBeenCalledOnce()
    expect(mocks.searchPosts).not.toHaveBeenCalled()
  })

  it.each(['rejection', 'unrecognized failure'] as const)(
    'keeps the input retryable after navigation %s',
    async (failure) => {
      dialogs.openSearch('retained query')
      await flushPromises()
      if (failure === 'rejection') mocks.routerPush.mockRejectedValueOnce(new Error('offline'))
      else mocks.routerPush.mockResolvedValueOnce({ type: 4 })
      submit().click()
      await flushPromises()
      expect(dialog.open).toBe(true)
      expect(field().value).toBe('retained query')
      expect(submit().disabled).toBe(false)
      expect(runtime.UI.toast).toHaveBeenCalledTimes(1)
      enter()
      await flushPromises()
      expect(mocks.routerPush).toHaveBeenCalledTimes(2)
      expect(dialog.open).toBe(false)
    }
  )

  it('does not report a delayed navigation failure in a replacement dialog', async () => {
    const pending = Promise.withResolvers<unknown>()
    mocks.routerPush.mockReturnValueOnce(pending.promise)
    dialogs.openSearch('previous query')
    await flushPromises()
    enter()
    enter()
    expect(mocks.routerPush).toHaveBeenCalledOnce()
    expect(submit().disabled).toBe(true)
    dialogs.openSearch('replacement')
    pending.reject(new Error('late failure'))
    await flushPromises()
    expect(field().value).toBe('replacement')
    expect(dialog.open).toBe(true)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it.each(['en', 'ja', 'zh-CN', 'zh-TW'] as const)(
    'updates the complete-search action in %s without replacing the field',
    async (locale) => {
      dialogs.openSearch('query')
      const input = field()
      const button = submit()
      await language(locale)
      expect(submit()).toBe(button)
      expect(button.textContent).toBe(i18n.global.t('journal.search.allResults'))
      expect(field()).toBe(input)
      expect(field().value).toBe('query')
    }
  )
})

describe('search result focus handoff', () => {
  it.each([
    { outcome: 'results', selector: '.search-result', fail: false },
    { outcome: 'another error', selector: '[data-search-retry]', fail: true },
  ])('keeps retry focus in the search field through $outcome', async ({ selector, fail }) => {
    const { input, retry } = await failedSearch()
    const pending = holdSearch()
    const content = document.querySelector<HTMLElement>('#dialog-content')!
    content.scrollTop = 138
    retry.focus()
    expect(document.activeElement).toBe(retry)

    retry.click()
    expect(document.activeElement).toBe(input)
    expect(retry.isConnected).toBe(false)
    expect(content.scrollTop).toBe(138)
    expect(mocks.searchPosts.mock.calls[1]![0].q).toBe('keyboard retry')
    await language('ja')
    expect(document.activeElement).toBe(input)

    if (fail) pending.reject(new Error('still offline'))
    else pending.resolve({ items: [post()], has_more: false })
    await flushPromises()
    expect(document.querySelector(selector)).not.toBeNull()
    expect(document.querySelector('#global-search')).toBe(input)
    expect(input.value).toBe('keyboard retry')
    expect(document.activeElement).toBe(input)
  })

  it.each([false, true])(
    'keeps focus on Close when a retried search completes (failure: %s)',
    async (fail) => {
      const { input, retry, close } = await failedSearch()
      const pending = holdSearch()
      retry.focus()
      retry.click()
      expect(document.activeElement).toBe(input)
      close.focus()

      if (fail) pending.reject(new Error('still offline'))
      else pending.resolve({ items: [post()], has_more: false })
      await flushPromises()
      expect(document.activeElement).toBe(close)
      expect(document.querySelector('#global-search')).toBe(input)
    }
  )

  it('does not take focus for a retry activated away from its result region', async () => {
    const { retry, close } = await failedSearch()
    const pending = holdSearch()
    close.focus()
    retry.click()
    expect(document.activeElement).toBe(close)
    pending.resolve({ items: [post()], has_more: false })
    await flushPromises()
    expect(document.activeElement).toBe(close)
  })

  it('hands a focused result back to the field when restoring a cached search', async () => {
    dialogs.openSearch('cached query')
    await flushPromises()
    const input = document.querySelector<HTMLInputElement>('#global-search')!
    mocks.searchPosts.mockResolvedValueOnce({ items: [post('Other result')], has_more: false })
    input.value = 'other query'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => {
      expect(document.querySelector('.search-result')?.textContent).toContain('Other result')
    })
    const result = document.querySelector<HTMLButtonElement>('.search-result')!
    result.focus()
    expect(document.activeElement).toBe(result)
    input.value = 'cached query'
    input.dispatchEvent(new Event('input', { bubbles: true }))

    await vi.waitFor(() => {
      expect(result.isConnected).toBe(false)
    })
    expect(document.activeElement).toBe(input)
    await vi.waitFor(() => {
      expect(document.querySelector('.search-result')?.textContent).toContain(post().title)
    })
    expect(document.activeElement).toBe(input)
    expect(mocks.searchPosts).toHaveBeenCalledTimes(2)
  })

  it('does not restore search focus after a pending retry dialog is closed', async () => {
    const { input, retry, close } = await failedSearch()
    const pending = holdSearch()
    retry.focus()
    retry.click()
    expect(document.activeElement).toBe(input)
    const signal = mocks.searchPosts.mock.calls[1]![1].signal as AbortSignal
    close.focus()
    runtime.UI.closeDialog(true)
    expect(signal.aborted).toBe(true)
    pending.resolve({ items: [post()], has_more: false })
    await flushPromises()
    expect(dialog.open).toBe(false)
    expect(document.querySelector('.search-result')).toBeNull()
    expect(document.activeElement).not.toBe(input)
  })
})

describe('cached search results', () => {
  it.each([
    { state: 'all results have been evicted', pageCount: 120, selected: [0] },
    { state: 'some results remain in the article cache', pageCount: 117, selected: [3, 0] },
  ])(
    'opens cached results after $state without searching again',
    async ({ pageCount, selected }) => {
      const cached = Array.from({ length: 6 }, (_, index) => ({
        ...post(`Cached result ${index + 1}`),
        id: `019ab001-0000-7000-8000-${(index + 1).toString(16).padStart(12, '0')}`,
      }))
      mocks.searchPosts.mockResolvedValueOnce({ items: cached, has_more: false })
      mocks.getPost.mockImplementation(async (postId: string) => {
        const preview = cached.find((value) => value.id === postId)!
        return { ...preview, title: `Full ${preview.title}` }
      })
      dialogs.openSearch('cached result group')
      await flushPromises()
      runtime.UI.closeDialog(true)
      dialogs.remember(
        Array.from({ length: pageCount }, (_, index) => ({
          ...post(`Page result ${index + 1}`),
          id: `019ab001-0000-7000-8000-${(index + 100).toString(16).padStart(12, '0')}`,
        }))
      )

      for (const [opened, index] of selected.entries()) {
        const preview = cached[index]!
        dialogs.openSearch('cached result group')
        await flushPromises()
        expect(mocks.searchPosts).toHaveBeenCalledOnce()
        expect(
          [...document.querySelectorAll<HTMLButtonElement>('#search-results .search-result')].map(
            (button) => button.dataset['dialogPost']
          )
        ).toEqual(cached.map((value) => value.id))

        document.querySelector<HTMLButtonElement>(`[data-dialog-post="${preview.id}"]`)!.click()
        await flushPromises()
        expect(mocks.getPost).toHaveBeenNthCalledWith(opened + 1, preview.id, {
          signal: expect.any(AbortSignal),
          skipErrorToast: true,
        })
        expect(dialog.classList.contains('detail-dialog')).toBe(true)
        expect(document.querySelector('#dialog-title')!.textContent).toBe(`Full ${preview.title}`)
        expect(mocks.searchPosts).toHaveBeenCalledOnce()
      }
    }
  )
})

describe('independent author preview requests', () => {
  const profile = { id, display_name: 'Live author', post_count: 12 }
  const recent = { ...post('Latest update'), authorId: id }
  const heading = () => dialog.querySelector('.profile-summary #dialog-title')?.textContent
  const row = () => dialog.querySelector<HTMLButtonElement>('.search-results .search-result')!

  it('shows the profile before recent posts settle and retries only the failed list', async () => {
    const pending = Promise.withResolvers<{ items: JournalPost[] }>()
    dialogs.remember([{ ...post('Cached update'), id: favoriteId, authorId: id }])
    mocks.getAuthor.mockResolvedValueOnce(profile)
    mocks.listAuthorPosts.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({
      items: [recent],
    })
    const opening = dialogs.openAuthor(id, 'Preview')
    await flushPromises()
    expect(heading()).toBe(profile.display_name)
    expect(row().textContent).toContain('Cached update')

    pending.reject(new Error('Posts unavailable'))
    await opening
    await flushPromises()
    expect(heading()).toBe(profile.display_name)
    expect(row().textContent).toContain('Cached update')
    dialog.querySelector<HTMLButtonElement>('.search-results .home-resource-state button')!.click()
    await flushPromises()

    expect(mocks.getAuthor).toHaveBeenCalledOnce()
    expect(mocks.listAuthorPosts).toHaveBeenCalledTimes(2)
    expect(dialog.querySelector('.search-results .home-resource-state')).toBeNull()
    expect(dialog.querySelectorAll('.search-result')).toHaveLength(1)
    expect(row().textContent).toContain(recent.title)
  })

  it('still opens a cached post when the recent list fails', async () => {
    const cached = { ...post('Cached update'), id: favoriteId, authorId: id }
    dialogs.remember([cached])
    mocks.listAuthorPosts.mockRejectedValueOnce(new Error('Posts unavailable'))
    mocks.getPost.mockResolvedValueOnce(cached)
    await dialogs.openAuthor(id, 'Preview')
    row().click()
    await flushPromises()
    expect(mocks.getPost).toHaveBeenCalledExactlyOnceWith(cached.id, expect.any(Object))
    expect(dialog.querySelector('#dialog-title')?.textContent).toBe(cached.title)
  })

  it('shows recent posts before the profile settles and retries only the failed profile', async () => {
    const pending = Promise.withResolvers<typeof profile>()
    mocks.getAuthor.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(profile)
    mocks.listAuthorPosts.mockResolvedValueOnce({ items: [recent] })
    const opening = dialogs.openAuthor(id, 'Preview')
    await flushPromises()
    expect(row().textContent).toContain(recent.title)

    pending.reject(new Error('Profile unavailable'))
    await opening
    await flushPromises()
    expect(row().textContent).toContain(recent.title)
    dialog.querySelector<HTMLButtonElement>('.profile-summary .home-resource-state button')!.click()
    await flushPromises()

    expect(mocks.getAuthor).toHaveBeenCalledTimes(2)
    expect(mocks.listAuthorPosts).toHaveBeenCalledOnce()
    expect(dialog.querySelector('.profile-summary .home-resource-state')).toBeNull()
    expect(heading()).toBe(profile.display_name)
    expect(row().textContent).toContain(recent.title)
  })

  it('localizes both failures and keeps focus on retry until the empty list is ready', async () => {
    const pending = Promise.withResolvers<{ items: JournalPost[] }>()
    mocks.getAuthor.mockRejectedValueOnce(new Error('Offline'))
    mocks.listAuthorPosts
      .mockRejectedValueOnce(new Error('Offline'))
      .mockReturnValueOnce(pending.promise)
    await dialogs.openAuthor(id, 'Preview')
    const profileRetry = dialog.querySelector<HTMLButtonElement>('.profile-summary button')!
    const postsRetry = dialog.querySelector<HTMLButtonElement>('.search-results button')!
    postsRetry.focus()
    for (const locale of ['ja', 'zh-CN', 'zh-TW', 'en'] as const) {
      await language(locale)
      const t = i18n.global.t
      expect(profileRetry.getAttribute('aria-label')).toBe(
        t('journal.states.retryNamed', { label: t('journal.authorPreview.profile') })
      )
      expect(postsRetry.getAttribute('aria-label')).toBe(
        t('journal.states.retryNamed', { label: t('journal.authorPreview.recent') })
      )
      expect(document.activeElement).toBe(postsRetry)
    }
    postsRetry.click()
    postsRetry.click()
    await nextTick()
    expect(postsRetry.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(postsRetry)
    pending.resolve({ items: [] })
    await flushPromises()
    const empty = dialog.querySelector('.search-results [role="status"]')
    expect(empty?.textContent).toBe(i18n.global.t('journal.states.noPosts'))
    expect(document.activeElement).toBe(empty)
    expect(profileRetry.isConnected).toBe(true)
    expect(mocks.listAuthorPosts).toHaveBeenCalledTimes(2)
    expect(mocks.getAuthor).toHaveBeenCalledOnce()
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it('keeps profile retry focus after another error and does not take it from a post on success', async () => {
    const pending = Promise.withResolvers<typeof profile>()
    mocks.getAuthor
      .mockRejectedValueOnce(new Error('Offline'))
      .mockRejectedValueOnce(new Error('Offline'))
      .mockReturnValueOnce(pending.promise)
    await dialogs.openAuthor(id, 'Preview')
    const retry = dialog.querySelector<HTMLButtonElement>('.profile-summary button')!
    retry.focus()
    retry.click()
    await flushPromises()
    expect(document.activeElement).toBe(retry)
    expect(retry.getAttribute('aria-disabled')).toBe('false')
    retry.click()
    const selected = row()
    selected.focus()
    pending.resolve(profile)
    await flushPromises()
    expect(heading()).toBe(profile.display_name)
    expect(document.activeElement).toBe(selected)
    expect(mocks.listAuthorPosts).toHaveBeenCalledOnce()
  })

  it('retries a failed name lookup without mixing in cached posts by a namesake', async () => {
    const recentPage = Promise.withResolvers<{ items: JournalPost[] }>()
    dialogs.remember([{ ...post('Other author'), id: favoriteId, authorId: favoriteId }])
    mocks.searchAuthors.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({
      items: [
        { id, name: post().author },
        { id: favoriteId, name: 'Different' },
      ],
    })
    mocks.listAuthorPosts.mockReturnValueOnce(recentPage.promise)
    await dialogs.openAuthor('', post().author)
    expect(mocks.getAuthor).not.toHaveBeenCalled()
    expect(mocks.listAuthorPosts).not.toHaveBeenCalled()
    expect(row()).toBeNull()
    const retry = dialog.querySelector<HTMLButtonElement>('.profile-summary button')!
    retry.focus()
    retry.click()
    await flushPromises()
    expect(mocks.searchAuthors).toHaveBeenCalledTimes(2)
    expect(mocks.getAuthor).toHaveBeenCalledExactlyOnceWith(id, expect.any(Object))
    expect(document.activeElement).toBe(dialog.querySelector('#dialog-title'))
    expect(row()).toBeNull()
    expect(dialog.querySelector('a')?.getAttribute('href')).toBe('/author/' + id)
    recentPage.resolve({ items: [recent] })
    await flushPromises()
    expect(row().textContent).toContain(recent.title)
  })

  it('keeps the preview usable on same-page filter and hash changes', async () => {
    const pending = Promise.withResolvers<{ items: JournalPost[] }>()
    mocks.listAuthorPosts.mockReturnValueOnce(pending.promise)
    const opening = dialogs.openAuthor(id, 'Preview')
    mocks.route.fullPath = '/explore?platform=x#latest'
    await nextTick()
    const aborted = mocks.listAuthorPosts.mock.calls[0]![2].signal.aborted
    pending.resolve({ items: [recent] })
    await opening
    expect(aborted).toBe(false)
    expect(row().textContent).toContain(recent.title)
    expect(row().closest('[inert]')).toBeNull()
    row().click()
    await flushPromises()
    expect(dialog.querySelector('[data-dialog-back]')?.hasAttribute('hidden')).toBe(false)
  })

  it('does not assume the first page contains every author with this name', async () => {
    mocks.searchAuthors.mockResolvedValueOnce({
      items: [{ id, display_name: 'Same' }],
      has_more: true,
      next_cursor: 'more-authors',
    })
    await dialogs.openAuthor('', 'Same')
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe(
      i18n.global.t('journal.authorPreview.noMatch')
    )
    expect(mocks.getAuthor).not.toHaveBeenCalled()
    expect(mocks.listAuthorPosts).not.toHaveBeenCalled()
    expect(dialog.querySelector('a')).toBeNull()
  })

  it('never guesses which author to open for an ambiguous name', async () => {
    dialogs.remember([{ ...post('Namesake'), author: 'Same', authorId: favoriteId }])
    mocks.searchAuthors.mockResolvedValueOnce({
      items: [
        { id, display_name: 'Same' },
        { id: favoriteId, username: 'Same' },
      ],
    })
    await dialogs.openAuthor('', 'Same')
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe(
      i18n.global.t('journal.authorPreview.noMatch')
    )
    expect(dialog.querySelector('a')).toBeNull()
    expect(row()).toBeNull()
    expect(mocks.getAuthor).not.toHaveBeenCalled()
    expect(mocks.listAuthorPosts).not.toHaveBeenCalled()
  })

  it('hands focus back to the list title when refreshed rows replace a cached post', async () => {
    const pending = Promise.withResolvers<{ items: JournalPost[] }>()
    dialogs.remember([{ ...post('Cached update'), id: favoriteId, authorId: id.toUpperCase() }])
    mocks.listAuthorPosts.mockReturnValueOnce(pending.promise)
    const opening = dialogs.openAuthor(id, 'Preview')
    row().focus()
    expect(dialog.querySelector('.author-posts-title')?.textContent).toBe(
      i18n.global.t('journal.authorPreview.cached')
    )
    pending.resolve({ items: [recent] })
    await opening
    await flushPromises()
    expect(row().textContent).toContain(recent.title)
    expect(document.activeElement).toBe(dialog.querySelector('.author-posts-title'))
  })

  it('does not show cached posts again after access was denied and a retry fails', async () => {
    dialogs.remember([{ ...post('Cached update'), id: favoriteId, authorId: id }])
    mocks.listAuthorPosts
      .mockRejectedValueOnce(new ApiError('Denied', 403))
      .mockRejectedValueOnce(new ApiError('Offline', 503))
    await dialogs.openAuthor(id, 'Preview')
    expect(row()).toBeNull()
    dialog.querySelector<HTMLButtonElement>('.search-results button')!.click()
    await flushPromises()
    expect(row()).toBeNull()
    expect(mocks.listAuthorPosts).toHaveBeenCalledTimes(2)
    runtime.UI.closeDialog(true)
    mocks.listAuthorPosts.mockRejectedValueOnce(new ApiError('Offline', 503))
    const reopening = dialogs.openAuthor(id, 'Preview')
    expect(row()).toBeNull()
    await reopening
    expect(row()).toBeNull()
  })

  it.each(['sign out', 'switch account'])(
    'forgets the previous reader’s favorite previews on %s even if the new list fails',
    async (change) => {
      dialogs.remember([
        {
          ...post('Saved update'),
          authorId: id,
          favoriteId,
          text: 'Personal note',
          tags: ['Trip'],
        },
      ])
      mocks.listAuthorPosts.mockRejectedValue(new ApiError('Offline', 503))
      await dialogs.openAuthor(id, 'Preview')
      expect(row().textContent).toContain('Saved update')

      if (change === 'sign out') Object.assign(mocks.auth, { user: null, isAuthenticated: false })
      else mocks.auth.user = { id: 'next' }
      expect(dialog.open).toBe(false)
      const opening = dialogs.openAuthor(id, 'Preview')
      expect(row()).toBeNull()
      await opening
      expect(row()).toBeNull()
      expect(dialog.querySelector('.search-results .home-resource-state button')).not.toBeNull()
    }
  )

  it('keeps a confirmed empty author list empty when reopening offline', async () => {
    dialogs.remember([{ ...post('Previous post'), authorId: id }])
    mocks.listAuthorPosts
      .mockResolvedValueOnce({ items: [] })
      .mockRejectedValueOnce(new ApiError('Offline', 503))
    await dialogs.openAuthor(id, 'Preview')
    expect(row()).toBeNull()
    runtime.UI.closeDialog(true)
    await dialogs.openAuthor(id, 'Preview')
    expect(row()).toBeNull()
  })

  it('restarts unfinished posts on sign-in and ignores the result after switching accounts', async () => {
    Object.assign(mocks.auth, { user: null, isAuthenticated: false })
    const before = Promise.withResolvers<{ items: JournalPost[] }>()
    const after = Promise.withResolvers<{ items: JournalPost[] }>()
    mocks.getAuthor.mockResolvedValueOnce(profile)
    mocks.listAuthorPosts.mockReturnValueOnce(before.promise).mockReturnValueOnce(after.promise)
    const opening = dialogs.openAuthor(id, 'Preview')
    await flushPromises()
    Object.assign(mocks.auth, { user: { id: 'owner' }, isAuthenticated: true })
    expect(mocks.listAuthorPosts.mock.calls[0]![2].signal.aborted).toBe(true)
    expect(mocks.listAuthorPosts).toHaveBeenCalledTimes(2)
    expect(mocks.getAuthor).toHaveBeenCalledOnce()
    before.resolve({ items: [post('Stale post')] })
    await opening
    expect(heading()).toBe(profile.display_name)
    expect(row()).toBeNull()
    mocks.auth.user = { id: 'next' }
    expect(mocks.listAuthorPosts.mock.calls[1]![2].signal.aborted).toBe(true)
    expect(dialog.open).toBe(false)
    after.resolve({ items: [post('Stale session')] })
    await flushPromises()
    expect(dialog.open).toBe(false)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it('resumes only the interrupted profile on Back from a loaded author post', async () => {
    const pending = Promise.withResolvers<typeof profile>()
    mocks.getAuthor.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(profile)
    mocks.listAuthorPosts.mockResolvedValueOnce({ items: [recent] })
    mocks.getPost.mockResolvedValueOnce(recent)
    const opening = dialogs.openAuthor(id, 'Preview')
    await flushPromises()
    const signal = mocks.getAuthor.mock.calls[0]![1].signal as AbortSignal
    row().click()
    await flushPromises()
    expect(signal.aborted).toBe(true)
    expect(dialog.querySelector('#dialog-title')?.textContent).toBe(recent.title)
    dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    await flushPromises()
    pending.resolve({ ...profile, display_name: 'Stale author' })
    await opening
    await flushPromises()

    expect(heading()).toBe(profile.display_name)
    expect(row().textContent).toContain(recent.title)
    expect(mocks.getAuthor).toHaveBeenCalledTimes(2)
    expect(mocks.listAuthorPosts).toHaveBeenCalledOnce()
  })
})

describe('cached author results', () => {
  it('opens the oldest cached result after returning and keeps newer post details', async () => {
    const uuid = (value: number) =>
      `019ab002-0000-7000-8000-${value.toString(16).padStart(12, '0')}`
    const first = { ...post('Cached author result'), id: uuid(1), authorId: id }
    dialogs.remember([
      first,
      ...Array.from({ length: 119 }, (_, index) => ({
        ...post(`Page result ${index + 1}`),
        id: uuid(index + 100),
      })),
    ])
    const recent = [
      first,
      ...Array.from({ length: 11 }, (_, index) => ({
        ...post(`Recent author result ${index + 1}`),
        id: uuid(index + 500),
        authorId: id,
      })),
    ]
    const second = recent[1]!
    mocks.listAuthorPosts.mockResolvedValueOnce({ items: recent })
    mocks.getPost.mockImplementation(async (postId: string) => {
      const preview = recent.find((value) => value.id === postId)!
      return { ...preview, title: `Full ${preview.title}` }
    })
    await dialogs.openAuthor(id, '作者原名')
    expect(
      [...document.querySelectorAll<HTMLButtonElement>('.author-dialog .search-result')].map(
        (button) => button.dataset['dialogPost']
      )
    ).toEqual(recent.map((value) => value.id))

    document.querySelector<HTMLButtonElement>(`[data-dialog-post="${second.id}"]`)!.click()
    await flushPromises()
    expect(mocks.getPost).toHaveBeenNthCalledWith(1, second.id, {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(document.querySelector('#dialog-title')!.textContent).toBe(`Full ${second.title}`)

    document.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    expect(dialog.classList.contains('author-dialog')).toBe(true)
    expect(document.querySelectorAll('.author-dialog .search-result')).toHaveLength(12)
    expect(mocks.getAuthor).toHaveBeenCalledOnce()
    expect(mocks.listAuthorPosts).toHaveBeenCalledOnce()
    document.querySelector<HTMLButtonElement>(`[data-dialog-post="${first.id}"]`)!.click()
    await flushPromises()
    expect(mocks.getPost).toHaveBeenNthCalledWith(2, first.id, {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(document.querySelector('#dialog-title')!.textContent).toBe(`Full ${first.title}`)

    document.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    document.querySelector<HTMLButtonElement>(`[data-dialog-post="${second.id}"]`)!.click()
    expect(document.querySelector('#dialog-title')!.textContent).toBe(`Full ${second.title}`)
    await flushPromises()
    expect(mocks.getPost).toHaveBeenCalledTimes(3)
    expect(mocks.listAuthorPosts).toHaveBeenCalledOnce()
  })
})

describe('gallery opening while post details load', () => {
  function holdPost() {
    let finish!: (value: unknown) => void
    mocks.getPost.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    return finish
  }
  const galleryResponse = () => ({
    ...post('Full gallery'),
    media_files: [
      { id: 'one', file_type: 'image/jpeg' },
      { id: 'two', file_type: 'image/png' },
    ],
  })

  it.each([false, true])(
    'shares a pending detail request when opening the gallery (repeat click: %s)',
    async (repeatClick) => {
      const finishGallery = holdPost()
      const opening = dialogs.openPost(post('Preview'))
      document.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!.click()
      if (repeatClick) document.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!.click()
      expect(mocks.getPost).toHaveBeenCalledOnce()

      finishGallery(galleryResponse())
      await opening
      await flushPromises()

      expect(dialog.classList.contains('journal-real-gallery')).toBe(true)
      expect(document.querySelector('#dialog-title')!.textContent).toBe('Full gallery')
      expect(document.querySelectorAll('.gallery-filmstrip button')).toHaveLength(2)
      expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe(
        getMediaStreamUrl('one')
      )
    }
  )

  it.each(['close', 'search'])(
    'does not reopen a pending gallery after choosing %s',
    async (destination) => {
      const finishGallery = holdPost()
      const opening = dialogs.openPost(post('Preview'))
      document.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!.click()
      if (destination === 'close') runtime.UI.closeDialog(true)
      else dialogs.openSearch('another view')
      finishGallery(galleryResponse())
      expect(mocks.getPost).toHaveBeenCalledOnce()
      await opening
      await flushPromises()

      expect(document.querySelector('.journal-real-gallery')).toBeNull()
      expect(dialog.open).toBe(destination === 'search')
      expect(dialog.classList.contains('search-dialog')).toBe(destination === 'search')
    }
  )
})

describe('imperative dialog language changes', () => {
  it('keeps search text, caret, focus, scroll and the pending request while changing control copy', async () => {
    let finish!: (value: unknown) => void
    mocks.searchPosts.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    dialogs.openSearch('作者原検索')
    const input = document.querySelector<HTMLInputElement>('#global-search')!
    input.setSelectionRange(1, 3)
    const content = document.querySelector<HTMLElement>('#dialog-content')!
    content.scrollTop = 138
    const changes = vi.fn()
    document.addEventListener('dialogwillchange', changes)
    const signal = mocks.searchPosts.mock.calls[0]![1].signal as AbortSignal
    await language('ja')
    expect(document.querySelector('#global-search')).toBe(input)
    expect(input.value).toBe('作者原検索')
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3])
    expect(document.activeElement).toBe(input)
    expect(content.scrollTop).toBe(138)
    expect(signal.aborted).toBe(false)
    expect(mocks.searchPosts).toHaveBeenCalledOnce()
    expect(changes).not.toHaveBeenCalled()
    expect(dialog.showModal).toHaveBeenCalledOnce()
    expect(input.getAttribute('aria-label')).toBe(i18n.global.t('journal.search.inputLabel'))
    document.removeEventListener('dialogwillchange', changes)
    finish({ items: [post()], has_more: false })
    await flushPromises()
    expect(document.querySelector('.search-result')!.textContent).toContain(post().title)
    expect(document.querySelector('.results-count')!.textContent).toBe(
      i18n.global.t('journal.search.results', { count: 1, more: '' })
    )
    expect(document.querySelector('#global-search')).toBe(input)
  })

  it('keeps retry bound to the original query after failure copy changes', async () => {
    mocks.searchPosts.mockRejectedValueOnce(new Error('offline'))
    dialogs.openSearch('作者の検索')
    await flushPromises()
    const retry = document.querySelector<HTMLButtonElement>('[data-search-retry]')!
    await language('ja')
    expect(document.querySelector('[data-search-retry]')).toBe(retry)
    expect(retry.textContent).toBe(i18n.global.t('common.retry'))
    retry.click()
    await flushPromises()
    expect(mocks.searchPosts).toHaveBeenCalledTimes(2)
    expect(mocks.searchPosts.mock.calls[1]![0].q).toBe('作者の検索')
  })

  it.each([false, true])(
    'does not reverse a favorite action when the button showed saved=%s',
    async (saved) => {
      mocks.favorites.getFavoriteStatus.mockResolvedValueOnce(saved)
      await dialogs.openPost(post())
      const button = document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
      expect(button.getAttribute('aria-pressed')).toBe(String(saved))
      mocks.favorites.getFavoriteStatus.mockResolvedValueOnce(!saved)
      button.click()
      await flushPromises()
      expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()
      expect(mocks.favorites.removeFavoriteByPostId).not.toHaveBeenCalled()
      expect(button.getAttribute('aria-pressed')).toBe(String(!saved))
      expect(button.hasAttribute('aria-busy')).toBe(false)
      expect(runtime.UI.toast).not.toHaveBeenCalled()
    }
  )

  it('does not assume a failed status check means not saved, and allows retry', async () => {
    mocks.favorites.items = [{ post_id: id }]
    mocks.favorites.getFavoriteStatus
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(true)
    await dialogs.openPost(post())
    const button = document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
    expect(button.getAttribute('aria-pressed')).toBe('true')
    button.click()
    await flushPromises()
    expect(button.hasAttribute('aria-busy')).toBe(false)
    expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()
    expect(mocks.favorites.removeFavoriteByPostId).not.toHaveBeenCalled()
    expect(runtime.UI.toast).toHaveBeenCalledWith(
      i18n.global.t('journal.toast.saveFailed'),
      undefined,
      { type: 'error' }
    )
    button.click()
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledOnce()
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  it('keeps the like toggle named and focused when the language changes', async () => {
    const detail = { ...post(), likes: 7, communityLikes: 3, liked: true }
    mocks.getPost.mockResolvedValueOnce(detail)
    await dialogs.openPost(detail)
    const button = dialog.querySelector<HTMLButtonElement>('[data-dialog-like]')!
    expect(button.getAttribute('aria-label')).toBe('Like this post')
    expect(document.getElementById(button.getAttribute('aria-describedby')!)?.textContent).toBe('3')
    button.focus()
    await language('ja')
    expect(document.activeElement).toBe(button)
    expect(button.getAttribute('aria-label')).toBe(i18n.global.t('journal.actions.likePost'))
    expect(button.getAttribute('aria-pressed')).toBe('true')
  })

  it('reports a failed unlike in the current language and allows a retry', async () => {
    const detail = { ...post(), likes: 7, communityLikes: 3, liked: true }
    mocks.getPost.mockResolvedValueOnce(detail)
    const removal = Promise.withResolvers<void>()
    mocks.unlikePost
      .mockReturnValueOnce(removal.promise)
      .mockResolvedValueOnce({ is_liked: false, community_like_count: 2 })
    await dialogs.openPost(detail)
    const button = dialog.querySelector<HTMLButtonElement>('[data-dialog-like]')!
    button.click()
    await flushPromises()
    await language('zh-CN')
    removal.reject(new Error('offline'))
    await flushPromises()
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
      i18n.global.t('journal.toast.likeFailed'),
      undefined,
      { type: 'error' }
    )
    expect(button.hasAttribute('aria-busy')).toBe(false)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.textContent).toBe('3')
    button.click()
    await flushPromises()
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(button.textContent).toBe('2')
    expect(button.getAttribute('aria-label')).toBe(i18n.global.t('journal.actions.likePost'))
  })

  it('keeps a known favorite on check failure and allows a retry to remove it', async () => {
    mocks.favorites.items = [{ post_id: id }]
    mocks.favorites.getFavoriteStatus
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(true)
    await dialogs.openPost(post())
    const button = document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
    expect(button.getAttribute('aria-pressed')).toBe('true')
    button.click()
    await flushPromises()
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.hasAttribute('aria-busy')).toBe(false)
    expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()
    expect(mocks.favorites.removeFavoriteByPostId).not.toHaveBeenCalled()
    expect(runtime.UI.toast).toHaveBeenCalledWith(
      i18n.global.t('journal.toast.saveFailed'),
      undefined,
      {
        type: 'error',
      }
    )

    button.click()
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledExactlyOnceWith(
      id,
      journalFavoriteFeedback
    )
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  it('preserves safe named favorite controls through locale, pending saves and Undo', async () => {
    const title = '<img id="injected-title" src=x onerror=alert(1)> 作者原題'
    mocks.getPost.mockResolvedValueOnce(post(title))
    await dialogs.openPost(post(title))
    const button = document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
    const icon = button.querySelector('svg')
    button.focus()
    await language('ja')
    expect(document.querySelector('[data-dialog-save]')).toBe(button)
    expect(button.querySelector('svg')).toBe(icon)
    expect(document.activeElement).toBe(button)
    expect(button.getAttribute('aria-label')).toBe(
      i18n.global.t('journal.actions.addFavorite', { title })
    )
    expect(document.querySelector('#injected-title')).toBeNull()
    let finish!: (value: unknown) => void
    mocks.favorites.addFavorite.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    button.click()
    await flushPromises()
    await language('zh-TW')
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(mocks.favorites.addFavorite).toHaveBeenCalledOnce()
    finish({ success: true, data: { id: favoriteId, post_id: id } })
    await flushPromises()
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.getAttribute('aria-label')).toBe(
      i18n.global.t('journal.actions.removeFavorite', { title })
    )
    expect(button.querySelector('.dialog-save-label')!.textContent).toBe(
      i18n.global.t('journal.actions.saved')
    )
    expect(runtime.UI.toast).toHaveBeenCalledWith(
      i18n.global.t('journal.toast.favoriteAdded'),
      expect.objectContaining({ favoritePostId: id }),
      { type: 'success' }
    )
    const action = vi.mocked(runtime.UI.toast).mock.calls.at(-1)![1]!
    expect(action.label).toBe(i18n.global.t('spatial.undo'))
    const announcements = vi.mocked(runtime.UI.toast).mock.calls.length
    await language('en')
    expect(vi.mocked(runtime.UI.toast).mock.calls).toHaveLength(announcements)
    const undoing = action.run()
    expect(undoing).toBeInstanceOf(Promise)
    await undoing
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledExactlyOnceWith(
      id,
      journalFavoriteFeedback,
      favoriteId
    )
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  it.each([undefined, { post_id: id, id: 'invalid' }, { post_id: 'other', id: favoriteId }])(
    'does not offer a destructive undo without a matching addition receipt (%j)',
    async (data) => {
      mocks.favorites.addFavorite.mockResolvedValueOnce({ success: true, data })
      await dialogs.openPost(post())
      const button = document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
      button.click()
      await flushPromises()
      expect(button.getAttribute('aria-pressed')).toBe('true')
      expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
        i18n.global.t('journal.toast.favoriteAdded'),
        undefined,
        { type: 'success' }
      )
    }
  )

  it('restores the actual removed favorite from the gallery, retaining the local post preview', async () => {
    const preview = { id, title: 'Cached preview' }
    const cached = {
      id: '019ab001-0000-7000-8000-000000000003',
      post_id: id.toUpperCase(),
      post: preview,
      notes: 'Old',
      tags: ['old'],
      folder_name: 'Old',
    }
    const removed = { id: favoriteId, post_id: id.toUpperCase(), notes: 'New', tags: ['live'] }
    mocks.favorites.items = [{ post_id: 'first' }, cached]
    mocks.favorites.getFavoriteStatus.mockResolvedValue(true)
    mocks.favorites.removeFavoriteByPostId.mockResolvedValueOnce({ success: true, data: removed })
    mocks.favorites.restoreFavorite.mockResolvedValueOnce({ success: true })
    await dialogs.openPost(post())
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    const button = document.querySelector<HTMLButtonElement>('.gallery-toolbar [data-dialog-save]')!
    button.click()
    await flushPromises()
    expect(button.getAttribute('aria-pressed')).toBe('false')
    const action = vi.mocked(runtime.UI.toast).mock.lastCall?.[1]
    if (!action) throw new Error('Expected undo after removal')
    await action.run()
    expect(mocks.favorites.restoreFavorite).toHaveBeenCalledExactlyOnceWith(
      { ...removed, post: preview },
      1,
      journalFavoriteFeedback
    )
    expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()
    expect(button.getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps a confirmed mixed-case favorite change over an older dialog read', async () => {
    const check = Promise.withResolvers<boolean>()
    mocks.favorites.getFavoriteStatus.mockReturnValueOnce(check.promise)
    const opening = dialogs.openPost(post())
    await flushPromises()
    const button = document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
    document.dispatchEvent(
      new CustomEvent('journalfavoritechange', { detail: { id: id.toUpperCase(), saved: true } })
    )
    expect(button.getAttribute('aria-pressed')).toBe('true')
    check.resolve(false)
    await opening
    expect(button.getAttribute('aria-pressed')).toBe('true')
  })

  it('does not recreate an already absent favorite from a stale detail view', async () => {
    mocks.favorites.getFavoriteStatus.mockResolvedValue(true)
    await dialogs.openPost(post())
    const button = document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
    button.click()
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledOnce()
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(button.hasAttribute('aria-busy')).toBe(false)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it('restores the removed favorite including metadata when it was not in the local list', async () => {
    const removed = {
      id: '019ab001-0000-7000-8000-000000000002',
      post_id: id,
      folder_name: 'Watch later',
      tags: ['original tag'],
      notes: 'Resume at 12:30',
      created_at: '2026-11-08T20:30:00Z',
    }
    mocks.favorites.getFavoriteStatus.mockResolvedValue(true)
    mocks.favorites.removeFavoriteByPostId.mockResolvedValueOnce({ success: true, data: removed })
    await dialogs.openPost(post())
    const button = document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
    await flushPromises()
    expect(button.getAttribute('aria-pressed')).toBe('true')
    button.click()
    await flushPromises()
    expect(button.getAttribute('aria-pressed')).toBe('false')
    const action = vi.mocked(runtime.UI.toast).mock.calls.at(-1)![1]!
    await action.run()
    await flushPromises()
    expect(mocks.favorites.restoreFavorite).toHaveBeenCalledExactlyOnceWith(
      removed,
      0,
      journalFavoriteFeedback
    )
    expect(mocks.favorites.addFavorite).not.toHaveBeenCalled()
    expect(button.getAttribute('aria-pressed')).toBe('true')
  })

  it('does not offer Undo when a previously saved post has already been removed', async () => {
    mocks.favorites.getFavoriteStatus.mockResolvedValue(true)
    await dialogs.openPost(post())
    const button = document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
    button.click()
    await flushPromises()
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledOnce()
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it('keeps keyboard focus on the same player when the full post arrives', async () => {
    const preview = { ...post(), image: null, mediaId: 'clip', videoSrc: getMediaStreamUrl('clip') }
    mocks.getPost.mockResolvedValueOnce({
      ...preview,
      title: 'Loaded',
      media_files: [{ id: 'clip', file_type: 'video' }],
    })
    const loading = dialogs.openPost(preview)
    const player = dialog.querySelector<HTMLVideoElement>('video')!
    player.tabIndex = 0
    player.focus()
    await loading
    expect(dialog.querySelector('#dialog-title')?.textContent).toBe('Loaded')
    expect(document.activeElement).toBe(player)
  })

  it('returns to the updated post when opening its gallery loads a newer revision', async () => {
    await dialogs.openPost(post())
    mocks.getPost.mockResolvedValueOnce({
      ...post('Revised'),
      media_files: [
        { id: 'new', file_type: 'image' },
        { id: 'extra', file_type: 'video' },
        { id: 'last', file_type: 'image' },
      ],
    })
    const album = () => dialog.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!
    album().focus()
    album().click()
    await flushPromises()
    expect(dialog.querySelector('.gallery-counter')?.textContent).toBe('01 / 03')
    dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    expect(dialog.querySelector('#dialog-title')?.textContent).toBe('Revised')
    expect(album().textContent).toContain(
      i18n.global.t('journal.gallery.openCollection', { count: 3 })
    )
    expect(document.activeElement).toBe(album())
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
  })

  it('keeps video playing across locales and restores the album button on Back', async () => {
    const videoSrc = getMediaStreamUrl('clip')
    const lead = { ...post(), image: null, mediaId: 'clip', videoSrc }
    mocks.getPost.mockResolvedValue({
      ...lead,
      media_files: [
        { id: 'clip', file_type: 'video/mp4' },
        { id: 'photo', file_type: 'image/jpeg' },
      ],
    })
    await dialogs.openPost(lead)
    const album = () => dialog.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!
    const albumLabel = () => i18n.global.t('journal.gallery.openCollection', { count: 2 })
    expect(album().textContent).toContain(albumLabel())
    await language('ja')
    expect(album().textContent).toContain(albumLabel())
    album().click()
    await flushPromises()

    const player = dialog.querySelector<HTMLVideoElement>('.gallery-stage video')!
    expect(player.getAttribute('src')).toBe(videoSrc)
    expect(player.controls).toBe(true)
    expect(dialog.querySelector('[data-gallery-zoom]')).toBeNull()
    Object.defineProperty(player, 'paused', { value: false })
    const pause = vi.spyOn(player, 'pause').mockImplementation(() => {})
    await language('zh-TW')
    expect(dialog.querySelector('.gallery-stage video')).toBe(player)
    expect(pause).not.toHaveBeenCalled()
    const link = dialog.querySelector<HTMLAnchorElement>('.gallery-toolbar a')!
    expect(link.search).toBe('?mediaId=clip')
    expect(link.getAttribute('aria-label')).toBe(i18n.global.t('journal.gallery.openVideoInPost'))
    expect(link.title).toBe(i18n.global.t('journal.gallery.openVideoInPost'))
    expect(dialog.querySelector('[data-real-gallery-index="0"]')!.getAttribute('aria-label')).toBe(
      i18n.global.t('journal.gallery.viewVideoIndex', { index: 1 })
    )
    const next = dialog.querySelector<HTMLButtonElement>('[data-real-gallery-step="1"]')!
    expect(next.getAttribute('aria-label')).toBe(i18n.global.t('journal.gallery.next'))
    expect(dialog.querySelector('[data-real-gallery-step="-1"]')!.getAttribute('aria-label')).toBe(
      i18n.global.t('journal.gallery.previous')
    )
    next.click()
    expect(pause).toHaveBeenCalledOnce()
    expect(dialog.querySelector('.gallery-image')!.getAttribute('src')).toBe(
      getMediaStreamUrl('photo')
    )

    dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    expect(album().textContent).toContain(albumLabel())
    album().click()
    await flushPromises()
    expect(dialog.querySelectorAll('[data-real-gallery-index]')).toHaveLength(2)
  })

  it('keeps the current gallery image and localized labels for later zoom and step operations', async () => {
    await dialogs.openPost(post())
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    document.querySelector<HTMLElement>('[data-real-gallery-index="1"]')!.click()
    const image = document.querySelector<HTMLImageElement>('.gallery-image')!
    const next = document.querySelector<HTMLElement>('[data-real-gallery-step="1"]')!
    const zoom = document.querySelector<HTMLElement>('[data-gallery-zoom]')!
    zoom.click()
    await language('ja')
    expect(document.querySelector('.gallery-image')).toBe(image)
    expect(image.getAttribute('src')).toBe(getMediaStreamUrl('two'))
    expect(next.getAttribute('aria-label')).toBe(i18n.global.t('journal.gallery.next'))
    const link = document.querySelector<HTMLAnchorElement>('.gallery-toolbar a')!
    expect(link.getAttribute('aria-label')).toBe(i18n.global.t('journal.gallery.openInPost'))
    expect(link.title).toBe(i18n.global.t('journal.gallery.openInPost'))
    expect(link.search).toBe('?mediaId=two')
    expect(zoom.getAttribute('aria-label')).toBe(i18n.global.t('common.zoomOut'))
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
    expect(document.querySelector('[data-dialog-back]')!.textContent).toBe(
      i18n.global.t('journal.actions.backTo', { label: i18n.global.t('nav.postDetail') })
    )
    next.click()
    expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe(
      getMediaStreamUrl('one')
    )
    expect(
      document.querySelector('[data-real-gallery-index="0"]')!.getAttribute('aria-label')
    ).toBe(i18n.global.t('journal.gallery.viewIndex', { index: 1 }))
    const nextZoom = document.querySelector<HTMLElement>('[data-gallery-zoom]')!
    expect(nextZoom.getAttribute('aria-label')).toBe(i18n.global.t('common.zoomIn'))
    nextZoom.click()
    expect(nextZoom.getAttribute('aria-label')).toBe(i18n.global.t('common.zoomOut'))
    nextZoom.click()
    expect(nextZoom.getAttribute('aria-label')).toBe(i18n.global.t('common.zoomIn'))
  })

  it('updates a failed gallery image in place and restores zoom after a retry', async () => {
    await dialogs.openPost(post())
    document.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    const image = document.querySelector<HTMLImageElement>('.gallery-image')!
    const zoom = document.querySelector<HTMLButtonElement>('[data-gallery-zoom]')!
    zoom.focus()
    zoom.click()
    image.dispatchEvent(new Event('error'))
    image.dispatchEvent(new Event('error'))
    const retry = document.querySelector<HTMLButtonElement>('.dialog-image-error button')!
    expect(document.activeElement).toBe(retry)
    await language('ja')
    expect(document.querySelector('.dialog-image-error [role="status"]')!.textContent).toBe(
      i18n.global.t('journal.gallery.imageUnavailable')
    )
    expect(retry.textContent).toBe(i18n.global.t('common.retry'))
    retry.click()
    expect(document.activeElement).toBe(zoom)
    expect(zoom.getAttribute('aria-pressed')).toBe('false')
    expect(zoom.getAttribute('aria-label')).toBe(i18n.global.t('common.zoomIn'))
    expect(document.querySelector('.gallery-image')).toBe(image)
    expect(image.getAttribute('src')).toBe(getMediaStreamUrl('one'))
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
  })

  it('resumes an interrupted detail on back and keeps the loaded result on later returns', async () => {
    const first = Promise.withResolvers<JournalPost>()
    mocks.getPost.mockReturnValueOnce(first.promise)
    const opening = dialogs.openPost(post('Preview'))
    const signal = mocks.getPost.mock.calls[0]![1].signal as AbortSignal
    await dialogs.openAuthor(id, '作者原名')
    expect(signal.aborted).toBe(true)
    dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    await flushPromises()
    first.resolve(post('Stale detail'))
    await opening
    expect(dialog.querySelector('#dialog-title')?.textContent).toBe(post().title)
    expect(mocks.getPost).toHaveBeenCalledTimes(2)

    mocks.listAuthorPosts.mockResolvedValueOnce({ items: [{ ...post(), text: 'Excerpt' }] })
    await dialogs.openAuthor(id, '作者原名')
    dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
    expect(dialog.querySelector('#dialog-title')?.textContent).toBe(post().title)
    expect(dialog.querySelector('.dialog-copy')?.textContent).toBe(post().text)
  })

  it('cancels the author lookup on close before loading a profile', async () => {
    const lookup = Promise.withResolvers<unknown>()
    mocks.searchAuthors.mockReturnValueOnce(lookup.promise)
    const opening = dialogs.openAuthor('', '作者原名')
    const signal = mocks.searchAuthors.mock.calls[0]![1].signal as AbortSignal
    runtime.UI.closeDialog(true)
    expect(signal.aborted).toBe(true)
    lookup.resolve({ items: [{ id, name: '作者原名' }] })
    await opening
    expect(mocks.getAuthor).not.toHaveBeenCalled()
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it('returns from a queued gallery to the loaded post without another detail request', async () => {
    const opening = dialogs.openPost(post('Preview'))
    dialog.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!.click()
    await opening
    expect(dialog.querySelector('.gallery-image')).not.toBeNull()
    dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    expect(dialog.querySelector('#dialog-title')?.textContent).toBe(post().title)
    expect(mocks.getPost).toHaveBeenCalledOnce()
  })

  it('restarts both interrupted author reads on back and ignores the previous results', async () => {
    const profile = Promise.withResolvers<unknown>()
    const recent = Promise.withResolvers<unknown>()
    mocks.getAuthor.mockReturnValueOnce(profile.promise)
    mocks.listAuthorPosts.mockReturnValueOnce(recent.promise)
    const opening = dialogs.openAuthor(id, '作者原名')
    const profileSignal = mocks.getAuthor.mock.calls[0]![1].signal as AbortSignal
    const postsSignal = mocks.listAuthorPosts.mock.calls[0]![2].signal as AbortSignal
    await dialogs.openPost(post())
    expect(profileSignal.aborted).toBe(true)
    expect(postsSignal.aborted).toBe(true)
    dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    await flushPromises()
    profile.resolve({ id, display_name: 'Stale author' })
    recent.resolve({ items: [post('Stale post')] })
    await opening
    expect(dialog.querySelector('#dialog-title')?.textContent).toBe('作者原名')
    expect(dialog.querySelector('.search-result')?.textContent).toContain(post().title)
    expect(mocks.getAuthor).toHaveBeenCalledTimes(2)
    expect(mocks.listAuthorPosts).toHaveBeenCalledTimes(2)
  })

  it('localizes author statistics without replacing author data or starting new requests', async () => {
    await dialogs.openAuthor(id, '作者原名')
    const heading = document.querySelector('#dialog-title')!
    const result = document.querySelector('.search-result')!
    await language('ja')
    expect(document.querySelector('#dialog-title')).toBe(heading)
    expect(heading.textContent).toBe('作者原名')
    expect(document.querySelector('.search-result')).toBe(result)
    expect(result.textContent).toContain(post().title)
    expect(document.querySelector('.author-post-count')!.textContent).toBe(
      i18n.global.t('author.postCount', { count: 3 })
    )
    expect(document.querySelector<HTMLImageElement>('.profile-summary img')!.src).toContain(
      '/author.webp'
    )
    expect(mocks.getAuthor).toHaveBeenCalledOnce()
    expect(mocks.listAuthorPosts).toHaveBeenCalledOnce()
  })

  it('refreshes detail time on return to the page without replacing the pending dialog', async () => {
    const pending = Promise.withResolvers<JournalPost>()
    mocks.getPost.mockReturnValueOnce(pending.promise)
    const current = { ...post(), publishedAt: '2026-11-11T11:58:00Z' }
    const opening = dialogs.openPost(current)
    const time = document.querySelector<HTMLElement>('[data-post-time]')!
    const heading = document.querySelector('#dialog-title')!
    const control = document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
    control.focus()
    expect(time.textContent).toBe(i18n.global.t('common.minutesAgo', { n: 2 }))

    vi.setSystemTime(new Date('2026-11-11T12:05:00Z'))
    window.dispatchEvent(new Event('pageshow'))
    await nextTick()

    expect(time.textContent).toBe(i18n.global.t('common.minutesAgo', { n: 7 }))
    expect(document.querySelector('[data-post-time]')).toBe(time)
    expect(document.querySelector('#dialog-title')).toBe(heading)
    expect(document.activeElement).toBe(control)
    expect(mocks.getPost).toHaveBeenCalledOnce()
    pending.resolve(current)
    await opening
    expect(document.querySelector('[data-post-time]')!.textContent).toBe(
      i18n.global.t('common.minutesAgo', { n: 7 })
    )
  })

  it('refreshes the existing detail time during a pending request and uses the active language when it completes', async () => {
    let finish!: (value: unknown) => void
    mocks.getPost.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const current = { ...post(), time: '旧系统时间', publishedAt: '2026-11-11T11:58:00Z' }
    const opening = dialogs.openPost(current)
    const time = document.querySelector<HTMLElement>('[data-post-time]')!
    const heading = document.querySelector('#dialog-title')!
    const changes = vi.fn()
    document.addEventListener('dialogwillchange', changes)
    expect(time.textContent).toBe(i18n.global.t('common.minutesAgo', { n: 2 }))
    await language('ja')
    expect(document.querySelector('[data-post-time]')).toBe(time)
    expect(document.querySelector('#dialog-title')).toBe(heading)
    expect(time.textContent).toBe(i18n.global.t('common.minutesAgo', { n: 2 }))
    expect(heading.textContent).toBe(current.title)
    expect(mocks.getPost).toHaveBeenCalledOnce()
    expect(changes).not.toHaveBeenCalled()
    document.removeEventListener('dialogwillchange', changes)
    finish({ ...current, text: '読み込まれた作者原文' })
    await opening
    expect(document.querySelector('[data-post-time]')!.textContent).toBe(
      i18n.global.t('common.minutesAgo', { n: 2 })
    )
    expect(document.querySelector('.dialog-copy')!.textContent).toBe('読み込まれた作者原文')
    expect(current.time).toBe('旧系统时间')
    expect(mocks.getPost).toHaveBeenCalledOnce()
  })

  it('refreshes author-row time without replacing the row or reloading its posts', async () => {
    const current = { ...post(), time: '旧系统时间', publishedAt: '2026-11-11T11:58:00Z' }
    mocks.listAuthorPosts.mockResolvedValueOnce({ items: [current] })
    await dialogs.openAuthor(id, '作者原名')
    const row = document.querySelector<HTMLButtonElement>('.search-result')!
    const time = row.querySelector<HTMLElement>('[data-post-time]')!
    row.focus()
    dialogs.remember(
      Array.from({ length: 120 }, (_, index) => ({ ...post(), id: `other-${index}` }))
    )
    await language('ja')
    expect(document.querySelector('.search-result')).toBe(row)
    expect(row.querySelector('[data-post-time]')).toBe(time)
    expect(document.activeElement).toBe(row)
    expect(time.textContent).toBe(i18n.global.t('common.minutesAgo', { n: 2 }))
    expect(row.textContent).toContain(current.title)
    expect(mocks.listAuthorPosts).toHaveBeenCalledOnce()
    expect(current.time).toBe('旧系统时间')
    row.click()
    await flushPromises()
    expect(mocks.getPost).toHaveBeenCalledExactlyOnceWith(id, expect.any(Object))
    expect(document.querySelector('#dialog-title')?.textContent).toBe(current.title)
  })
})
