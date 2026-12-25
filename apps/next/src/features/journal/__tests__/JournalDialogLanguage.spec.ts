import { defineComponent, h, nextTick, reactive, shallowRef } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { createJournalRuntime, type JournalRuntime } from '../runtime'
import { useJournalDialogs } from '../useJournalDialogs'
import { journalFavoriteFeedback } from '../feedback'
import type { JournalPost } from '../models'
import { createJournalTestI18n, type JournalTestLocale } from './journalTestI18n'

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'owner' }, isAuthenticated: true },
  favorites: {
    items: [] as { post_id: string }[],
    checkFavorited: vi.fn(),
    addFavorite: vi.fn(),
    removeFavoriteByPostId: vi.fn(),
    restoreFavorite: vi.fn(),
  },
  ensureAccount: vi.fn(),
  getPost: vi.fn(),
  listPosts: vi.fn(),
  searchPosts: vi.fn(),
  searchAuthors: vi.fn(),
  getAuthor: vi.fn(),
  listAuthorPosts: vi.fn(),
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => mocks.favorites,
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {}, fullPath: '/explore' }),
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock('@/services/authSurface', () => ({ ensureAuthStoreLoaded: mocks.ensureAccount }))
vi.mock('@/api/postService', () => ({
  postService: { getPost: mocks.getPost, listPosts: mocks.listPosts },
}))
vi.mock('@/api/searchService', () => ({
  searchService: { searchPosts: mocks.searchPosts, searchAuthors: mocks.searchAuthors },
}))
vi.mock('@/api/authorService', () => ({
  authorService: { getAuthor: mocks.getAuthor, listAuthorPosts: mocks.listAuthorPosts },
}))
vi.mock('@/utils/mediaOptimizer', () => ({
  getMediaStreamUrl: (id: string) => `/media/${id}/stream`,
  getMediaThumbnailUrl: (id: string) => `/media/${id}/thumbnail`,
}))
vi.mock('../models', () => ({ postModel: (post: JournalPost) => post, platforms: { x: 'X' } }))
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
  mocks.auth = reactive({ user: { id: 'owner' }, isAuthenticated: true })
  mocks.favorites.items = []
  mocks.favorites.checkFavorited.mockResolvedValue(false)
  mocks.favorites.addFavorite.mockResolvedValue({ success: true })
  mocks.favorites.removeFavoriteByPostId.mockResolvedValue({ success: true })
  mocks.ensureAccount.mockResolvedValue(undefined)
  mocks.getPost.mockResolvedValue({
    ...post(),
    media_files: [
      { id: 'one', file_type: 'image/jpeg' },
      { id: 'two', file_type: 'image/png' },
    ],
  })
  mocks.listPosts.mockResolvedValue({ items: [post()], has_more: false })
  mocks.searchPosts.mockResolvedValue({ items: [post()], has_more: false })
  mocks.getAuthor.mockResolvedValue({ id, avatar_url: '/author.webp', post_count: 3 })
  mocks.listAuthorPosts.mockResolvedValue({ items: [post()] })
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
        dialogs = useJournalDialogs(shallowRef(runtime))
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

describe('search input composition', () => {
  beforeEach(() => {
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })

  it('keeps the open search query and debounce when invoking the shortcut again', async () => {
    dialogs.openSearch('original query')
    const input = document.querySelector<HTMLInputElement>('#global-search')!
    input.value = 'edited query'
    input.dispatchEvent(new Event('input'))
    const event = new KeyboardEvent('keydown', {
      key: 'k',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector('#global-search')).toBe(input)
    expect(input.value).toBe('edited query')
    expect(document.activeElement).toBe(input)
    await vi.advanceTimersByTimeAsync(250)
    await flushPromises()
    expect(mocks.searchPosts.mock.calls.map(([params]) => params.q)).toEqual([
      'original query',
      'edited query',
    ])
  })

  it.each([true, false])(
    'searches only the committed text with a trailing input event: %s',
    async (trailing) => {
      dialogs.openSearch()
      await flushPromises()
      const input = document.querySelector<HTMLInputElement>('#global-search')!
      input.value = '春'
      input.dispatchEvent(new Event('input'))
      input.dispatchEvent(new Event('compositionstart'))
      vi.advanceTimersByTime(300)
      input.value = '春tian'
      input.dispatchEvent(new InputEvent('input', { isComposing: true }))
      vi.advanceTimersByTime(300)
      expect(mocks.searchPosts).not.toHaveBeenCalled()
      input.value = '春天'
      input.dispatchEvent(new Event('compositionend'))
      if (trailing) input.dispatchEvent(new Event('input'))
      vi.advanceTimersByTime(249)
      expect(mocks.searchPosts).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      await flushPromises()
      expect(mocks.searchPosts.mock.calls.map(([params]) => params.q)).toEqual(['春天'])
      expect(document.activeElement).toBe(input)
    }
  )

  it('resumes the pending query when composition is cancelled after the old request settles', async () => {
    const previous = holdSearch()
    dialogs.openSearch('原文')
    const input = document.querySelector<HTMLInputElement>('#global-search')!
    input.dispatchEvent(new Event('compositionstart'))
    input.value = '原文か'
    input.dispatchEvent(new Event('input'))
    expect(mocks.searchPosts.mock.calls[0]![1].signal.aborted).toBe(true)
    previous.resolve({ items: [post('Old result')], has_more: false })
    await flushPromises()
    input.value = '原文'
    input.dispatchEvent(new Event('compositionend'))
    vi.advanceTimersByTime(250)
    await flushPromises()
    expect(mocks.searchPosts.mock.calls.map(([params]) => params.q)).toEqual(['原文', '原文'])
    expect(document.querySelector('.search-result')?.textContent).toContain(post().title)
  })

  it('does not submit candidates through retry or a late composition event from a closed dialog', async () => {
    const { input, retry } = await failedSearch()
    input.dispatchEvent(new Event('compositionstart'))
    input.value = '候補'
    input.dispatchEvent(new InputEvent('input', { isComposing: true }))
    retry.click()
    expect(mocks.searchPosts).toHaveBeenCalledOnce()
    runtime.UI.closeDialog(true)
    input.dispatchEvent(new Event('compositionend'))
    vi.advanceTimersByTime(300)
    expect(mocks.searchPosts).toHaveBeenCalledOnce()
  })

  it('resumes on committed input when only the input event reports composition', async () => {
    const { input, retry } = await failedSearch()
    input.value = 'ho'
    input.dispatchEvent(new InputEvent('input', { isComposing: true }))
    retry.click()
    vi.advanceTimersByTime(300)
    expect(mocks.searchPosts).toHaveBeenCalledOnce()
    input.value = '本'
    input.dispatchEvent(new InputEvent('input'))
    vi.advanceTimersByTime(250)
    await flushPromises()
    expect(mocks.searchPosts.mock.calls.map(([params]) => params.q)).toEqual([
      'keyboard retry',
      '本',
    ])
  })

  it('ignores late input from a replaced search without cancelling the new debounce', async () => {
    dialogs.openSearch()
    await flushPromises()
    const previous = document.querySelector<HTMLInputElement>('#global-search')!
    previous.dispatchEvent(new Event('compositionstart'))
    dialogs.openSearch()
    const input = document.querySelector<HTMLInputElement>('#global-search')!
    input.value = 'current'
    input.dispatchEvent(new Event('input'))
    previous.value = 'stale'
    previous.dispatchEvent(new Event('compositionend'))
    previous.dispatchEvent(new Event('input'))
    vi.advanceTimersByTime(250)
    await flushPromises()
    expect(mocks.searchPosts.mock.calls.map(([params]) => params.q)).toEqual(['current'])
  })
})

describe('search result focus handoff', () => {
  it('keeps the edited search running when returning from a previous result', async () => {
    dialogs.openSearch('previous query')
    await flushPromises()
    const pending = holdSearch()
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const input = document.querySelector<HTMLInputElement>('#global-search')!
    input.value = 'edited query'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector<HTMLButtonElement>('.search-result')!.click()
    await flushPromises()
    expect(dialog.classList.contains('detail-dialog')).toBe(true)

    document.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    const restored = document.querySelector<HTMLInputElement>('#global-search')!
    expect(restored.value).toBe('edited query')
    expect(mocks.searchPosts.mock.calls[1]?.[0].q).toBe('edited query')
    vi.advanceTimersByTime(250)
    expect(mocks.searchPosts).toHaveBeenCalledTimes(2)
    expect(mocks.searchPosts.mock.calls[1]?.[1].signal.aborted).toBe(false)
    pending.resolve({ items: [post('Edited query result')], has_more: false })
    await flushPromises()
    expect(document.querySelector('.search-result')?.textContent).toContain('Edited query result')
  })

  it('keeps an immediate retry for an edited query active past the debounce delay', async () => {
    const { input, retry } = await failedSearch()
    const pending = holdSearch()
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    input.value = 'new query'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    retry.focus()
    retry.click()
    expect(mocks.searchPosts.mock.calls[1]?.[0].q).toBe('new query')

    vi.advanceTimersByTime(250)
    expect(mocks.searchPosts).toHaveBeenCalledTimes(2)
    expect(mocks.searchPosts.mock.calls[1]?.[1].signal.aborted).toBe(false)
    pending.resolve({ items: [post('Retried result')], has_more: false })
    await flushPromises()
    expect(document.querySelector('.search-result')?.textContent).toContain('Retried result')
    expect(document.activeElement).toBe(input)
  })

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
    const other = { ...post('Other result'), id: '019ab001-0000-7000-8000-000000000002' }
    mocks.searchPosts.mockResolvedValueOnce({ items: [other], has_more: false })
    input.value = 'other query'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => {
      expect(document.querySelector('.search-result')?.textContent).toContain('Other result')
    })
    const result = document.querySelector<HTMLButtonElement>('.search-result')!
    input.value = 'cached query'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    result.focus()
    expect(document.activeElement).toBe(result)

    await vi.waitFor(() => {
      expect(result.isConnected).toBe(false)
    })
    expect(document.activeElement).toBe(input)
    expect(document.querySelector('.search-result')!.textContent).toContain(post().title)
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
  it('shows recent posts for blank input and shares the empty search cache', async () => {
    dialogs.openSearch(' 　')
    await flushPromises()
    expect(document.querySelector('.results-count')?.textContent).toBe(
      i18n.global.t('journal.search.recent')
    )
    await language('ja')
    expect(document.querySelector('.results-count')?.textContent).toBe(
      i18n.global.t('journal.search.recent')
    )
    dialogs.openSearch()
    await flushPromises()
    expect(mocks.listPosts).toHaveBeenCalledOnce()
    expect(mocks.searchPosts).not.toHaveBeenCalled()
  })

  it('preserves input spacing and shares pending and cached results for the same search', async () => {
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const pending = holdSearch()
    dialogs.openSearch('  summer sky')
    const input = document.querySelector<HTMLInputElement>('#global-search')!
    input.value = ' summer sky  '
    input.setSelectionRange(2, 5)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    vi.advanceTimersByTime(250)
    expect(mocks.searchPosts).toHaveBeenCalledOnce()
    expect(mocks.searchPosts.mock.calls[0]?.[0].q).toBe('summer sky')
    expect(mocks.searchPosts.mock.calls[0]?.[1].signal.aborted).toBe(false)
    pending.resolve({ items: [post('Summer result')], has_more: false })
    await flushPromises()
    expect(input.value).toBe(' summer sky  ')
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 5])
    expect(document.querySelector('.search-result')?.textContent).toContain('Summer result')
    dialogs.openSearch('summer sky')
    await flushPromises()
    expect(mocks.searchPosts).toHaveBeenCalledOnce()
    expect(document.querySelector('.search-result')?.textContent).toContain('Summer result')
  })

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

describe('cached author results', () => {
  it('opens the oldest cached result after returning and keeps newer post details', async () => {
    const uuid = (value: number) =>
      `019ab002-0000-7000-8000-${value.toString(16).padStart(12, '0')}`
    const first = { ...post('Cached author result'), id: uuid(1), authorId: id }
    dialogs.remember([
      { ...first, title: 'Outdated preview' },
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
      return { ...preview, title: `Full ${preview.title}`, image: '/full.webp', time: 'Updated' }
    })
    await dialogs.openAuthor(id, '作者原名')
    expect(document.querySelector('.author-dialog .search-result')?.textContent).toContain(
      first.title
    )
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
    const restored = document.querySelector(`[data-dialog-post="${second.id}"]`)!
    expect(restored.textContent).toContain(`Full ${second.title}`)
    expect(restored.querySelector('img')?.getAttribute('src')).toBe('/full.webp')
    expect(restored.querySelector('[data-post-time]')?.textContent).toBe('Updated')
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

describe('dialog read cancellation', () => {
  it('discards a late liked detail after a same-account session reset', async () => {
    const detail = Promise.withResolvers<JournalPost>()
    mocks.getPost.mockReturnValueOnce(detail.promise)
    const opening = dialogs.openPost({ ...post('Preview'), likes: 3 })
    const signal = mocks.getPost.mock.calls[0]![1].signal as AbortSignal
    resetPrivateSessionState()
    detail.resolve({ ...post('Older session'), liked: true, likes: 3 })
    await opening

    expect(document.querySelector('[data-dialog-like]')?.getAttribute('aria-pressed')).toBe('false')
    expect(mocks.favorites.checkFavorited).not.toHaveBeenCalled()
    expect(signal.aborted).toBe(true)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
    await dialogs.openPost(post('New preview'))
    expect(document.querySelector('#dialog-title')?.textContent).toBe(post().title)
    expect(mocks.favorites.checkFavorited).toHaveBeenCalledOnce()
  })

  it('cancels an author name lookup when leaving for a different view', async () => {
    const lookup = Promise.withResolvers<unknown>()
    mocks.searchAuthors.mockReturnValueOnce(lookup.promise)
    const opening = dialogs.openAuthor('', 'Author')
    const signal = mocks.searchAuthors.mock.calls[0]![1].signal as AbortSignal
    dialogs.openSearch('another view')
    lookup.resolve({ items: [{ id, name: 'Author' }] })
    await opening
    expect(signal.aborted).toBe(true)
    expect(mocks.getAuthor).not.toHaveBeenCalled()
    expect(mocks.listAuthorPosts).not.toHaveBeenCalled()
    expect(mocks.searchPosts.mock.calls[0]![1].signal.aborted).toBe(false)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it('keeps both author reads during translation and cancels them on close', async () => {
    const profile = Promise.withResolvers<unknown>()
    const recent = Promise.withResolvers<unknown>()
    mocks.getAuthor.mockReturnValueOnce(profile.promise)
    mocks.listAuthorPosts.mockReturnValueOnce(recent.promise)
    const opening = dialogs.openAuthor(id, 'Author')
    const signals = [
      mocks.getAuthor.mock.calls[0]![1].signal,
      mocks.listAuthorPosts.mock.calls[0]![2].signal,
    ] as AbortSignal[]
    await language('ja')
    expect(signals.every((signal) => !signal.aborted)).toBe(true)
    runtime.UI.closeDialog(true)
    profile.reject(new Error('Cancelled'))
    recent.reject(new Error('Cancelled'))
    await opening
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
    expect(dialog.open).toBe(false)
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
    'keeps the gallery intent when the gallery response finishes first: %s',
    async (galleryFirst) => {
      const finishDetails = holdPost(),
        finishGallery = holdPost()
      const opening = dialogs.openPost(post('Preview'))
      document.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!.click()
      expect(mocks.getPost).toHaveBeenCalledTimes(2)

      if (galleryFirst) finishGallery(galleryResponse())
      else finishDetails(post('Initial detail'))
      await flushPromises()
      if (galleryFirst) finishDetails(post('Initial detail'))
      else finishGallery(galleryResponse())
      await opening
      await flushPromises()

      expect(dialog.classList.contains('journal-real-gallery')).toBe(true)
      expect(document.querySelector('#dialog-title')!.textContent).toBe('Full gallery')
      expect(document.querySelectorAll('.gallery-filmstrip button')).toHaveLength(2)
      expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe(
        '/media/one/stream'
      )
    }
  )

  it.each(['close', 'native close', 'search'])(
    'does not reopen a pending gallery after choosing %s',
    async (destination) => {
      const finishDetails = holdPost(),
        finishGallery = holdPost()
      const opening = dialogs.openPost(post('Preview'))
      document.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!.click()
      const detailSignal = mocks.getPost.mock.calls[0]![1].signal as AbortSignal
      const gallerySignal = mocks.getPost.mock.calls[1]![1].signal as AbortSignal
      expect(detailSignal.aborted).toBe(true)
      expect(gallerySignal.aborted).toBe(false)
      if (destination === 'close') runtime.UI.closeDialog(true)
      else if (destination === 'native close') dialog.close()
      else dialogs.openSearch('another view')
      expect(gallerySignal.aborted).toBe(true)
      finishGallery(galleryResponse())
      finishDetails(post('Initial detail'))
      await opening
      await flushPromises()

      expect(document.querySelector('.journal-real-gallery')).toBeNull()
      expect(dialog.open).toBe(destination === 'search')
      expect(dialog.classList.contains('search-dialog')).toBe(destination === 'search')
    }
  )

  it('does not reopen a gallery while the native close event is still queued', async () => {
    await dialogs.openPost(post())
    const finishGallery = holdPost()
    document.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!.click()
    dialog.open = false
    finishGallery(galleryResponse())
    await flushPromises()
    expect(dialog.open).toBe(false)
    dialog.dispatchEvent(new Event('close'))
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })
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

  it('keeps a pending save on the current detail and gallery controls until it finishes', async () => {
    const detail = Promise.withResolvers<JournalPost>()
    const save = Promise.withResolvers<{ success: boolean }>()
    mocks.getPost.mockReturnValueOnce(detail.promise)
    mocks.favorites.addFavorite.mockReturnValueOnce(save.promise)
    const feedback = vi.spyOn(runtime.Experience, 'savedFeedback')
    const saveButton = () => document.querySelector<HTMLButtonElement>('[data-dialog-save]')!
    const opening = dialogs.openPost(post('Preview'))
    const original = saveButton()
    original.click()
    await flushPromises()
    expect(original.getAttribute('aria-busy')).toBe('true')

    detail.resolve({ ...post('Loaded detail'), likes: 2 })
    await opening
    expect(saveButton()).not.toBe(original)
    expect(saveButton().getAttribute('aria-busy')).toBe('true')
    expect(document.querySelector('[data-dialog-like]')?.getAttribute('aria-disabled')).toBe('true')
    document.querySelector<HTMLButtonElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    const galleryButton = saveButton()
    expect(dialog.classList.contains('journal-real-gallery')).toBe(true)
    expect(galleryButton.getAttribute('aria-busy')).toBe('true')
    galleryButton.click()
    await flushPromises()
    expect(mocks.favorites.addFavorite).toHaveBeenCalledOnce()

    save.resolve({ success: true })
    await flushPromises()
    expect(galleryButton.hasAttribute('aria-busy')).toBe(false)
    expect(galleryButton.hasAttribute('aria-disabled')).toBe(false)
    expect(galleryButton.getAttribute('aria-pressed')).toBe('true')
    expect(feedback).toHaveBeenCalledExactlyOnceWith(galleryButton, id, true)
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
    finish({ success: true })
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
      expect.any(Object),
      { type: 'success' }
    )
    const action = vi.mocked(runtime.UI.toast).mock.calls.at(-1)![1]!
    expect(action.label).toBe(i18n.global.t('spatial.undo'))
    const announcements = vi.mocked(runtime.UI.toast).mock.calls.length
    await language('en')
    expect(vi.mocked(runtime.UI.toast).mock.calls).toHaveLength(announcements)
    const undoing = action.run()
    expect(undoing).toBeInstanceOf(Promise)
    expect(button.getAttribute('aria-busy')).toBe('true')
    await undoing
    await flushPromises()
    expect(mocks.favorites.removeFavoriteByPostId).toHaveBeenCalledExactlyOnceWith(
      id,
      journalFavoriteFeedback
    )
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(button.hasAttribute('aria-busy')).toBe(false)
  })

  it('preserves zoom and keyboard focus when a single photo has no adjacent image', async () => {
    mocks.getPost.mockResolvedValue({ ...post(), media_files: [] })
    await dialogs.openPost(post())
    dialog.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    expect(dialog.querySelectorAll('[data-real-gallery-step]:disabled')).toHaveLength(2)
    const zoom = dialog.querySelector<HTMLElement>('[data-gallery-zoom]')!
    zoom.focus()
    zoom.click()
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      zoom.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
      expect(document.activeElement).toBe(zoom)
      expect(dialog.classList.contains('gallery-zoomed')).toBe(true)
      expect(zoom.getAttribute('aria-label')).toBe(i18n.global.t('common.zoomOut'))
    }
  })

  it('preserves zoom when selecting the current gallery thumbnail again', async () => {
    await dialogs.openPost(post())
    dialog.querySelector<HTMLElement>('[data-dialog-gallery]')!.click()
    await flushPromises()
    dialog.querySelector<HTMLElement>('[data-real-gallery-index="1"]')!.click()
    dialog.querySelector<HTMLElement>('[data-gallery-zoom]')!.click()
    const thumbnail = dialog.querySelector<HTMLElement>('[data-real-gallery-index="1"]')!
    thumbnail.focus()
    thumbnail.click()
    expect(document.activeElement).toBe(thumbnail)
    expect(dialog.classList.contains('gallery-zoomed')).toBe(true)
    expect(dialog.querySelector('[data-gallery-zoom]')!.getAttribute('aria-pressed')).toBe('true')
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
    expect(image.getAttribute('src')).toBe('/media/two/stream')
    expect(next.getAttribute('aria-label')).toBe(i18n.global.t('journal.gallery.next'))
    expect(zoom.getAttribute('aria-label')).toBe(i18n.global.t('common.zoomOut'))
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
    expect(document.querySelector('[data-dialog-back]')!.textContent).toBe(
      i18n.global.t('journal.actions.backTo', { label: i18n.global.t('nav.postDetail') })
    )
    next.click()
    expect(document.querySelector('.gallery-image')!.getAttribute('src')).toBe('/media/one/stream')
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
    await language('ja')
    expect(document.querySelector('.search-result')).toBe(row)
    expect(row.querySelector('[data-post-time]')).toBe(time)
    expect(document.activeElement).toBe(row)
    expect(time.textContent).toBe(i18n.global.t('common.minutesAgo', { n: 2 }))
    expect(row.textContent).toContain(current.title)
    expect(mocks.listAuthorPosts).toHaveBeenCalledOnce()
    expect(current.time).toBe('旧系统时间')
  })
})
