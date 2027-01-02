import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, reactive, ref, type Ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import SearchPage from '@/views/SearchPage.vue'

const mocks = vi.hoisted(() => ({
  route: { name: 'search', query: {} as Record<string, unknown>, fullPath: '/search' },
  searchPosts: vi.fn(),
  searchAuthors: vi.fn(),
  listPosts: vi.fn(),
  getSearchHistory: vi.fn(),
  getStats: vi.fn(),
  recordSearch: vi.fn(),
  deleteSearchHistory: vi.fn(),
  clearSearchHistory: vi.fn(),
  routerPush: vi.fn(),
  routerBack: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

const route = reactive(mocks.route)
const authenticated = ref(false)

vi.mock('@/i18n', async () => {
  const { createI18n } = await import('vue-i18n')
  return {
    default: createI18n({
      legacy: false,
      locale: 'ja',
      fallbackLocale: 'en',
      messages: {
        en: (await import('@/i18n/locales/en.json')).default,
        ja: (await import('@/i18n/locales/ja.json')).default,
        'zh-CN': (await import('@/i18n/locales/zh-CN.json')).default,
        'zh-TW': (await import('@/i18n/locales/zh-TW.json')).default,
      },
    }),
  }
})
vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({
    push: mocks.routerPush,
    replace: vi.fn(),
    back: mocks.routerBack,
    afterEach: () => vi.fn(),
    onError: () => vi.fn(),
  }),
}))
vi.mock('pinia', () => ({
  storeToRefs: (store: { isAuthenticated: Ref<boolean> }) => ({
    isAuthenticated: store.isAuthenticated,
  }),
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => ({ isAuthenticated: authenticated }),
  useToastStore: () => ({ error: mocks.toastError, success: mocks.toastSuccess }),
}))
vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => ref(20),
}))
vi.mock('@/api/searchService', () => ({
  searchService: { searchPosts: mocks.searchPosts, searchAuthors: mocks.searchAuthors },
}))
vi.mock('@/api/postService', () => ({ postService: { listPosts: mocks.listPosts } }))
vi.mock('@/api/historyService', () => ({
  historyService: {
    getSearchHistory: mocks.getSearchHistory,
    getStats: mocks.getStats,
    recordSearch: mocks.recordSearch,
    deleteSearchHistory: mocks.deleteSearchHistory,
    clearSearchHistory: mocks.clearSearchHistory,
  },
}))
vi.mock('@/components/appearance', () => ({
  ControlButton: {
    props: ['disabled', 'pressed'],
    emits: ['click'],
    template:
      '<button type="button" :disabled="disabled" @click="$emit(\'click\')"><slot name="start" /><slot /><slot name="end" /></button>',
  },
  ControlGroup: { template: '<div><slot /></div>' },
  PageHeroShell: { template: '<section><slot name="heading" /><slot /></section>' },
  PageToolbar: { template: '<section><slot /></section>' },
}))
vi.mock('@/components/business/SearchBar.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/business/PostCard.vue', () => ({
  default: { props: ['post'], template: '<article class="test-post">{{ post.title }}</article>' },
}))
vi.mock('@/components/business/AuthorCard.vue', () => ({
  default: {
    props: ['author'],
    template: '<article class="test-author">{{ author.username }}</article>',
  },
}))
vi.mock('@/components/business/PostCardSkeleton.vue', () => ({
  default: { template: '<div />' },
}))
vi.mock('@/components/ui/LoadMoreSection.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/ui/Skeleton.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({ default: { template: '<span />' } }))

const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
type TestLocale = keyof typeof translations
type FailureMessage = 'common' | 'history' | 'stats'
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'en'] as const
const emptyPage = { items: [], next_cursor: null, has_more: false }

function requestCounts() {
  return {
    posts: mocks.searchPosts.mock.calls.length,
    authors: mocks.searchAuthors.mock.calls.length,
    discover: mocks.listPosts.mock.calls.length,
    history: mocks.getSearchHistory.mock.calls.length,
    stats: mocks.getStats.mock.calls.length,
    record: mocks.recordSearch.mock.calls.length,
  }
}

function failureMessage(kind: FailureMessage, locale: TestLocale) {
  return kind === 'history'
    ? translations[locale].search.historyLoadFailed
    : kind === 'stats'
      ? translations[locale].common.loadingFailed
      : translations[locale].common.error
}

function retryMessage(kind: FailureMessage, locale: TestLocale) {
  if (kind === 'common') return translations[locale].common.retry
  const label =
    kind === 'history'
      ? translations[locale].search.recentSearches
      : translations[locale].search.searchStats
  return translations[locale].journal.states.retryNamed.replace('{label}', label)
}

const render = () => mount(SearchPage, { attachTo: document.body, global: { plugins: [i18n] } })

async function switchErrorLanguages(
  wrapper: VueWrapper,
  scope: string,
  kind: FailureMessage = 'common'
) {
  const errorSelector = `${scope} .state-indicator--error`
  const description = wrapper.get(`${errorSelector} .state-indicator__description`)
  const retry = wrapper.get<HTMLButtonElement>(`${errorSelector} .state-indicator__actions button`)
  const initialRequests = requestCounts()
  expect(description.text()).toBe(failureMessage(kind, 'ja'))
  expect(retry.text()).toBe(retryMessage(kind, 'ja'))
  retry.element.focus()

  for (const locale of languageChanges) {
    i18n.global.locale.value = locale
    await nextTick()
    expect(wrapper.get(`${errorSelector} .state-indicator__description`).element).toBe(
      description.element
    )
    expect.soft(description.text()).toBe(failureMessage(kind, locale))
    expect(wrapper.get(`${errorSelector} .state-indicator__actions button`).element).toBe(
      retry.element
    )
    expect(retry.text()).toBe(retryMessage(kind, locale))
    expect(document.activeElement).toBe(retry.element)
    expect(requestCounts()).toEqual(initialRequests)
  }

  return retry
}

enableAutoUnmount(afterEach)
beforeEach(() => {
  transitionAuthSessionScope(null)
  i18n.global.locale.value = 'ja'
  route.name = 'search'
  route.query = {}
  route.fullPath = '/search'
  authenticated.value = false
  mocks.searchPosts.mockReset().mockResolvedValue(emptyPage)
  mocks.searchAuthors.mockReset().mockResolvedValue(emptyPage)
  mocks.listPosts.mockReset().mockResolvedValue(emptyPage)
  mocks.getSearchHistory.mockReset().mockResolvedValue(emptyPage)
  mocks.getStats.mockReset().mockResolvedValue({ top_searches: [] })
  mocks.recordSearch.mockReset().mockResolvedValue(undefined)
  mocks.deleteSearchHistory.mockReset().mockResolvedValue(undefined)
  mocks.clearSearchHistory.mockReset().mockResolvedValue(undefined)
  mocks.routerPush.mockReset()
  mocks.routerBack.mockReset()
  mocks.toastError.mockReset()
  mocks.toastSuccess.mockReset()
})

describe('SearchPage history actions', () => {
  it.each([
    ['history', { items: [null] }],
    ['history', { items: {} }],
    ['history', { items: [{ id: 'first', query: 'Cats', created_at: 42 }] }],
    ['history', { items: [{ id: '  ', query: 'Cats' }] }],
    ['history', { items: [{ id: 'first', query: 42 }] }],
    ['stats', { top_searches: {} }],
    ['stats', { top_searches: [null, { query: 'Cats', count: 2 }] }],
    ['stats', { top_searches: [{ query: '  ', count: 2 }] }],
    ['stats', { top_searches: [{ query: 'Cats', count: {} }] }],
  ] as const)(
    'retries only the failed panel after a malformed %s response: %j',
    async (source, broken) => {
      authenticated.value = true
      transitionAuthSessionScope('search-history-reader')
      mocks.getSearchHistory.mockResolvedValue({
        ...emptyPage,
        items: [{ id: 'valid', query: 'Dogs', created_at: '2026-12-19T00:00:00Z' }],
      })
      mocks.getStats.mockResolvedValue({ top_searches: null })
      const request = source === 'history' ? mocks.getSearchHistory : mocks.getStats
      request.mockResolvedValueOnce(broken)
      const wrapper = render()
      await flushPromises()
      const section = wrapper.get('.search-history-section')
      const panel =
        source === 'history'
          ? '.search-history-panel:first-child'
          : '.search-history-panel:last-child'
      expect(section.find('.search-history-item').exists()).toBe(source === 'stats')
      const retry = await switchErrorLanguages(wrapper, panel, source)
      await retry.trigger('click')
      await flushPromises()
      expect(section.get('.search-history-item__query').text()).toBe('Dogs')
      expect(section.get('.search-history-tag').text()).toContain('#Dogs')
      expect(mocks.getSearchHistory).toHaveBeenCalledTimes(source === 'history' ? 2 : 1)
      expect(mocks.getStats).toHaveBeenCalledTimes(source === 'stats' ? 2 : 1)
      expect(mocks.listPosts).toHaveBeenCalledOnce()
    }
  )

  it.each(['delete', 'clear'])('locks all history deletes during a pending %s', async (action) => {
    authenticated.value = true
    transitionAuthSessionScope('search-history-reader')
    const pending = Promise.withResolvers<void>()
    const deleting = action === 'delete'
    const mutation = deleting ? mocks.deleteSearchHistory : mocks.clearSearchHistory
    mutation.mockReturnValueOnce(pending.promise)
    const second = { id: 'second', query: 'Dogs', created_at: '2026-12-19T00:00:00Z' }
    mocks.getSearchHistory
      .mockResolvedValueOnce({
        ...emptyPage,
        items: [{ ...second, id: 'first', query: 'Cats' }, second],
      })
      .mockResolvedValueOnce({ ...emptyPage, items: [second] })
    const wrapper = render()
    await flushPromises()
    const section = wrapper.get('.search-history-section')
    const remove = '.search-history-item__delete'
    const trigger = section.get<HTMLButtonElement>(
      deleting ? remove : '.search-history-action:last-child'
    )
    trigger.element.focus()
    await trigger.trigger('click')
    expect(mutation).toHaveBeenCalledTimes(1)
    expect(section.findAll(remove + ':disabled')).toHaveLength(2)
    expect(section.attributes('aria-busy')).toBe('true')
    expect(document.activeElement).toBe(section.element)

    if (deleting) pending.resolve()
    else pending.reject(new Error('Clear failed'))
    await flushPromises()
    expect(section.attributes('aria-busy')).toBe('false')
    expect(section.findAll(remove + ':enabled')).toHaveLength(deleting ? 1 : 2)
    await section.get('.search-history-item:last-child ' + remove).trigger('click')
    expect(mocks.deleteSearchHistory).toHaveBeenLastCalledWith('second', expect.any(Object))
  })
})

describe('SearchPage error language', () => {
  it.each([
    {
      tab: 'posts',
      request: mocks.searchPosts,
      tabSelector: '.filter-tab:first-child',
      initialRequests: 1,
      result: { id: 'recovered-post', title: 'Recovered post' },
      resultSelector: '.posts-masonry .test-post',
      resultText: 'Recovered post',
    },
    {
      tab: 'authors',
      request: mocks.searchAuthors,
      tabSelector: '.filter-tab:last-child',
      initialRequests: 1,
      result: { id: 'recovered-author', username: 'Recovered author' },
      resultSelector: '.authors-grid .test-author',
      resultText: 'Recovered author',
    },
  ])(
    'updates the $tab first-page failure without refetching or replacing retry focus',
    async ({ request, tabSelector, initialRequests, result, resultSelector, resultText }) => {
      route.query = { q: 'editorial' }
      route.fullPath = '/search?q=editorial'
      request.mockRejectedValue(new Error('Search temporarily unavailable'))
      const wrapper = render()
      await flushPromises()
      await wrapper.get(tabSelector).trigger('click')
      await flushPromises()
      expect(request).toHaveBeenCalledTimes(initialRequests)

      const retry = await switchErrorLanguages(wrapper, '.search-results')
      const pending = Promise.withResolvers<unknown>()
      request.mockReturnValueOnce(pending.promise)
      await retry.trigger('click')
      const region = wrapper.get('.search-results')
      expect(document.activeElement).toBe(region.element)
      expect(region.attributes('aria-busy')).toBe('true')
      pending.resolve({ ...emptyPage, items: [result] })
      await flushPromises()
      expect(document.activeElement).toBe(region.element)
      expect(region.attributes('aria-busy')).toBe('false')
      expect(wrapper.find('.search-results .state-indicator--error').exists()).toBe(false)
      expect(wrapper.get(resultSelector).text()).toBe(resultText)
      expect(request).toHaveBeenCalledTimes(initialRequests + 1)
      expect(request).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: 'editorial', cursor: null }),
        expect.objectContaining({ signal: expect.any(AbortSignal), skipErrorToast: true })
      )
    }
  )

  it('does not take back focus after the reader leaves a pending retry', async () => {
    route.query = { q: 'editorial' }
    route.fullPath = '/search?q=editorial'
    const pending = Promise.withResolvers<never>()
    mocks.searchPosts
      .mockRejectedValueOnce(new Error('Offline'))
      .mockReturnValueOnce(pending.promise)
    const wrapper = render()
    await flushPromises()
    const retry = wrapper.get<HTMLButtonElement>('.search-results .state-indicator--error button')
    retry.element.focus()
    await retry.trigger('click')
    expect(document.activeElement).toBe(wrapper.get('.search-results').element)
    const tab = wrapper.get<HTMLButtonElement>('.filter-tab')
    tab.element.focus()
    pending.reject(new Error('Still offline'))
    await flushPromises()
    expect(document.activeElement).toBe(tab.element)
    await wrapper.get('.search-results .state-indicator--error button').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(tab.element)
    expect(mocks.searchPosts).toHaveBeenCalledTimes(3)
  })

  it('updates the discovery failure without refetching or replacing retry focus', async () => {
    mocks.listPosts.mockRejectedValue(new Error('Discovery temporarily unavailable'))
    const wrapper = render()
    await flushPromises()
    expect(requestCounts()).toEqual({
      posts: 0,
      authors: 0,
      discover: 1,
      history: 0,
      stats: 0,
      record: 0,
    })

    const retry = await switchErrorLanguages(wrapper, '.discover-section')
    mocks.listPosts.mockResolvedValue({
      ...emptyPage,
      items: [{ id: 'recovered-discovery', title: 'Recovered discovery' }],
    })
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.find('.discover-section .state-indicator--error').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.discover-section').element)
    expect(wrapper.get('.discover-section .test-post').text()).toBe('Recovered discovery')
    expect(requestCounts()).toEqual({
      posts: 0,
      authors: 0,
      discover: 2,
      history: 0,
      stats: 0,
      record: 0,
    })
  })

  it('updates the signed-in history failure using its dedicated message and retries only history', async () => {
    authenticated.value = true
    transitionAuthSessionScope('search-locale-reader')
    mocks.getSearchHistory.mockRejectedValue(new Error('Search history temporarily unavailable'))
    const wrapper = render()
    await flushPromises()
    expect(requestCounts()).toEqual({
      posts: 0,
      authors: 0,
      discover: 1,
      history: 1,
      stats: 1,
      record: 0,
    })

    const retry = await switchErrorLanguages(wrapper, '.search-history-section', 'history')
    mocks.getSearchHistory.mockResolvedValue({
      ...emptyPage,
      items: [
        { id: 'recovered-history', query: 'Recovered query', created_at: '2026-12-19T00:00:00Z' },
      ],
    })
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.find('.search-history-section .state-indicator--error').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.search-history-section').element)
    expect(wrapper.get('.search-history-item__query').text()).toBe('Recovered query')
    expect(requestCounts()).toEqual({
      posts: 0,
      authors: 0,
      discover: 1,
      history: 2,
      stats: 1,
      record: 0,
    })
  })
})
