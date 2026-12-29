import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter, createWebHistory, RouterView } from 'vue-router'
import { expect, it, onTestFinished, vi } from 'vitest'
import { useAuthStore, useToastStore } from '@/stores'
import SearchPage from '../SearchPage.vue'

const { get, remove, post } = vi.hoisted(() => ({
  get: vi.fn<(endpoint: string) => Promise<unknown>>(),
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
    template: '<article class="author-card">{{ author.username }}</article>',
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
    await input.trigger('keydown.enter')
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
  await input.trigger('keydown.enter')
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
  await input.trigger('keydown.down')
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

it('does not show previous-query results while the next search is pending', async () => {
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
          items: [{ id: 'author-old', username: 'Old query author' }],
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

    expect(page.find('.authors-grid').text()).toContain('New query author')
    const postsTab = page.findAll('.filter-tab').at(0)
    if (!postsTab) throw new Error('Posts tab was not rendered')
    await postsTab.trigger('click')
    expect(page.find('.posts-masonry').text()).toContain('New query post')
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
    expect(page.get('.author-pagination [role="status"]').text()).toBe('Could not load more')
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
