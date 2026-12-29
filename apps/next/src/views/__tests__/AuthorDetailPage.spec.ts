import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { authorCache, getPublicSnapshot, setPublicSnapshot, type CachedAuthor } from '@/utils/cache'
import { applyPageMeta } from '@/utils/pageMeta'
import AuthorDetailPage from '../AuthorDetailPage.vue'

const mocks = vi.hoisted(() => ({ author: vi.fn(), posts: vi.fn() }))
const route = reactive({
  name: 'author-detail',
  params: { id: 'author-one' },
  path: '/author/author-one',
})
vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ push: vi.fn() }),
  RouterLink: { template: '<a><slot /></a>' },
}))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))
vi.mock('@/api', () => ({
  authorService: { getAuthor: mocks.author, listAuthorPosts: mocks.posts },
  ApiError: class extends Error {},
}))
vi.mock('@/fallbacks/authorsFallback', () => ({
  getFallbackAuthorById: (id: string) =>
    id === 'author-one' ? { id, username: 'offline', display_name: 'Offline author' } : null,
  getFallbackAuthorPosts: () => ({ items: [{ id: 'old', title: 'Offline post' }] }),
}))
vi.mock('@/utils/cache', () => ({
  authorCache: { getAuthor: vi.fn(), setAuthor: vi.fn() },
  getPublicSnapshot: vi.fn(),
  setPublicSnapshot: vi.fn(),
}))
vi.mock('@/utils/pageMeta', () => ({ applyPageMeta: vi.fn() }))
const setup = () =>
  mount(AuthorDetailPage, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        Avatar: true,
        Skeleton: true,
        AnimatedIcon: true,
        PostCard: {
          props: ['post'],
          template: '<article class="test-post">{{ post.title }}</article>',
        },
        Button: { props: ['disabled'], template: '<button :disabled="disabled"><slot /></button>' },
      },
    },
  })
beforeEach(() => {
  vi.clearAllMocks()
  route.name = 'author-detail'
  route.params.id = 'author-one'
  route.path = '/author/author-one'
  mocks.author.mockResolvedValue({
    id: 'author-one',
    username: 'reader',
    display_name: 'Author',
    bio: 'Current biography',
    post_count: 3,
  })
  mocks.posts.mockResolvedValueOnce({
    items: [{ id: 'post-one', title: 'First item' }],
    next_cursor: 'cursor-two',
    has_more: true,
  })
})

it('shows live details and posts while storage is stalled and ignores a late cached profile', async () => {
  const preview = Promise.withResolvers<CachedAuthor>()
  const write = Promise.withResolvers<void>()
  vi.mocked(authorCache.getAuthor).mockReturnValueOnce(preview.promise)
  vi.mocked(authorCache.setAuthor).mockReturnValueOnce(write.promise)
  const wrapper = setup()
  try {
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Author')
    expect(wrapper.get('.test-post').text()).toBe('First item')
    expect(authorCache.setAuthor).toHaveBeenCalledOnce()
    preview.resolve({
      id: 'author-one',
      cached_at: Date.now(),
      data: { id: 'author-one', username: 'old' },
    })
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Author')
    expect(vi.mocked(applyPageMeta).mock.lastCall?.[0]?.title).toBe('Author')
    route.name = 'post-detail'
    await flushPromises()
    write.resolve()
    await flushPromises()
    expect(setPublicSnapshot).not.toHaveBeenCalled()
  } finally {
    wrapper.unmount()
  }
})

it('previews the profile during a slow refresh without publishing stale metadata on failure', async () => {
  const refresh = Promise.withResolvers<unknown>()
  mocks.author.mockReturnValueOnce(refresh.promise)
  vi.mocked(authorCache.getAuthor).mockResolvedValueOnce({
    id: 'author-one',
    cached_at: Date.now(),
    data: { id: 'author-one', username: 'preview', bio: 'Old biography' },
  })
  const wrapper = setup()
  try {
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('preview')
    expect(wrapper.find('.test-post').exists()).toBe(false)
    refresh.reject(new Error('Network error'))
    await flushPromises()
    expect(wrapper.find('h1').exists()).toBe(false)
    expect(wrapper.get('.state-indicator--error').text()).toContain('common.error')
    expect(applyPageMeta).not.toHaveBeenCalled()
  } finally {
    wrapper.unmount()
  }
})

it('renders the current page even if local preview and snapshot persistence fail', async () => {
  vi.mocked(authorCache.getAuthor).mockRejectedValueOnce(new Error('storage unavailable'))
  vi.mocked(setPublicSnapshot).mockRejectedValueOnce(new Error('quota'))
  const wrapper = setup()
  try {
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Author')
    expect(wrapper.get('.test-post').text()).toBe('First item')
    expect(setPublicSnapshot).toHaveBeenCalledOnce()
    expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('keeps the current author when an earlier public snapshot finishes reading', async () => {
  const older = {
    author: { id: 'author-one', username: 'first', display_name: 'First author', bio: 'Old bio' },
    posts: [{ id: 'post-one', title: 'Old post' }],
  }
  const pendingSnapshot = Promise.withResolvers<typeof older>()
  vi.mocked(getPublicSnapshot).mockReturnValueOnce(pendingSnapshot.promise)
  mocks.author.mockRejectedValueOnce(new Error('Service Unavailable')).mockResolvedValueOnce({
    id: 'author-two',
    username: 'second',
    display_name: 'Second author',
    bio: 'New bio',
  })
  mocks.posts.mockResolvedValueOnce({
    items: [{ id: 'post-two', title: 'New post' }],
    next_cursor: null,
    has_more: false,
  })

  const wrapper = setup()
  const readPage = () => ({
    heading: wrapper.get('h1').text(),
    posts: wrapper.findAll('.test-post').map((post) => post.text()),
    metadata: vi.mocked(applyPageMeta).mock.lastCall?.[0],
  })
  const currentPage = {
    heading: 'Second author',
    posts: ['New post'],
    metadata: {
      title: 'Second author',
      description: 'New bio',
      canonicalPath: '/author/author-two',
      ogType: 'article',
      ogImage: null,
    },
  }

  try {
    await flushPromises()
    expect(getPublicSnapshot).toHaveBeenCalledWith('author/detail', { id: 'author-one' })

    route.params.id = 'author-two'
    route.path = '/author/author-two'
    await flushPromises()
    expect(readPage()).toEqual(currentPage)

    pendingSnapshot.resolve(older)
    await flushPromises()
    expect(readPage()).toEqual(currentPage)
  } finally {
    wrapper.unmount()
  }
})

it('offers a retry for the new author after leaving a fallback profile', async () => {
  mocks.author.mockRejectedValueOnce(new Error('Service Unavailable'))
  const wrapper = setup()
  try {
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Offline author')
    expect(wrapper.get('.test-post').text()).toBe('Offline post')

    vi.mocked(authorCache.getAuthor).mockResolvedValueOnce({
      id: 'author-two',
      cached_at: Date.now(),
      data: { id: 'author-two', username: 'cached' },
    })
    mocks.author.mockRejectedValueOnce(new Error('Network error'))
    route.params.id = 'author-two'
    route.path = '/author/author-two'
    await flushPromises()
    expect(wrapper.find('.test-post').exists()).toBe(false)
    expect(wrapper.find('h1').exists()).toBe(false)
    expect(wrapper.get('.state-indicator--error').text()).toContain('common.error')

    mocks.author.mockResolvedValueOnce({ id: 'author-two', username: 'second' })
    mocks.posts.mockResolvedValueOnce({ items: [{ id: 'new', title: 'New post' }] })
    await wrapper.get('.state-indicator--error button').trigger('click')
    await flushPromises()
    expect(mocks.author).toHaveBeenLastCalledWith('author-two', expect.any(Object))
    expect(mocks.posts).toHaveBeenLastCalledWith(
      'author-two',
      { cursor: null, limit: 24 },
      expect.any(Object)
    )
    expect(wrapper.get('h1').text()).toBe('second')
    expect(wrapper.get('.test-post').text()).toBe('New post')
  } finally {
    wrapper.unmount()
  }
})

it('cancels a manual retry when navigating away from a cached author page', async () => {
  mocks.author.mockRejectedValueOnce(new Error('Network error'))
  const wrapper = setup()
  const pending = Promise.withResolvers<unknown>()
  try {
    await flushPromises()
    mocks.author.mockReturnValueOnce(pending.promise)
    mocks.posts.mockResolvedValueOnce({ items: [] })
    await wrapper.get('.state-indicator--error button').trigger('click')
    await flushPromises()
    const { signal } = mocks.author.mock.lastCall![1]
    expect(signal.aborted).toBe(false)
    route.name = 'post-detail'
    route.params.id = 'post-two'
    await flushPromises()
    expect(signal.aborted).toBe(true)
    pending.resolve({ id: 'author-one', username: 'stale' })
    await flushPromises()
    expect(applyPageMeta).not.toHaveBeenCalled()
  } finally {
    wrapper.unmount()
  }
})

describe('author detail pagination', () => {
  it('aborts in-flight pagination when leaving for a different kind of page', async () => {
    const pending = Promise.withResolvers<unknown>()
    mocks.posts.mockReturnValueOnce(pending.promise)
    const wrapper = setup()
    try {
      await flushPromises()
      await wrapper.get('.author-load-more button').trigger('click')
      const { signal } = mocks.posts.mock.lastCall![2]
      expect(signal.aborted).toBe(false)
      route.name = 'post-detail'
      route.params.id = 'post-two'
      await flushPromises()
      expect(signal.aborted).toBe(true)
      pending.resolve({ items: [{ id: 'stale', title: 'Stale page' }] })
      await flushPromises()
      expect(wrapper.text()).not.toContain('Stale page')
    } finally {
      wrapper.unmount()
    }
  })

  it('ignores ids belonging to other routes while the author page is cached', async () => {
    const wrapper = setup()
    await flushPromises()
    mocks.author.mockClear()
    mocks.posts.mockClear()
    route.name = 'post-detail'
    route.params.id = 'post-two'
    await flushPromises()
    expect(mocks.author).not.toHaveBeenCalled()
    expect(mocks.posts).not.toHaveBeenCalled()
    wrapper.unmount()
  })
  it('shows backend copy and loads the next cursor without duplicating earlier posts', async () => {
    mocks.posts.mockResolvedValueOnce({
      items: [
        { id: 'post-one', title: 'First item' },
        { id: 'post-two', title: 'Second item' },
        { id: 'post-two', title: 'Duplicate item' },
      ],
      next_cursor: null,
      has_more: false,
    })
    const wrapper = setup()
    await flushPromises()
    expect(wrapper.text()).toContain('Current biography')
    await wrapper.get('.author-load-more button').trigger('click')
    await flushPromises()
    expect(mocks.posts).toHaveBeenLastCalledWith(
      'author-one',
      { cursor: 'cursor-two', limit: 24 },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual([
      'First item',
      'Second item',
    ])
    expect(wrapper.find('.author-load-more').exists()).toBe(false)
    wrapper.unmount()
  })

  it.each(['cursor-two', 'cursor-three', ' ', null])(
    'keeps the last good cursor when the next page returns %j and allows a retry',
    async (cursor) => {
      mocks.posts
        .mockResolvedValueOnce({
          items: [{ id: 'post-two', title: 'Second item' }],
          next_cursor: 'cursor-three',
          has_more: true,
        })
        .mockResolvedValueOnce({
          items: [{ id: 'wrong', title: 'Invalid page' }],
          next_cursor: cursor,
          has_more: true,
        })
      const wrapper = setup()
      const load = async () => {
        await wrapper.get('.author-load-more button').trigger('click')
        await flushPromises()
      }
      try {
        await flushPromises()
        await load()
        await load()
        expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual([
          'First item',
          'Second item',
        ])
        expect(wrapper.get('[role="alert"]').text()).toBe('journal.browse.moreRetryHint')
        expect(wrapper.get('.author-load-more button').text()).toBe('common.retry')

        mocks.posts.mockResolvedValueOnce({
          items: [{ id: 'post-three', title: 'Third item' }],
          has_more: false,
        })
        await load()
        expect(mocks.posts).toHaveBeenLastCalledWith(
          'author-one',
          { cursor: 'cursor-three', limit: 24 },
          expect.any(Object)
        )
        expect(wrapper.findAll('.test-post')).toHaveLength(3)
        expect(wrapper.find('.author-load-more').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('keeps unique first-page posts and retries just the feed if its cursor is missing', async () => {
    mocks.posts.mockReset().mockResolvedValueOnce({
      items: [
        { id: 'one', title: 'First' },
        { id: 'one', title: 'Duplicate' },
      ],
      has_more: true,
    })
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['First'])
      expect(wrapper.get('.author-load-more button').text()).toBe('common.retry')
      mocks.posts.mockResolvedValueOnce({
        items: [{ id: 'one', title: 'Updated' }],
        has_more: true,
        next_cursor: 'cursor-two',
      })
      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()
      expect(mocks.author).toHaveBeenCalledTimes(1)
      expect(mocks.posts).toHaveBeenLastCalledWith(
        'author-one',
        { cursor: null, limit: 24 },
        expect.any(Object)
      )
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['Updated'])
      expect(wrapper.get('.author-load-more button').text()).toBe('common.loadMore')
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps loaded content and the cursor available after a failed request', async () => {
    mocks.posts.mockRejectedValueOnce(new Error('offline'))
    const wrapper = setup()
    await flushPromises()
    await wrapper.get('.author-load-more button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('common.error')
    expect(wrapper.findAll('.test-post')).toHaveLength(1)
    expect(wrapper.get('.author-load-more button').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })
})
