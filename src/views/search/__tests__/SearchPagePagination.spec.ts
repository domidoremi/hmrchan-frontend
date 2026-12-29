import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'
import SearchPage from '@/views/SearchPage.vue'

const { posts } = vi.hoisted(() => ({
  posts: vi.fn<(params: URLSearchParams, config: RequestConfig) => Promise<unknown>>(),
}))

vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>()
  async function get(endpoint: string, config: RequestConfig) {
    const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
    if (pathname === '/search/authors') return { items: [], has_more: false }
    if (pathname === '/search/posts') return posts(searchParams, config)
    throw new Error('Unexpected request: ' + endpoint)
  }
  return { ...actual, apiClient: { ...actual.apiClient, get } }
})

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({ default: { template: '<span />' } }))
vi.mock('@/components/business/PostCard.vue', () => ({
  default: { props: ['post'], template: '<article>{{ post.title }}</article>' },
}))

const cursor = 'opaque+/=:%2B'
const first = { items: [{ id: 'first', title: 'First' }], has_more: true, next_cursor: cursor }
const last = { items: [{ id: 'second', title: 'Second' }], has_more: false }

enableAutoUnmount(afterEach)
beforeEach(() => {
  posts.mockReset()
})

async function renderSearch() {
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
  const page = mount(SearchPage, { global: { plugins: [router, createPinia(), i18n] } })
  await flushPromises()
  return { page, router }
}

it('retains existing cards and retries the same failed page without duplicating posts', async () => {
  const pending = Promise.withResolvers<unknown>()
  posts
    .mockResolvedValueOnce(first)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({
      ...last,
      items: [...first.items, ...last.items],
    })
  const { page } = await renderSearch()
  const card = page.get('.posts-masonry__item').element
  const button = page.get('.load-more-btn')
  await button.trigger('click')
  await button.trigger('click')
  expect(posts).toHaveBeenCalledTimes(2)
  expect(posts.mock.calls[1]?.[1].skipErrorToast).toBe(true)
  pending.reject(new Error('Page unavailable'))
  await flushPromises()

  expect(page.get('.posts-masonry__item').element).toBe(card)
  expect(page.get('.load-more-section [role="status"]').text()).toContain(
    'journal.browse.moreRetryHint'
  )
  expect(page.get('.load-more-btn').element).toBe(button.element)
  expect(button.text()).toContain('Retry')
  await button.trigger('click')
  await flushPromises()
  expect(posts.mock.calls.map(([params]) => [params.get('q'), params.get('cursor')])).toEqual([
    ['editorial', null],
    ['editorial', cursor],
    ['editorial', cursor],
  ])
  expect(page.findAll('.posts-masonry__item').map((row) => row.text())).toEqual(['First', 'Second'])
  expect(page.find('.load-more-btn').exists()).toBe(false)
  expect(page.text()).not.toContain('journal.browse.moreRetryHint')
})

it('keeps a valid continuation accessible even when the first page has zero posts', async () => {
  posts.mockResolvedValueOnce({ ...first, items: [] }).mockImplementationOnce(async (_, config) => {
    config.onResponseHeaders?.(new Headers({ 'X-Content-Tier': 'guest', 'X-Content-Limit': '1' }))
    return last
  })
  const { page } = await renderSearch()
  expect(page.find('.state-indicator--empty').exists()).toBe(false)
  await page.get('.load-more-btn').trigger('click')
  await flushPromises()
  expect(posts.mock.calls[1]?.[0].get('cursor')).toBe(cursor)
  expect(page.get('.posts-masonry__item').text()).toBe('Second')
  expect(page.find('.login-hint').exists()).toBe(true)
})

it('ignores late page errors and visibility metadata after the search term changes', async () => {
  const pending = Promise.withResolvers<unknown>()
  posts
    .mockResolvedValueOnce(first)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(last)
  const { page, router } = await renderSearch()
  await page.get('.load-more-btn').trigger('click')
  const config = posts.mock.calls[1]![1]
  await router.push('/search?q=second')
  await flushPromises()
  expect(config.signal?.aborted).toBe(true)
  config.onResponseHeaders?.(new Headers({ 'X-Content-Tier': 'guest', 'X-Content-Limit': '1' }))
  pending.reject(new Error('Late failure'))
  await flushPromises()

  expect(page.get('.posts-masonry__item').text()).toBe('Second')
  expect(page.find('.login-hint').exists()).toBe(false)
  expect(page.text()).not.toContain('journal.browse.moreRetryHint')
})
