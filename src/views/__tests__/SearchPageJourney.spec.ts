import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'
import { useSettingsStore } from '@/stores'
import SearchPage from '../SearchPage.vue'

const { get } = vi.hoisted(() => ({
  get: vi.fn<(endpoint: string, config?: RequestConfig) => Promise<unknown>>(),
}))

vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>()
  return { ...actual, apiClient: { ...actual.apiClient, get } }
})

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({ default: { template: '<span />' } }))

vi.mock('@/components/business/PostCard.vue', () => ({
  default: { props: ['post'], template: '<article>{{ post.title }}</article>' },
}))

vi.mock('@/components/business/AuthorCard.vue', () => ({
  default: {
    props: ['author'],
    template: '<article class="author-card-stub">{{ author.id }}</article>',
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
