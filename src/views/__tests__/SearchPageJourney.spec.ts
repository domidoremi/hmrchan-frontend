import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter, createWebHistory, RouterView } from 'vue-router'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'
import { useSettingsStore, useAuthStore, useToastStore } from '@/stores'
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
  default: { props: ['post'], template: '<article>{{ post.title }}</article>' },
}))

vi.mock('@/components/business/AuthorCard.vue', () => ({
  default: {
    props: ['author'],
    emits: ['click'],
    template:
      '<button class="author-card-fixture author-card-stub" :data-platform="author.platform" :data-verified="author.is_verified" @click="$emit(\'click\', author.id)">{{ author.id }}</button>',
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

it('treats blank links as discovery and searches once per trimmed query', async () => {
  get.mockReset().mockResolvedValue({ items: [] })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: SearchPage }],
  })
  const i18n = createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false })
  await router.push('/search?q=+%20%E3%80%80')
  const wrapper = mount(SearchPage, { global: { plugins: [router, createPinia(), i18n] } })
  try {
    await flushPromises()
    const input = wrapper.get<HTMLInputElement>('.search-input')
    expect(input.element.value).toBe('')
    expect(wrapper.find('.search-empty').exists()).toBe(true)
    expect(get.mock.calls.map(([url]) => url.split('?')[0])).toEqual(['/posts'])

    const term = 'summer  sky'
    await router.push({ name: 'search', query: { q: `  ${term} ` } })
    await flushPromises()
    expect(input.element.value).toBe(term)
    expect(wrapper.get('.search-query-info strong').text()).toBe(`"${term}"`)
    await router.push({ name: 'search', query: { q: term } })
    await flushPromises()
    const requests = get.mock.calls.slice(1).map(([endpoint]) => {
      const url = new URL(endpoint, 'https://fixture.invalid')
      return [url.pathname, url.searchParams.get('q')]
    })
    expect(requests).toEqual([
      ['/search/posts', term],
      ['/search/authors', term],
    ])
  } finally {
    wrapper.unmount()
  }
})

it('cancels a manual discovery refresh when a search starts', async () => {
  const refresh = Promise.withResolvers<unknown>()
  get.mockReset().mockResolvedValue({ items: [] })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: SearchPage }],
  })
  const i18n = createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false })
  await router.push('/search')
  await router.isReady()
  const wrapper = mount(SearchPage, { global: { plugins: [router, createPinia(), i18n] } })
  try {
    await flushPromises()
    get.mockReturnValueOnce(refresh.promise)
    await wrapper.get('.discover-refresh').trigger('click')
    expect(get).toHaveBeenCalledTimes(2)
    expect(get.mock.lastCall?.[0].split('?')[0]).toBe('/posts')
    const signal = get.mock.lastCall?.[1]?.signal
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal?.aborted).toBe(false)

    await router.push('/search?q=editorial')
    await flushPromises()
    expect(signal?.aborted).toBe(true)
  } finally {
    refresh.resolve({ items: [] })
    wrapper.unmount()
  }
})

it('keeps discovery posts visible during refresh and lets users recover from a failed refresh', async () => {
  const refresh = Promise.withResolvers<unknown>()
  get
    .mockReset()
    .mockResolvedValueOnce({ items: [{ id: 'post-1', title: 'Available post' }] })
    .mockReturnValueOnce(refresh.promise)
    .mockResolvedValueOnce({ items: [{ id: 'post-2', title: 'New post' }] })
    .mockResolvedValueOnce({ items: [] })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: SearchPage }],
  })
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: { common: { loadingFailed: 'Could not refresh' } } },
    missingWarn: false,
    fallbackWarn: false,
  })
  await router.push('/search')
  const wrapper = mount(SearchPage, { global: { plugins: [router, createPinia(), i18n] } })
  try {
    await flushPromises()
    const button = wrapper.get('.discover-refresh')
    expect(wrapper.get('.discover-masonry').text()).toBe('Available post')

    await button.trigger('click')
    expect(button.attributes('disabled')).toBeDefined()
    expect(wrapper.get('.discover-masonry').text()).toBe('Available post')

    refresh.reject(new Error('Offline'))
    await flushPromises()
    expect(wrapper.get('.discover-section [role="status"]').text()).toBe('Could not refresh')
    expect(wrapper.get('.discover-masonry').text()).toBe('Available post')
    expect(button.attributes('disabled')).toBeUndefined()

    await button.trigger('click')
    await flushPromises()
    expect(wrapper.find('.discover-section [role="status"]').exists()).toBe(false)
    expect(wrapper.get('.discover-masonry').text()).toBe('New post')

    await button.trigger('click')
    await flushPromises()
    expect(wrapper.find('.discover-masonry').exists()).toBe(false)
    expect(wrapper.find('.discover-section .state-indicator--empty').exists()).toBe(true)
  } finally {
    refresh.resolve({ items: [] })
    wrapper.unmount()
  }
})

it('cancels searches while cached and resumes once with the returning route query', async () => {
  const firstSearch = Promise.withResolvers<unknown>()
  const secondSearches: string[] = []
  get.mockReset().mockImplementation(async (endpoint) => {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    if (searchParams.get('q') === 'first') return firstSearch.promise
    if (searchParams.get('q') === 'second') {
      secondSearches.push(pathname)
      if (pathname === '/search/posts') return { items: [{ id: 'post-2', title: 'Second result' }] }
    }
    return { items: [] }
  })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/search', name: 'search', component: SearchPage },
      { path: '/other', component: { template: '<main />' } },
      { path: '/plain', component: { template: '<main />' } },
    ],
  })
  const i18n = createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false })
  await router.push('/search?q=first')
  await router.isReady()
  const wrapper = mount(
    {
      template: `
        <RouterView v-slot="{ Component, route }">
          <KeepAlive><component :is="Component" :key="route.path" /></KeepAlive>
        </RouterView>`,
    },
    { global: { plugins: [router, createPinia(), i18n] } }
  )
  try {
    await flushPromises()
    const page = wrapper.get('.search-page').element
    const signals = get.mock.calls.map(([, config]) => config?.signal)
    expect(signals.map((signal) => signal?.aborted)).toEqual([false, false])

    await router.push('/other?q=other')
    await flushPromises()
    expect(signals.map((signal) => signal?.aborted)).toEqual([true, true])
    await router.push('/plain')
    await flushPromises()
    expect(get).toHaveBeenCalledTimes(2)

    await router.push('/search?q=second')
    await flushPromises()
    expect(wrapper.get('.search-page').element).toBe(page)
    expect(secondSearches.sort()).toEqual(['/search/authors', '/search/posts'])
    expect(get).toHaveBeenCalledTimes(4)
    expect(wrapper.get('.posts-masonry__item').text()).toBe('Second result')
  } finally {
    firstSearch.resolve({ items: [] })
    wrapper.unmount()
  }
})

it('refreshes the title of an existing result when the page size changes', async () => {
  get.mockReset()
  const limits: string[] = []
  get.mockImplementation(async (endpoint) => {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    if (pathname === '/search/authors') return { items: [] }
    if (pathname !== '/search/posts') throw new Error(`Unexpected request: ${endpoint}`)
    const limit = searchParams.get('limit') ?? ''
    limits.push(limit)
    return { items: [{ id: 'same-post', title: limit === '10' ? 'New title' : 'Old title' }] }
  })

  const pinia = createPinia()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: SearchPage }],
  })
  const i18n = createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false })
  await router.push('/search?q=editorial')
  await router.isReady()
  const wrapper = mount(SearchPage, { global: { plugins: [router, pinia, i18n] } })
  try {
    await flushPromises()
    expect(wrapper.get('.posts-masonry__item').text()).toBe('Old title')
    useSettingsStore(pinia).updateSetting('postsPerPage', 10)
    await flushPromises()
    expect(limits).toEqual(['20', '10'])
    expect(wrapper.get('.posts-masonry__item').text()).toBe('New title')
  } finally {
    wrapper.unmount()
  }
})

async function mountPaginatedSearch() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: SearchPage }],
  })
  const i18n = createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false })
  await router.push('/search?q=editorial')
  await router.isReady()
  return mount(SearchPage, { global: { plugins: [router, createPinia(), i18n] } })
}

it('retries the same cursor after an empty first page of post results', async () => {
  const cursor = 'posts+/=:%2B'
  const cursors: Array<string | null> = []
  get.mockReset().mockImplementation(async (endpoint) => {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    if (pathname === '/search/authors') return { items: [] }
    if (pathname !== '/search/posts' || searchParams.get('q') !== 'editorial') {
      throw new Error(`Unexpected request: ${endpoint}`)
    }
    cursors.push(searchParams.get('cursor'))
    if (cursors.length === 1) return { items: [], has_more: true, next_cursor: cursor }
    if (cursors.length === 2) throw new Error('Next page unavailable')
    return {
      items: [{ id: 'post-1', title: 'Recovered post' }],
      has_more: false,
      next_cursor: null,
    }
  })

  const wrapper = await mountPaginatedSearch()
  try {
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    const retry = wrapper.get('.load-more-btn')
    expect(retry.text()).toBe('common.retry')
    await retry.trigger('click')
    await flushPromises()

    expect(cursors).toEqual([null, cursor, cursor])
    expect(wrapper.get('.posts-masonry__item').text()).toBe('Recovered post')
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('loads more authors with the original cursor and counts each author once', async () => {
  const cursor = 'opaque+/=:%2B'
  const cursors: Array<string | null> = []
  get.mockReset().mockImplementation(async (endpoint) => {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    if (pathname === '/search/posts') return { items: [] }
    if (pathname !== '/search/authors' || searchParams.get('q') !== 'editorial') {
      throw new Error(`Unexpected request: ${endpoint}`)
    }
    cursors.push(searchParams.get('cursor'))
    if (cursors.length === 1) {
      return { items: [{ id: 'first' }], has_more: true, next_cursor: cursor }
    }
    return {
      items: [{ id: 'first' }, { id: 'second' }, { id: 'second' }],
      has_more: false,
      next_cursor: null,
    }
  })

  const wrapper = await mountPaginatedSearch()
  try {
    await flushPromises()
    const authorsTab = wrapper.get('.filter-tab:last-child')
    await authorsTab.trigger('click')
    expect(authorsTab.get('.tab-count').text()).toBe('1')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(cursors).toEqual([null, cursor])
    expect(wrapper.findAll('.author-card-stub').map((card) => card.text())).toEqual([
      'first',
      'second',
    ])
    expect(authorsTab.get('.tab-count').text()).toBe('2')
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('does not show posts from the previous query while the next search is loading', async () => {
  get.mockReset()
  const secondSearch = Promise.withResolvers<unknown>()
  const secondAuthorSearch = Promise.withResolvers<unknown>()
  get.mockImplementation(async (endpoint) => {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    if (pathname === '/search/authors') {
      if (searchParams.get('q') === 'first') {
        return { items: [{ id: 'first-author' }], has_more: false, next_cursor: null }
      }
      if (searchParams.get('q') === 'second') return secondAuthorSearch.promise
      return { items: [], has_more: false, next_cursor: null }
    }
    if (pathname === '/search/posts' && searchParams.get('q') === 'first') {
      return {
        items: [{ id: 'first-post', title: 'First query result' }],
        has_more: false,
        next_cursor: null,
      }
    }
    if (pathname === '/search/posts' && searchParams.get('q') === 'second') {
      return secondSearch.promise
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
    messages: { en: { common: { retry: 'Retry' } } },
    missingWarn: false,
    fallbackWarn: false,
  })
  await router.push('/search?q=first')
  await router.isReady()

  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network'))
  let wrapper: VueWrapper | undefined
  try {
    wrapper = mount(SearchPage, { global: { plugins: [router, createPinia(), i18n] } })
    await flushPromises()
    expect(wrapper.find('.posts-masonry__item').text()).toBe('First query result')
    await wrapper.findAll('.filter-tab')[1]?.trigger('click')
    await flushPromises()
    expect(wrapper.get('.author-card-stub').text()).toBe('first-author')
    await wrapper.findAll('.filter-tab')[0]?.trigger('click')
    await flushPromises()

    await router.push('/search?q=second')
    await flushPromises()

    expect(wrapper.text()).toContain('second')
    expect(wrapper.find('.posts-masonry__item').exists()).toBe(false)
    expect(wrapper.find('.results-loading').exists()).toBe(true)
    await wrapper.findAll('.filter-tab')[1]?.trigger('click')
    await flushPromises()
    expect(wrapper.find('.author-card-stub').exists()).toBe(false)
    expect(wrapper.findAll('.author-skeleton')).toHaveLength(4)

    secondSearch.resolve({
      items: [{ id: 'second-post', title: 'Second query result' }],
      has_more: false,
      next_cursor: null,
    })
    secondAuthorSearch.resolve({
      items: [{ id: 'second-author' }],
      has_more: false,
      next_cursor: null,
    })
    await flushPromises()
    expect(wrapper.get('.author-card-stub').text()).toBe('second-author')
    await wrapper.findAll('.filter-tab')[0]?.trigger('click')
    await flushPromises()
    expect(wrapper.find('.posts-masonry__item').text()).toBe('Second query result')
  } finally {
    try {
      wrapper?.unmount()
    } finally {
      fetch.mockRestore()
    }
  }
})

async function mountHistoryPage(
  outcome: 'cleared' | 'rejected' | 'unavailable' | 'typed' | 'creator'
) {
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
  let items =
    outcome === 'typed'
      ? [
          { id: 'creator', query: 'Ocean', created_at, search_type: 'author' },
          { id: 'article', query: 'Ocean', created_at, search_type: 'posts' },
          { id: 'other', query: 'Ocean', created_at, filters: { tab: 'authors' } },
          { id: 'travel', query: 'Travel', created_at, search_type: 'tag' },
        ]
      : outcome === 'creator'
        ? [{ id: 'creator', query: 'Ocean', created_at, search_type: 'authors' }]
        : [{ id: 'entry', query: 'Account term', created_at }]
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
  const page = mount(SearchPage, {
    attachTo: document.body,
    global: { plugins: [router, pinia, i18n] },
  })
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

async function openAuthorHistory(page: VueWrapper) {
  const input = page.get<HTMLInputElement>('.search-input')
  input.element.focus()
  const entry = page.get<HTMLButtonElement>('.search-history-item__main')
  entry.element.focus()
  await entry.trigger('click')
  await flushPromises()
  expect(input.element.value).toBe('Ocean')
  return input
}

it('returns from author results to search history without deleting it and can go back', async () => {
  const { page, router, guestHistory } = await mountHistoryPage('typed')
  expect(page.find('.search-reset').exists()).toBe(false)
  const input = await openAuthorHistory(page)
  expect(router.currentRoute.value.query).toEqual({ q: 'Ocean', tab: 'authors' })
  const reset = page.get<HTMLButtonElement>('.search-reset')
  expect(reset.text()).toBe('search.clearConditions')
  reset.element.focus()
  await reset.trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/search')
  expect(page.find('.search-content').exists()).toBe(false)
  expect(input.element.value).toBe('')
  expect(document.activeElement).toBe(page.get('.search-history-section').element)
  expect(page.findAll('.search-history-item')).toHaveLength(4)
  expect(page.find('.discover-section').exists()).toBe(true)
  expect(remove).not.toHaveBeenCalled()
  expect(post).toHaveBeenCalledTimes(1)
  expect(localStorage.getItem('search_history')).toBe(guestHistory)
  router.back()
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual({ q: 'Ocean', tab: 'authors' })
  expect(page.findAll('.filter-tab')[1]!.attributes('aria-pressed')).toBe('true')
  expect(input.element.value).toBe('Ocean')
})

it('keeps editing separate from a refused reset and allows retrying', async () => {
  const { page, router } = await mountHistoryPage('creator')
  const input = await openAuthorHistory(page)
  input.element.focus()
  await page.get('.clear-btn').trigger('click')
  expect(input.element.value).toBe('')
  expect(page.get('.search-query-info').text()).toContain('Ocean')
  await input.setValue('Draft')
  const reset = page.get<HTMLButtonElement>('.search-reset')
  reset.element.focus()
  const removeGuard = router.beforeEach(() => false)
  await reset.trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual({ q: 'Ocean', tab: 'authors' })
  expect(input.element.value).toBe('Draft')
  expect(document.activeElement).toBe(reset.element)
  removeGuard()
  await reset.trigger('click')
  await flushPromises()
  expect(input.element.value).toBe('')
  expect(router.currentRoute.value.fullPath).toBe('/search')
})

it('cancels both searches on reset and never replaces recommendations with late results', async () => {
  const pending = Promise.withResolvers<unknown>()
  const requests: RequestConfig[] = []
  get.mockReset().mockImplementation(async (endpoint, config) => {
    if (endpoint.startsWith('/search/')) {
      requests.push(config!)
      return pending.promise
    }
    if (endpoint.split('?')[0] === '/posts') return { items: [{ id: 'random', title: 'For you' }] }
    throw new Error('Unexpected endpoint: ' + endpoint)
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/search', name: 'search', component: SearchPage }],
  })
  const i18n = createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false })
  await router.push('/search?q=Summer')
  const page = mount(SearchPage, {
    attachTo: document.body,
    global: { plugins: [router, createPinia(), i18n] },
  })
  onTestFinished(() => {
    pending.resolve({ items: [] })
    page.unmount()
  })
  await flushPromises()
  expect(requests.map((r) => r.signal?.aborted)).toEqual([false, false])
  const reset = page.get<HTMLButtonElement>('.search-reset')
  reset.element.focus()
  await reset.trigger('click')
  await flushPromises()
  expect(requests.map((r) => r.signal?.aborted)).toEqual([true, true])
  expect(document.activeElement).toBe(page.get('.discover-section').element)
  pending.resolve({ items: [{ id: 'old', title: 'Late result' }] })
  await flushPromises()
  expect(page.get('.discover-section').text()).toContain('For you')
  expect(page.text()).not.toContain('Late result')
  expect(page.find('.search-results').exists()).toBe(false)
})

it('distinguishes typed account history in the list, delete actions and keyboard suggestions', async () => {
  const { page, router, input, guestHistory } = await mountHistoryPage('typed')
  expect(
    page
      .findAll('.search-history-item__meta')
      .map((item) => item.text().split(' · ')[0])
      .slice(0, 3)
  ).toEqual(['search.tab.authors', 'search.tab.posts', 'search.tab.authors'])
  expect(
    page
      .findAll('.search-history-item__delete')
      .slice(0, 2)
      .map((el) => el.attributes('aria-label'))
  ).toEqual([
    'search.deleteHistoryItem Ocean · search.tab.authors',
    'search.deleteHistoryItem Ocean · search.tab.posts',
  ])
  expect(page.findAll('.dropdown-item .item-text').map((item) => item.text())).toEqual([
    'Ocean',
    'Ocean',
    'Travel',
  ])
  await input.trigger('keydown', { key: 'ArrowDown' })
  await input.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual({ q: 'Ocean', tab: 'authors' })
  expect(page.findAll('.filter-tab')[1]?.attributes('aria-pressed')).toBe('true')
  expect(post).toHaveBeenCalledWith(
    '/history/search',
    { query: 'Ocean', search_type: 'authors', filters: { tab: 'authors' }, result_count: 0 },
    expect.anything()
  )
  await router.push('/search')
  await flushPromises()
  await page.findAll('.search-history-item__main')[1]!.trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual({ q: 'Ocean', tab: 'posts' })
  expect(page.findAll('.filter-tab')[0]?.attributes('aria-pressed')).toBe('true')
  expect(localStorage.getItem('search_history')).toBe(guestHistory)
})

it('opens author results from a frequent query supplied by author history alone', async () => {
  const { page, router } = await mountHistoryPage('creator')
  const tag = page.get('.search-history-tag')
  expect(tag.text()).toContain('search.tab.authors')
  await tag.trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual({ q: 'Ocean', tab: 'authors' })
  expect(page.get('.filter-tab:last-child').attributes('aria-pressed')).toBe('true')
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/history/search',
    expect.objectContaining({ query: 'Ocean', search_type: 'authors' }),
    expect.anything()
  )
})

it('switches the current result type in place, preserving the query and back entry', async () => {
  const { page, router } = await mountHistoryPage('typed')
  await router.push('/search?q=Ocean&tab=authors&extra=keep#section')
  await flushPromises()
  expect(page.findAll('.filter-tab')[1]?.attributes('aria-pressed')).toBe('true')
  const before = get.mock.calls.length
  await page.findAll('.filter-tab')[0]!.trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual({ q: 'Ocean', tab: 'posts', extra: 'keep' })
  expect(router.currentRoute.value.hash).toBe('#section')
  await router.push('/search?q=Ocean&tab=authors')
  await flushPromises()
  expect(page.findAll('.filter-tab')[1]?.attributes('aria-pressed')).toBe('true')
  expect(get).toHaveBeenCalledTimes(before)
  expect(post).toHaveBeenCalledOnce()
  router.back()
  await flushPromises()
  expect(page.findAll('.filter-tab')[0]?.attributes('aria-pressed')).toBe('true')
  router.back()
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/search')
})

it('restores the original results when returning from a different typed query to a legacy URL', async () => {
  const { page, router } = await mountHistoryPage('typed')
  await router.push('/search?q=Ocean')
  await flushPromises()
  await router.push('/search?q=Wave&tab=authors')
  await flushPromises()
  router.back()
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual({ q: 'Ocean' })
  expect(page.get('.filter-tab:first-child').attributes('aria-pressed')).toBe('true')
  expect(post).toHaveBeenLastCalledWith(
    '/history/search',
    expect.objectContaining({ query: 'Ocean', search_type: 'posts' }),
    expect.anything()
  )
  router.forward()
  await flushPromises()
  expect(page.get('.filter-tab:last-child').attributes('aria-pressed')).toBe('true')
})

it('rolls back two quick refused tab changes to the last confirmed tab on a legacy link', async () => {
  const { page, router } = await mountHistoryPage('typed')
  await router.push('/search?q=Ocean')
  await flushPromises()
  router.beforeEach(() => false)
  const [posts, authors] = page.findAll('.filter-tab')
  await authors!.trigger('click')
  await posts!.trigger('click')
  await flushPromises()
  expect(posts!.attributes('aria-pressed')).toBe('true')
  expect(router.currentRoute.value.fullPath).toBe('/search?q=Ocean')
})

it('rolls back a pending tab change superseded by submitting the current legacy URL', async () => {
  const { page, router, input } = await mountHistoryPage('typed')
  await router.push('/search?q=Ocean')
  await flushPromises()
  const pending = Promise.withResolvers<void>()
  const stop = router.beforeEach(() => pending.promise)
  const [posts, authors] = page.findAll('.filter-tab')
  await authors!.trigger('click')
  await flushPromises()
  expect(authors!.attributes('aria-pressed')).toBe('true')
  await input.setValue('Ocean')
  await input.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  stop()
  pending.resolve()
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/search?q=Ocean')
  expect(posts!.attributes('aria-pressed')).toBe('true')
  await authors!.trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual({ q: 'Ocean', tab: 'authors' })
  expect(post).toHaveBeenCalledOnce()
})

it.each([
  ['refused', '/search?q=Wave'],
  ['failed', '/search?q=Wave'],
  ['refused', '/search?q=Ocean&tab=posts'],
])('restores a legacy result after a %s navigation to %s', async (outcome, destination) => {
  const { page, router } = await mountHistoryPage('typed')
  await router.push('/search?q=Ocean')
  await flushPromises()
  const pending = Promise.withResolvers<boolean>()
  router.beforeEach((to) => (to.fullPath === destination ? pending.promise : true))
  const [posts, authors] = page.findAll('.filter-tab')
  await authors!.trigger('click')
  const search = router.push(destination)
  await flushPromises()
  const error = new Error('Navigation failed')
  if (outcome === 'failed') pending.reject(error)
  else pending.resolve(false)
  const result = await search.catch((reason: Error) => reason)
  expect(result).toBeInstanceOf(Error)
  expect(result === error).toBe(outcome === 'failed')
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/search?q=Ocean')
  expect(posts!.attributes('aria-pressed')).toBe('true')
  expect(post).toHaveBeenCalledOnce()
})

it('keeps the selected tab and the URL aligned if a route guard refuses a change', async () => {
  const { page, router } = await mountHistoryPage('typed')
  await router.push('/search?q=Ocean&tab=posts')
  await flushPromises()
  router.beforeEach((to) => to.query['tab'] !== 'authors')
  await page.findAll('.filter-tab')[1]!.trigger('click')
  await flushPromises()
  expect(page.findAll('.filter-tab')[0]?.attributes('aria-pressed')).toBe('true')
  expect(router.currentRoute.value.query).toEqual({ q: 'Ocean', tab: 'posts' })
})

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

it('retains post results and exposes an accessible manual retry after pagination fails', async () => {
  get.mockReset()
  const cursors: Array<string | null> = []
  get.mockImplementation(async (endpoint) => {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    if (pathname === '/search/authors') return { items: [], has_more: false, next_cursor: null }
    if (pathname !== '/search/posts') throw new Error(`Unexpected request: ${endpoint}`)

    cursors.push(searchParams.get('cursor'))
    if (cursors.length === 1) {
      return {
        items: [{ id: 'post-1', title: 'First post' }],
        has_more: true,
        next_cursor: 'cursor-2',
      }
    }
    if (cursors.length === 2) throw new Error('Next page temporarily unavailable')
    return {
      items: [{ id: 'post-2', title: 'Second post' }],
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
  await router.push('/search?q=editorial')
  await router.isReady()

  let wrapper: VueWrapper | undefined
  try {
    wrapper = mount(SearchPage, { global: { plugins: [router, createPinia(), i18n] } })
    await flushPromises()
    expect(wrapper.findAll('.posts-masonry__item')).toHaveLength(1)

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.posts-masonry__item')).toHaveLength(1)
    expect(wrapper.get('.sentinel-error').text()).toContain('journal.browse.moreRetryHint')
    expect(wrapper.get('.load-more-btn').text()).toContain('Retry')

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(cursors).toEqual([null, 'cursor-2', 'cursor-2'])
    expect(wrapper.findAll('.posts-masonry__item')).toHaveLength(2)
    expect(wrapper.find('.sentinel-error').exists()).toBe(false)
  } finally {
    wrapper?.unmount()
  }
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
        items: [{ id: 'author-1', name: 'First author' }],
        has_more: true,
        next_cursor: 'author-cursor-2',
      }
    }
    return {
      items: [{ id: 'author-2', name: 'Second author' }],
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

    expect(wrapper.findAll('.author-card-fixture')).toHaveLength(1)
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(authorCursors).toEqual([null, 'author-cursor-2'])
    expect(wrapper.findAll('.author-card-fixture')).toHaveLength(2)
  } finally {
    wrapper?.unmount()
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

it('does not show previous-query results while the next search is pending', async () => {
  get.mockReset()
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
          has_more: false,
          next_cursor: null,
        }
      }
      return nextPosts
    }
    if (pathname === '/search/authors') {
      if (term === 'old') {
        return {
          items: [{ id: 'author-old', name: 'Old query author' }],
          has_more: false,
          next_cursor: null,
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
    messages: { en: { search: { resultsFor: 'Results for' } }, common: { retry: 'Retry' } },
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
    expect(page.find('.authors-grid').text()).toContain('author-old')

    await router.push('/search?q=new')
    await flushPromises()

    expect(page.get('.search-query-info strong').text()).toBe('"new"')
    expect(page.find('.search-results').text()).not.toContain('Old query post')
    expect(page.find('.search-results').text()).not.toContain('author-old')
    expect(page.find('.author-skeleton').exists()).toBe(true)

    resolveNextAuthors({
      items: [{ id: 'author-new', name: 'New query author' }],
      has_more: false,
      next_cursor: null,
    })
    resolveNextPosts({
      items: [{ id: 'post-2', title: 'New query post' }],
      has_more: false,
      next_cursor: null,
    })
    await flushPromises()

    expect(page.find('.authors-grid').text()).toContain('author-new')
    const postsTab = page.findAll('.filter-tab').at(0)
    if (!postsTab) throw new Error('Posts tab was not rendered')
    await postsTab.trigger('click')
    expect(page.find('.posts-masonry').text()).toContain('New query post')
  } finally {
    wrapper?.unmount()
  }
})

it.each(['platform', 'is_verified'] as const)(
  'refreshes an existing author card when only %s changes',
  async (field) => {
    get.mockReset()
    const authorLimits: string[] = []
    const author = {
      id: 'same-author',
      platform: 'tiktok',
      username: 'creator',
      display_name: 'Creator',
      avatar_url: 'avatar.webp',
      follower_count: 99,
      post_count: 8,
      is_verified: false,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
    }
    const update = field === 'platform' ? { platform: 'youtube' } : { is_verified: true }
    get.mockImplementation(async (endpoint) => {
      const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
      const limit = searchParams.get('limit') ?? ''
      if (pathname === '/search/posts') {
        return { items: [] }
      }
      if (pathname !== '/search/authors') throw new Error(`Unexpected request: ${endpoint}`)
      authorLimits.push(limit)
      return { items: [limit === '10' ? { ...author, ...update } : author] }
    })

    const pinia = createPinia()
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/search', name: 'search', component: SearchPage }],
    })
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      missingWarn: false,
      fallbackWarn: false,
    })
    await router.push('/search?q=editorial')
    await router.isReady()
    const wrapper = mount(SearchPage, { global: { plugins: [router, pinia, i18n] } })
    try {
      await flushPromises()
      await wrapper.findAll('.filter-tab')[1]?.trigger('click')
      await flushPromises()
      const card = wrapper.get('.author-card-stub')
      expect(card.attributes('data-platform')).toBe('tiktok')
      expect(card.attributes('data-verified')).toBe('false')

      useSettingsStore(pinia).updateSetting('postsPerPage', 10)
      await flushPromises()
      expect(authorLimits).toEqual(['20', '10'])
      expect(wrapper.get('.author-card-stub').element).toBe(card.element)
      expect(card.attributes('data-platform')).toBe(field === 'platform' ? 'youtube' : 'tiktok')
      expect(card.attributes('data-verified')).toBe(field === 'is_verified' ? 'true' : 'false')
    } finally {
      wrapper.unmount()
    }
  }
)
