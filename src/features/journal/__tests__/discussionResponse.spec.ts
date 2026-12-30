import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'
import JournalState from '../JournalState.vue'
import { useJournalData } from '../useJournalData'

const mocks = vi.hoisted(() => ({
  get: vi.fn<(endpoint: string, config?: RequestConfig) => Promise<unknown>>(),
}))

vi.mock('@/api/client', () => ({ apiClient: { get: mocks.get } }))
vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/i18n', () => ({ default: { global: { t: (key: string) => key } } }))
vi.mock('@/stores', () => ({
  useAuthStore: () => ({ user: undefined, isAuthenticated: false }),
  useFavoritesStore: () => ({ items: [], hasMore: false, fetchFavorites: vi.fn() }),
}))
vi.mock('@/api/postService', () => ({
  postService: { listPosts: vi.fn(), getPost: vi.fn() },
}))
vi.mock('@/api/searchService', () => ({ searchService: { searchPosts: vi.fn() } }))
vi.mock('@/api/scheduleService', () => ({ scheduleService: { list: vi.fn() } }))

const wrappers: VueWrapper[] = []

function rawDiscussion(id: string) {
  return {
    uuid: id,
    title: `Discussion ${id}`,
    content: `Content ${id}`,
    category: 'sharing',
    user: { user_id: 'author-1', name: 'Fixture author' },
    comment_count: '3',
    created_at: '2026-12-01T00:00:00Z',
  }
}

function page(ids: string[], nextCursor: string | null = null) {
  return {
    items: ids.map(rawDiscussion),
    has_more: nextCursor !== null,
    next_cursor: nextCursor,
  }
}

async function mountCommunity() {
  let data!: ReturnType<typeof useJournalData>
  const wrapper = mount(
    defineComponent({
      setup() {
        data = useJournalData(ref('community'))
        return () =>
          h('section', [
            h(JournalState, {
              loading: data.loading.value,
              error: data.error.value,
              empty: data.discussions.value.length === 0,
              onRetry: () => void data.load(),
            }),
            ...data.discussions.value.map((discussion) =>
              h('article', { key: discussion.id }, discussion.title)
            ),
          ])
      },
    })
  )
  wrappers.push(wrapper)
  await flushPromises()
  return { wrapper, data }
}

beforeEach(() => mocks.get.mockReset())
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
})

describe('Journal discussion response contract', () => {
  it('carries the closed status from a list response into the discussion dialog model', async () => {
    mocks.get.mockResolvedValueOnce({
      items: [{ ...rawDiscussion('closed'), is_closed: true }, rawDiscussion('open')],
      has_more: false,
    })
    const { data } = await mountCommunity()

    expect(data.discussions.value).toMatchObject([
      { id: 'closed', closed: true },
      { id: 'open', closed: false },
    ])
  })

  it.each([
    ['missing items', { has_more: false }],
    ['missing has_more', { items: [] }],
  ])('shows a retry for %s and recovers through the real service', async (_label, invalidPage) => {
    const id = '019AB001-0000-7000-8000-000000000001'
    mocks.get
      .mockResolvedValueOnce(invalidPage)
      .mockResolvedValueOnce(page([id.toLowerCase(), 'recovered']))
      .mockResolvedValueOnce(page([]))
    const { wrapper, data } = await mountCommunity()

    expect(mocks.get).toHaveBeenCalledWith('/discussions?limit=20', {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(data.resourceStates.value.discussions).toBe('error')
    expect(data.discussions.value).toEqual([])
    expect(data.loading.value).toBe(false)
    expect(data.error.value).toBe('暂时无法加载，请重试')
    expect(wrapper.get('.journal-state').text()).toContain('common.loadingFailed')
    expect(wrapper.get('.journal-state button').text()).toBe('common.retry')

    const created = {
      id,
      title: 'Discussion published before retry',
      content: 'Content published before retry',
      category: 'sharing' as const,
      author: { id: 'author-1', username: 'Fixture author' },
      tags: [],
      view_count: 0,
      likes_count: 0,
      comments_count: 0,
      created_at: '2026-12-02T00:00:00Z',
    }
    const published = data.addDiscussion(created)
    expect(data.addDiscussion({ ...created, id: id.toLowerCase() })).toBe(published)
    await flushPromises()
    expect(wrapper.get('article').text()).toBe('Discussion published before retry')

    await wrapper.get('.journal-state button').trigger('click')
    await flushPromises()

    expect(mocks.get).toHaveBeenCalledTimes(2)
    expect(data.resourceStates.value.discussions).toBe('ready')
    expect(data.error.value).toBe('')
    expect(data.discussions.value[0]).toBe(published)
    expect(data.discussions.value).toMatchObject([
      {
        id,
        title: 'Discussion published before retry',
        text: 'Content published before retry',
        author: 'Fixture author',
        replies: 0,
      },
      {
        id: 'recovered',
        title: 'Discussion recovered',
        text: 'Content recovered',
        author: 'Fixture author',
        replies: 3,
      },
    ])
    expect(wrapper.findAll('article').map((article) => article.text())).toEqual([
      'Discussion published before retry',
      'Discussion recovered',
    ])
    expect(wrapper.find('.journal-state').exists()).toBe(false)

    await data.load()
    await flushPromises()
    expect(data.discussions.value).toEqual([])
    expect(wrapper.findAll('article')).toHaveLength(0)
  })

  it('carries the list closure state into the discussion dialog model', async () => {
    mocks.get.mockResolvedValueOnce({
      items: [{ ...rawDiscussion('closed'), is_closed: true }, rawDiscussion('open')],
      has_more: false,
    })
    const { data } = await mountCommunity()

    expect(data.discussions.value).toMatchObject([
      { id: 'closed', closed: true },
      { id: 'open', closed: false },
    ])
  })

  it('keeps a valid empty discussion page ready without a retry', async () => {
    mocks.get.mockResolvedValueOnce(page([]))
    const { wrapper, data } = await mountCommunity()

    expect(mocks.get).toHaveBeenCalledOnce()
    expect(data.resourceStates.value.discussions).toBe('ready')
    expect(data.discussions.value).toEqual([])
    expect(data.error.value).toBe('')
    expect(data.hasMore.value).toBe(false)
    expect(wrapper.get('.journal-state').text()).toContain('journal.states.noPosts')
    expect(wrapper.find('.journal-state button').exists()).toBe(false)
  })

  it('retains loaded discussions and retries the same cursor after a malformed next page', async () => {
    mocks.get
      .mockResolvedValueOnce(page(['first'], 'page-2'))
      .mockResolvedValueOnce({ has_more: false })
      .mockResolvedValueOnce(page(['partial', ''], 'page-3'))
      .mockResolvedValueOnce(page(['first', 'second']))
    const { wrapper, data } = await mountCommunity()
    const loaded = data.discussions.value

    await data.load(true)

    expect(data.resourceStates.value.discussions).toBe('error')
    expect(data.discussions.value).toBe(loaded)
    expect(data.hasMore.value).toBe(true)
    expect(data.error.value).toBe('暂时无法加载，请重试')
    expect(wrapper.get('article').text()).toBe('Discussion first')

    await data.load(true)
    expect(data.resourceStates.value.discussions).toBe('error')
    expect(data.discussions.value).toBe(loaded)
    expect(data.hasMore.value).toBe(true)

    await data.load(true)

    expect(mocks.get.mock.calls.map(([endpoint]) => endpoint)).toEqual([
      '/discussions?limit=20',
      '/discussions?limit=20&cursor=page-2',
      '/discussions?limit=20&cursor=page-2',
      '/discussions?limit=20&cursor=page-2',
    ])
    expect(data.resourceStates.value.discussions).toBe('ready')
    expect(data.discussions.value.map(({ id }) => id)).toEqual(['first', 'second'])
    expect(data.hasMore.value).toBe(false)
    expect(data.error.value).toBe('')
    expect(wrapper.findAll('article').map((article) => article.text())).toEqual([
      'Discussion first',
      'Discussion second',
    ])
  })
})
