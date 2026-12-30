import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { KeepAlive } from 'vue'
import { createMemoryHistory, createRouter, createWebHistory, RouterView } from 'vue-router'
import { expect, it, onTestFinished, vi } from 'vitest'
import { useAuthStore, useToastStore } from '@/stores'
import { ApiError, type RequestConfig } from '@/api/client'
import { useSettingsStore } from '@/stores/settings'
import SearchPage from '../SearchPage.vue'

const { get, remove, post } = vi.hoisted(() => ({
  get: vi.fn<(endpoint: string, config?: RequestConfig) => Promise<unknown>>(),
  remove: vi.fn<(endpoint: string, options?: unknown) => Promise<void>>(),
  post: vi.fn<(endpoint: string, body?: unknown) => Promise<void>>(),
}))

vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>()
  return { ...actual, apiClient: { ...actual.apiClient, get, delete: remove, post } }
})

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({ default: { template: '<span />' } }))

vi.mock('@/components/business/PostCard.vue', () => ({
  default: { props: ['post'], template: '<button>{{ post.title }}</button>' },
}))

vi.mock('@/components/business/AuthorCard.vue', () => ({
  default: {
    props: ['author'],
    template: '<button class="author-card">{{ author.username }}</button>',
  },
}))

it('recovers from a repeated search query and retries a failed search from the page', async () => {
  const term = 'editorial'
  const collection = { items: [], has_more: false, next_cursor: null }
  const searchTerms: Array<string | null> = []
  get.mockImplementation(async (endpoint) => {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    switch (pathname) {
      case '/posts':
      case '/search/authors':
        return collection
      case '/search/posts':
        searchTerms.push(searchParams.get('q'))
        if (searchTerms.length === 1) throw new Error('Search temporarily unavailable')
        return { ...collection, items: [{ id: 'post-1', title: 'Recovered post' }] }
      default:
        throw new Error(`Unexpected request: ${endpoint}`)
    }
  })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: SearchPage }],
  })
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: { common: { retry: 'Retry' } } },
    missingWarn: false,
    fallbackWarn: false,
  })
  await router.push('/search?q=first&q=second')
  await router.isReady()

  const historyKey = 'search_history'
  const previousHistory = localStorage.getItem(historyKey)
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network'))
  let wrapper: VueWrapper | undefined
  try {
    wrapper = mount(SearchPage, { global: { plugins: [router, createPinia(), i18n] } })
    await flushPromises()
    const input = wrapper.get<HTMLInputElement>('.search-bar-main .search-input')
    expect(input.element.value).toBe('')
    expect(wrapper.find('.search-empty').exists()).toBe(true)
    expect(get.mock.calls.map(([endpoint]) => endpoint.split('?')[0])).toEqual(['/posts'])

    await input.setValue(term)
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(router.currentRoute.value.query).toEqual({ q: term })
    expect(searchTerms).toEqual([term])
    const retry = wrapper.get('.search-content .state-indicator--error button')
    expect(retry.text()).toBe('Retry')
    await retry.trigger('click')
    await flushPromises()

    expect(searchTerms).toEqual([term, term])
    expect(wrapper.get('.posts-masonry__item').text()).toBe('Recovered post')
    expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    try {
      wrapper?.unmount()
    } finally {
      fetch.mockRestore()
      if (previousHistory === null) {
        localStorage.removeItem(historyKey)
      } else {
        localStorage.setItem(historyKey, previousHistory)
      }
    }
  }
})

it('keeps search results visible and retries the same page after loading more fails', async () => {
  const cursors: Array<string | null> = []
  let resolveRetry!: (value: unknown) => void
  const retryPage = new Promise<unknown>((resolve) => {
    resolveRetry = resolve
  })
  get.mockReset().mockImplementation(async (endpoint) => {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    if (pathname === '/search/authors') {
      return { items: [], has_more: false, next_cursor: null }
    }
    if (pathname !== '/search/posts') throw new Error(`Unexpected request: ${endpoint}`)
    const cursor = searchParams.get('cursor')
    cursors.push(cursor)
    if (!cursor) {
      return {
        items: [{ id: 'post-1', title: 'First result' }],
        has_more: true,
        next_cursor: 'page-2',
      }
    }
    if (cursors.length === 2) throw new Error('Next page temporarily unavailable')
    return retryPage
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: SearchPage }],
  })
  const hint = 'The next page could not load. Keep browsing or retry.'
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: {
        common: { retry: 'Retry', loadMore: 'Load more' },
        journal: { browse: { moreRetryHint: hint } },
      },
    },
    missingWarn: false,
    fallbackWarn: false,
  })
  await router.push('/search?q=editorial')
  await router.isReady()
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network'))
  let wrapper: VueWrapper | undefined
  try {
    const page = mount(SearchPage, { global: { plugins: [router, createPinia(), i18n] } })
    wrapper = page
    await flushPromises()
    await page.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(page.get('.posts-masonry').text()).toContain('First result')
    expect(page.get('.sentinel-error[role="status"]').text()).toBe(hint)
    expect(page.get('.load-more-btn').text()).toBe('Retry')
    expect(page.find('.state-indicator--error').exists()).toBe(false)
    expect(cursors).toEqual([null, 'page-2'])

    await page.get('.load-more-btn').trigger('click')
    await page.get('.load-more-btn').trigger('click')
    expect(cursors).toEqual([null, 'page-2', 'page-2'])
    expect(page.get('.sentinel-error').text()).toBe('')
    resolveRetry({
      items: [{ id: 'post-2', title: 'Recovered result' }],
      has_more: false,
      next_cursor: null,
    })
    await flushPromises()

    expect(page.findAll('.posts-masonry__item').map((item) => item.text())).toEqual([
      'First result',
      'Recovered result',
    ])
    expect(page.find('.load-more-btn').exists()).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    wrapper?.unmount()
    fetch.mockRestore()
    get.mockReset()
  }
})

it('returns to the previous search then replaces the direct entry with home', async () => {
  get.mockReset().mockResolvedValue({ items: [], has_more: false, next_cursor: null })
  const frame = document.createElement('iframe')
  frame.src = '/search?q=first'
  document.body.append(frame)
  const browser = frame.contentWindow!
  vi.stubGlobal('window', browser)
  vi.stubGlobal('history', browser.history)
  vi.stubGlobal('location', browser.location)
  const history = createWebHistory()
  const router = createRouter({
    history,
    routes: [
      { path: '/', name: 'home', component: { template: '<main>Home</main>' } },
      { path: '/search', name: 'search', component: SearchPage },
    ],
  })
  const i18n = createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false })
  let wrapper: VueWrapper | undefined
  try {
    wrapper = mount(RouterView, { global: { plugins: [router, createPinia(), i18n] } })
    await router.isReady()
    expect(router.currentRoute.value.fullPath).toBe('/search?q=first')
    await router.push('/search?q=second')
    await flushPromises()
    expect(wrapper.get('.search-query-info strong').text()).toBe('"second"')

    await wrapper.get('.back-btn').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/search?q=first'))
    expect(browser.history.length).toBe(2)
    await wrapper.get('.back-btn').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/')
    expect(browser.history.length).toBe(2)
    router.forward()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/search?q=second'))
  } finally {
    wrapper?.unmount()
    history.destroy()
    vi.unstubAllGlobals()
    frame.remove()
    get.mockReset()
  }
})

async function mountHistoryPage(outcome: 'cleared' | 'rejected' | 'unavailable') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: SearchPage }],
  })
  const i18n = createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false })
  await router.push('/search')
  const pinia = createPinia()
  const guestHistory = JSON.stringify(['Local term'])
  const previous = localStorage.getItem('search_history')
  const empty = { items: [], has_more: false, next_cursor: null }
  const created_at = '2026-10-01T00:00:00Z'
  let items = [{ id: 'entry', query: 'Account term', created_at }]
  get.mockReset().mockImplementation(async (endpoint) => {
    const path = endpoint.split('?')[0]
    if (path === '/history/search') {
      if (outcome === 'unavailable') throw new Error('History unavailable')
      return { ...empty, items }
    }
    if (path === '/history/stats') return { search_history_count: items.length, top_searches: [] }
    if (path === '/posts' || path === '/search/posts' || path === '/search/authors') return empty
    throw new Error('Unexpected request: ' + endpoint)
  })
  remove.mockReset().mockImplementation(async () => {
    if (outcome === 'rejected') throw new Error('Clear failed')
    items = []
  })
  post.mockReset().mockResolvedValue(undefined)
  localStorage.setItem('search_history', guestHistory)
  const page = mount(SearchPage, { global: { plugins: [router, pinia, i18n] } })
  onTestFinished(() => {
    page.unmount()
    useToastStore(pinia).clear()
    if (previous === null) localStorage.removeItem('search_history')
    else localStorage.setItem('search_history', previous)
  })
  const auth = useAuthStore(pinia)
  const input = page.get('.search-bar-main .search-input')
  const options = () => page.findAll('.dropdown-item').map((item) => item.text())
  await input.trigger('focus')
  expect(options()).toEqual([])

  auth.user = { id: 'reader', username: 'Reader', email: 'reader@example.invalid', created_at }
  auth.isInitialized = true
  await flushPromises()

  async function clearAccountHistory() {
    expect(page.get('.search-history-item__query').text()).toBe('Account term')
    expect(options()).toEqual(['Account term'])
    await page.get('.search-history-action:last-child').trigger('click')
    await flushPromises()
    expect(remove).toHaveBeenCalledExactlyOnceWith('/history/search', expect.anything())
    await input.trigger('focus')
  }

  async function checkGuestHistory() {
    expect(page.find('.clear-history-btn').exists()).toBe(false)
    expect(localStorage.getItem('search_history')).toBe(guestHistory)
    auth.user = null
    await flushPromises()
    expect(options()).toEqual(['Local term'])
    expect(input.attributes('aria-activedescendant')).toBeUndefined()
    await page.get('.clear-history-btn').trigger('click')
    expect(options()).toEqual([])
    expect(localStorage.getItem('search_history')).toBeNull()
    expect(remove).toHaveBeenCalledTimes(outcome === 'unavailable' ? 0 : 1)
  }

  return { page, router, input, options, guestHistory, clearAccountHistory, checkGuestHistory }
}

it('clears account suggestions and keeps subsequent account searches out of guest history', async () => {
  const { router, input, options, guestHistory, clearAccountHistory, checkGuestHistory } =
    await mountHistoryPage('cleared')
  await clearAccountHistory()
  expect(options()).toEqual([])
  expect(localStorage.getItem('search_history')).toBe(guestHistory)
  await input.setValue('New account query')
  await input.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(router.currentRoute.value.query['q']).toBe('New account query')
  expect(post).toHaveBeenCalledTimes(1)
  expect(localStorage.getItem('search_history')).toBe(guestHistory)
  await router.push('/search')
  await flushPromises()
  await input.trigger('focus')
  await checkGuestHistory()
})

it('keeps account suggestions after a rejected clear and resets keyboard selection on logout', async () => {
  const { input, options, clearAccountHistory, checkGuestHistory } =
    await mountHistoryPage('rejected')
  await clearAccountHistory()
  expect(options()).toEqual(['Account term'])
  await input.trigger('keydown', { key: 'ArrowDown' })
  expect(input.attributes('aria-activedescendant')).toBeTruthy()
  await checkGuestHistory()
})

it('does not substitute guest suggestions when account history is unavailable', async () => {
  const { page, input, options, checkGuestHistory } = await mountHistoryPage('unavailable')
  expect(page.find('.state-indicator--error').exists()).toBe(true)
  await input.trigger('focus')
  expect(options()).toEqual([])
  await checkGuestHistory()
})

it('loads additional author results in the author search tab', async () => {
  get.mockReset()
  const authorCursors: Array<string | null> = []
  get.mockImplementation(async (endpoint) => {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    if (pathname === '/search/posts') return { items: [], has_more: false, next_cursor: null }
    if (pathname !== '/search/authors') throw new Error(`Unexpected request: ${endpoint}`)

    authorCursors.push(searchParams.get('cursor'))
    if (authorCursors.length === 1) {
      return {
        items: [{ id: 'author-1', username: 'First author' }],
        has_more: true,
        next_cursor: 'author-cursor-2',
      }
    }
    return {
      items: [{ id: 'author-2', username: 'Second author' }],
      has_more: false,
      next_cursor: null,
    }
  })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: SearchPage }],
  })
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: { common: { retry: 'Retry' } } },
    missingWarn: false,
    fallbackWarn: false,
  })
  await router.push('/search?q=artists')
  await router.isReady()

  let wrapper: VueWrapper | undefined
  try {
    wrapper = mount(SearchPage, { global: { plugins: [router, createPinia(), i18n] } })
    await flushPromises()
    await wrapper.findAll('.filter-tab')[1]?.trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.author-card')).toHaveLength(1)
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(authorCursors).toEqual([null, 'author-cursor-2'])
    expect(wrapper.findAll('.author-card').map((card) => card.text())).toEqual([
      'First author',
      'Second author',
    ])
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
  } finally {
    wrapper?.unmount()
  }
})

async function mountCachedSearch(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/search', name: 'search', component: SearchPage },
      { path: '/other', component: { template: '<p>Other page</p>' } },
    ],
  })
  const pinia = createPinia()
  const settings = useSettingsStore(pinia)
  settings.updateSetting('postsPerPage', 30)
  const i18n = createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false })
  await router.push(path)
  await router.isReady()
  const wrapper = mount(
    {
      components: { KeepAlive, RouterView },
      template:
        '<RouterView v-slot="{ Component }"><KeepAlive><component :is="Component" /></KeepAlive></RouterView>',
    },
    { attachTo: document.body, global: { plugins: [router, pinia, i18n] } }
  )
  return { router, settings, wrapper }
}

function setSearchViewport(width: number) {
  vi.stubGlobal('innerWidth', width)
  window.dispatchEvent(new Event('resize'))
}

function searchRequests() {
  return get.mock.calls.map(([endpoint]) => new URL(endpoint, 'https://fixture.invalid'))
}

it.each(['posts', 'authors'])(
  'retries %s at the same cursor after receiving a broken row',
  async (tab) => {
    get.mockReset()
    const cursors: Array<string | null> = []
    const row = (id: string) => ({ id, title: id, username: id })
    const end = { has_more: false, next_cursor: null }
    get.mockImplementation(async (endpoint) => {
      const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
      if (pathname !== '/search/' + tab) return { ...end, items: [] }
      cursors.push(searchParams.get('cursor'))
      if (cursors.length === 1) return { items: [row('first')], has_more: true, next_cursor: 'A' }
      if (cursors.length === 2) {
        const items = [row('partial'), tab === 'posts' ? null : row('  ')]
        return { items, has_more: true, next_cursor: 'B' }
      }
      return { ...end, items: [row('recovered'), row('last')] }
    })
    const { wrapper } = await mountCachedSearch('/search?q=editorial')
    try {
      await flushPromises()
      if (tab === 'authors') await wrapper.get('.filter-tab:last-child').trigger('click')
      const rows = () =>
        wrapper.findAll('.posts-masonry__item, .authors-grid > *').map((item) => item.text())
      const more = wrapper.get<HTMLButtonElement>('.load-more-btn')
      more.element.focus()
      await more.trigger('click')
      await flushPromises()
      expect(rows()).toEqual(['first'])
      expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
      expect(document.activeElement).toBe(more.element)
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(cursors).toEqual([null, 'A', 'A'])
      expect(rows()).toEqual(['first', 'recovered', 'last'])
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
      expect(document.activeElement).toBe(wrapper.findAll('.search-results button')[1]?.element)
    } finally {
      wrapper.unmount()
    }
  }
)

it.each([false, true])('handles focus at the end of empty results (moved: %s)', async (moved) => {
  get.mockReset()
  const empty = { items: [], has_more: false, next_cursor: null }
  const lastPage = Promise.withResolvers<typeof empty>()
  get.mockImplementation(async (endpoint) => {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    if (pathname !== '/search/posts') return empty
    if (searchParams.has('cursor')) return lastPage.promise
    return { items: [], has_more: true, next_cursor: 'A' }
  })
  const { wrapper } = await mountCachedSearch('/search?q=editorial')
  try {
    await flushPromises()
    const more = wrapper.get<HTMLButtonElement>('.load-more-btn')
    more.element.focus()
    await more.trigger('click')
    expect(document.activeElement).toBe(more.element)
    const tab = wrapper.get<HTMLButtonElement>('.filter-tab')
    if (moved) tab.element.focus()
    lastPage.resolve(empty)
    await flushPromises()
    expect(wrapper.find('.state-indicator--empty').exists()).toBe(true)
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    expect(document.activeElement).toBe(
      moved ? tab.element : wrapper.get('.search-results').element
    )
  } finally {
    lastPage.resolve(empty)
    wrapper.unmount()
  }
})

it.each(['posts', 'authors'])(
  'continues an empty first page of %s until results or the end',
  async (tab) => {
    get.mockReset()
    const empty = { items: [], has_more: false, next_cursor: null }
    get.mockImplementation(async (endpoint) => {
      const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
      if (pathname !== `/search/${tab}` || searchParams.get('q') === 'empty') return empty
      if (!searchParams.has('cursor'))
        return { items: [], has_more: true, next_cursor: 'next-page' }
      return { ...empty, items: [{ id: 'found', username: 'found', title: 'found' }] }
    })
    const { wrapper, router } = await mountCachedSearch('/search?q=editorial')
    try {
      await flushPromises()
      if (tab === 'authors') {
        await wrapper.findAll('.filter-tab')[1]?.trigger('click')
        await flushPromises()
      }
      expect(wrapper.find('.state-indicator--empty').exists()).toBe(false)
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(
        searchRequests()
          .filter((request) => request.pathname === `/search/${tab}`)
          .map((request) => request.searchParams.get('cursor'))
      ).toEqual([null, 'next-page'])
      expect(wrapper.get(tab === 'posts' ? '.posts-masonry__item' : '.author-card').text()).toBe(
        'found'
      )
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)

      await router.push('/search?q=empty')
      await flushPromises()
      expect(wrapper.find('.state-indicator--empty').exists()).toBe(true)
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  }
)

it.each(['/other', '/other?q=unrelated'])(
  'retains search results and the next cursor after visiting %s',
  async (otherPath) => {
    get.mockReset()
    const emptyPage = { items: [], has_more: false, next_cursor: null }
    get.mockImplementation(async (endpoint) => {
      const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
      if (pathname !== '/search/posts') return emptyPage

      return searchParams.get('cursor') === 'cursor-2'
        ? { ...emptyPage, items: [{ id: 'post-2', title: 'Second post' }] }
        : {
            items: [{ id: 'post-1', title: 'First post' }],
            has_more: true,
            next_cursor: 'cursor-2',
          }
    })
    const { router, wrapper } = await mountCachedSearch('/search?q=editorial')
    try {
      await flushPromises()
      const firstCard = wrapper.get('.posts-masonry__item').element
      expect(firstCard.textContent).toBe('First post')
      expect(searchRequests().map((request) => request.pathname)).toEqual([
        '/search/posts',
        '/search/authors',
      ])

      await router.push(otherPath)
      await flushPromises()
      expect(wrapper.text()).toBe('Other page')
      expect(get).toHaveBeenCalledTimes(2)

      await router.push('/search?q=editorial')
      await flushPromises()
      expect(wrapper.get('.posts-masonry__item').element).toBe(firstCard)
      expect(get).toHaveBeenCalledTimes(2)

      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(searchRequests().at(-1)?.searchParams.get('cursor')).toBe('cursor-2')
      expect(wrapper.findAll('.posts-masonry__item').map((item) => item.text())).toEqual([
        'First post',
        'Second post',
      ])
    } finally {
      wrapper.unmount()
    }
  }
)

it.each(['editorial', 'travel'])(
  'applies the current page size once on returning to search for %s',
  async (term) => {
    get.mockReset()
    get.mockResolvedValue({ items: [], has_more: false, next_cursor: null })
    setSearchViewport(1024)
    const { router, wrapper } = await mountCachedSearch('/search?q=editorial')
    try {
      await flushPromises()
      expect(searchRequests()[0]?.searchParams.get('limit')).toBe('30')

      await router.push('/other')
      await flushPromises()
      setSearchViewport(600)
      await flushPromises()
      expect(get).toHaveBeenCalledTimes(2)

      await router.push({ name: 'search', query: { q: term } })
      await flushPromises()
      const postSearches = searchRequests().filter(
        (request) => request.pathname === '/search/posts'
      )
      expect(
        postSearches.map(({ searchParams }) => [searchParams.get('q'), searchParams.get('limit')])
      ).toEqual([
        ['editorial', '30'],
        [term, '20'],
      ])
      expect(searchRequests().some((request) => request.pathname === '/posts')).toBe(false)
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
    }
  }
)

it.each([
  ['posts', 'pending'],
  ['authors', 'pending'],
  ['posts', 'timeout'],
  ['authors', 'timeout'],
])(
  'keeps the loaded %s pages when the original limit returns (replacement: %s)',
  async (tab, replacement) => {
    get.mockReset()
    const pending = Promise.withResolvers<unknown>()
    const originalLimit = tab === 'posts' ? '30' : '20'
    const otherLimit = tab === 'posts' ? '20' : '10'
    const calls: Array<[string | null, string | null]> = []
    const page = (id: string, next: string | null) => ({
      items: [{ id, title: id, username: id }],
      next_cursor: next,
      has_more: next !== null,
    })
    get.mockImplementation(async (endpoint) => {
      const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
      if (pathname !== '/search/' + tab) return { items: [], has_more: false, next_cursor: null }
      const limit = searchParams.get('limit')
      const cursor = searchParams.get('cursor')
      calls.push([limit, cursor])
      if (limit === otherLimit) return pending.promise
      if (cursor === 'B') return page('third', null)
      return cursor === 'A' ? page('second', 'B') : page('first', 'A')
    })
    setSearchViewport(1024)
    const { wrapper, settings } = await mountCachedSearch('/search?q=editorial')
    const rows = () =>
      wrapper.findAll('.posts-masonry__item, .authors-grid > *').map((item) => item.text())
    try {
      await flushPromises()
      if (tab === 'authors') await wrapper.get('.filter-tab:last-child').trigger('click')
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(rows()).toEqual(['first', 'second'])
      if (tab === 'posts') setSearchViewport(600)
      else settings.updateSetting('postsPerPage', 10)
      await flushPromises()
      if (replacement === 'timeout') {
        pending.reject(new ApiError('timeout', 408))
        await flushPromises()
      }
      expect(rows()).toEqual(['first', 'second'])
      expect(wrapper.find('.state-indicator--error button').exists()).toBe(
        replacement === 'timeout'
      )
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
      if (tab === 'posts') setSearchViewport(1024)
      else settings.updateSetting('postsPerPage', 30)
      await flushPromises()
      if (replacement === 'pending') pending.resolve(page('stale', null))
      await flushPromises()

      expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
      expect(calls).toEqual([
        [originalLimit, null],
        [originalLimit, 'A'],
        [otherLimit, null],
      ])
      expect(rows()).toEqual(['first', 'second'])
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(calls.at(-1)).toEqual([originalLimit, 'B'])
      expect(rows()).toEqual(['first', 'second', 'third'])
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
    }
  }
)

it.each(['posts', 'authors'])(
  'retries a resized %s search from the first page and drops old rows on access denial',
  async (tab) => {
    get.mockReset()
    const calls: Array<[string | null, string | null]> = []
    get.mockImplementation(async (endpoint) => {
      const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
      if (pathname !== '/search/' + tab) return { items: [], has_more: false, next_cursor: null }
      calls.push([searchParams.get('limit'), searchParams.get('cursor')])
      if (calls.length === 2) throw new ApiError('offline', 503)
      if (calls.length === 4) throw new ApiError('forbidden', 403)
      const id = calls.length === 1 ? 'original' : 'replacement'
      return { items: [{ id, title: id, username: id }], has_more: false, next_cursor: null }
    })
    const { wrapper, settings } = await mountCachedSearch('/search?q=editorial')
    const rows = () =>
      wrapper.findAll('.posts-masonry__item, .authors-grid > *').map((item) => item.text())
    try {
      await flushPromises()
      if (tab === 'authors') await wrapper.get('.filter-tab:last-child').trigger('click')
      settings.updateSetting('postsPerPage', 10)
      await flushPromises()
      expect(rows()).toEqual(['original'])
      const retry = wrapper.get<HTMLButtonElement>('.state-indicator--error button')
      retry.element.focus()
      await retry.trigger('click')
      await flushPromises()
      expect(calls.slice(1)).toEqual([
        ['10', null],
        ['10', null],
      ])
      expect(rows()).toEqual(['replacement'])
      expect(document.activeElement).toBe(wrapper.get('.search-results').element)
      settings.updateSetting('postsPerPage', 30)
      await flushPromises()
      expect(rows()).toEqual([])
      expect(wrapper.find('.state-indicator--error button').exists()).toBe(true)
    } finally {
      wrapper.unmount()
    }
  }
)

it('keeps the guest limit of completed results when a resize is cancelled after headers', async () => {
  get.mockReset()
  const pending = Promise.withResolvers<unknown>()
  const page = { items: [{ id: 'first', title: 'First' }], has_more: false, next_cursor: null }
  let signal: AbortSignal | null | undefined
  get.mockImplementation(async (endpoint, config) => {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    if (pathname !== '/search/posts') return { ...page, items: [] }
    const resized = searchParams.get('limit') === '20'
    config?.onResponseHeaders?.(
      new Headers({ 'X-Content-Tier': 'guest', 'X-Content-Limit': resized ? '5' : '1' })
    )
    if (!resized) return page
    signal = config?.signal
    return pending.promise
  })
  setSearchViewport(1024)
  const { wrapper } = await mountCachedSearch('/search?q=editorial')
  try {
    await flushPromises()
    expect(wrapper.find('.login-hint').exists()).toBe(true)
    setSearchViewport(600)
    await flushPromises()
    expect(wrapper.find('.login-hint').exists()).toBe(true)
    setSearchViewport(1024)
    await flushPromises()
    expect(signal?.aborted).toBe(true)
    expect(get).toHaveBeenCalledTimes(3)
    expect(wrapper.find('.end-indicator').exists()).toBe(true)
    expect(wrapper.find('.login-hint').exists()).toBe(true)
  } finally {
    pending.resolve(page)
    wrapper.unmount()
    vi.unstubAllGlobals()
  }
})

it.each([true, false])(
  'waits for a resized post search before showing pagination (has more: %s)',
  async (hasMore) => {
    get.mockReset()
    const replacement = Promise.withResolvers<unknown>()
    const emptyPage = { items: [], has_more: false, next_cursor: null }
    get.mockImplementation(async (endpoint) => {
      const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
      if (pathname !== '/search/posts') return emptyPage
      if (searchParams.get('cursor') === 'resized-next') {
        return { ...emptyPage, items: [{ id: 'last', title: 'Last post' }] }
      }
      if (searchParams.get('limit') === '20') return replacement.promise
      return {
        items: [{ id: 'original', title: 'Original post' }],
        has_more: true,
        next_cursor: 'original-next',
      }
    })
    setSearchViewport(1024)
    const { wrapper } = await mountCachedSearch('/search?q=editorial')
    try {
      await flushPromises()
      const originalCard = wrapper.get('.posts-masonry__item').element
      expect(wrapper.find('.load-more-btn').exists()).toBe(true)

      setSearchViewport(600)
      await flushPromises()
      expect(
        searchRequests()
          .filter((request) => request.pathname === '/search/posts')
          .map(({ searchParams }) => [searchParams.get('limit'), searchParams.get('cursor')])
      ).toEqual([
        ['30', null],
        ['20', null],
      ])
      expect(wrapper.get('.posts-masonry__item').element).toBe(originalCard)
      expect(wrapper.find('.end-indicator').exists()).toBe(false)
      expect(wrapper.find('.load-more-section').exists()).toBe(false)

      replacement.resolve({
        items: [{ id: 'resized', title: 'Resized post' }],
        has_more: hasMore,
        next_cursor: hasMore ? 'resized-next' : null,
      })
      await flushPromises()
      expect(wrapper.get('.posts-masonry__item').text()).toBe('Resized post')
      expect(wrapper.find('.end-indicator').exists()).toBe(!hasMore)
      expect(wrapper.find('.load-more-btn').exists()).toBe(hasMore)
      if (hasMore) {
        await wrapper.get('.load-more-btn').trigger('click')
        await flushPromises()
      }
      expect(searchRequests().at(-1)?.searchParams.get('cursor')).toBe(
        hasMore ? 'resized-next' : null
      )
      expect(wrapper.findAll('.posts-masonry__item').map((item) => item.text())).toEqual(
        hasMore ? ['Resized post', 'Last post'] : ['Resized post']
      )
      expect(wrapper.find('.end-indicator').exists()).toBe(true)
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
    }
  }
)

it('reloads cached discovery only when its request limit changes', async () => {
  get.mockReset()
  get.mockResolvedValue({ items: [], has_more: false, next_cursor: null })
  setSearchViewport(1024)
  const { router, settings, wrapper } = await mountCachedSearch('/search')
  try {
    await flushPromises()
    expect(searchRequests()[0]?.searchParams.get('limit')).toBe('12')

    await router.push('/other')
    await flushPromises()
    setSearchViewport(600)
    await flushPromises()
    expect(get).toHaveBeenCalledTimes(1)

    await router.push('/search')
    await flushPromises()
    expect(get).toHaveBeenCalledTimes(1)

    settings.updateSetting('postsPerPage', 10)
    await flushPromises()
    expect(
      searchRequests().map(({ pathname, searchParams }) => [pathname, searchParams.get('limit')])
    ).toEqual([
      ['/posts', '12'],
      ['/posts', '10'],
    ])
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
  }
})

it.each(['stay', 'back'])('handles %s during a pending search', async (action) => {
  let resolveNextPosts!: (value: unknown) => void
  let resolveNextAuthors!: (value: unknown) => void
  const nextPosts = new Promise<unknown>((resolve) => {
    resolveNextPosts = resolve
  })
  const nextAuthors = new Promise<unknown>((resolve) => {
    resolveNextAuthors = resolve
  })

  get.mockImplementation(async (endpoint) => {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    const term = searchParams.get('q')
    if (pathname === '/search/posts') {
      if (term === 'old') {
        return {
          items: [{ id: 'post-old', title: 'Old query post' }],
          has_more: true,
          next_cursor: 'more-posts',
        }
      }
      return nextPosts
    }
    if (pathname === '/search/authors') {
      if (term === 'old') {
        return {
          items: [{ id: 'author-old', username: 'Old query author' }],
          has_more: true,
          next_cursor: 'more-authors',
        }
      }
      return nextAuthors
    }
    throw new Error(`Unexpected request: ${endpoint}`)
  })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: SearchPage }],
  })
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: { search: { resultsFor: 'Results for' } } },
    missingWarn: false,
    fallbackWarn: false,
  })
  await router.push('/search?q=old')
  await router.isReady()

  let wrapper: VueWrapper | undefined
  try {
    const page = mount(SearchPage, { global: { plugins: [router, createPinia(), i18n] } })
    wrapper = page
    await flushPromises()

    expect(page.find('.posts-masonry').text()).toContain('Old query post')
    const authorTab = page.findAll('.filter-tab').at(1)
    if (!authorTab) throw new Error('Author tab was not rendered')
    await authorTab.trigger('click')
    expect(page.find('.authors-grid').text()).toContain('Old query author')

    await router.push('/search?q=new')
    await flushPromises()

    expect(page.get('.search-query-info strong').text()).toBe('"new"')
    expect(page.find('.search-results').text()).not.toContain('Old query post')
    expect(page.find('.search-results').text()).not.toContain('Old query author')
    expect(page.find('.author-skeleton').exists()).toBe(true)

    const back = action === 'back'
    if (back) {
      router.back()
      await flushPromises()
    }
    expect(page.get('.search-query-info strong').text()).toBe(back ? '"old"' : '"new"')

    resolveNextAuthors({
      items: [{ id: 'author-new', username: 'New query author' }],
      has_more: false,
      next_cursor: null,
    })
    resolveNextPosts({
      items: [{ id: 'post-new', title: 'New query post' }],
      has_more: false,
      next_cursor: null,
    })
    await flushPromises()

    expect(page.get('.authors-grid').text()).toContain(
      back ? 'Old query author' : 'New query author'
    )
    expect(page.find('.load-more-btn').exists()).toBe(back)
    const postsTab = page.findAll('.filter-tab').at(0)
    if (!postsTab) throw new Error('Posts tab was not rendered')
    await postsTab.trigger('click')
    expect(page.get('.posts-masonry').text()).toContain(back ? 'Old query post' : 'New query post')
    expect(page.find('.load-more-btn').exists()).toBe(back)
  } finally {
    wrapper?.unmount()
  }
})

it('preserves authors when loading the next page fails and retries without duplicates', async () => {
  const empty = { items: [], has_more: false, next_cursor: null }
  const cursors: Array<string | null> = []
  get.mockImplementation(async (endpoint) => {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    if (pathname === '/search/posts') return empty
    if (pathname !== '/search/authors') throw new Error(`Unexpected request: ${endpoint}`)

    const cursor = searchParams.get('cursor')
    cursors.push(cursor)
    if (cursor === null) {
      return {
        items: [{ id: 'author-first', username: 'First author' }],
        has_more: true,
        next_cursor: 'author-cursor-2',
      }
    }
    if (cursors.length === 2) throw new Error('Next page temporarily unavailable')
    return {
      ...empty,
      items: [
        { id: 'author-first', username: 'Duplicate author' },
        { id: 'author-second', username: 'Second author' },
      ],
    }
  })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: SearchPage }],
  })
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: {
        common: { retry: 'Retry', loadMore: 'Load more' },
        journal: { browse: { moreRetryHint: 'Could not load more' } },
      },
    },
    missingWarn: false,
    fallbackWarn: false,
  })
  await router.push('/search?q=authors')

  const page = mount(SearchPage, { global: { plugins: [router, createPinia(), i18n] } })
  try {
    await flushPromises()
    const authorTab = page.findAll('.filter-tab').at(1)
    if (!authorTab) throw new Error('Author tab was not rendered')
    await authorTab.trigger('click')
    expect(page.findAll('.author-card').map((card) => card.text())).toEqual(['First author'])

    const nextPage = page.get('.load-more-btn')
    expect(nextPage.text()).toBe('Load more')
    await nextPage.trigger('click')
    await flushPromises()

    expect(page.findAll('.author-card').map((card) => card.text())).toEqual(['First author'])
    expect(page.get('.load-more-section [role="status"]').text()).toBe('Could not load more')
    expect(nextPage.text()).toBe('Retry')
    await nextPage.trigger('click')
    await flushPromises()

    expect(cursors).toEqual([null, 'author-cursor-2', 'author-cursor-2'])
    expect(page.findAll('.author-card').map((card) => card.text())).toEqual([
      'First author',
      'Second author',
    ])
    expect(page.find('.load-more-btn').exists()).toBe(false)
  } finally {
    page.unmount()
  }
})
