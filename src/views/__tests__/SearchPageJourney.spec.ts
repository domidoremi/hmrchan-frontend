import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { expect, it, vi } from 'vitest'
import SearchPage from '../SearchPage.vue'

const { get } = vi.hoisted(() => ({ get: vi.fn<(endpoint: string) => Promise<unknown>>() }))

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
