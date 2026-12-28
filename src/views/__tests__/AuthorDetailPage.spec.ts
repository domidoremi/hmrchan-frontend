import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import { authorCache, getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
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
vi.mock('@/api', async () => ({
  authorService: { getAuthor: mocks.author, listAuthorPosts: mocks.posts },
  ApiError: (await import('@/api/client')).ApiError,
}))
vi.mock('@/utils/clientReporter', () => ({ reportClientError: vi.fn() }))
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
        StateIndicator: {
          props: ['variant'],
          template: '<div :data-state="variant" />',
        },
        PostCard: {
          props: ['post'],
          template: '<article class="test-post">{{ post.title }}</article>',
        },
        Button: { props: ['disabled'], template: '<button :disabled="disabled"><slot /></button>' },
      },
    },
  })
const firstPage = {
  items: [{ id: 'post-one', title: 'First item' }],
  next_cursor: 'cursor-two',
  has_more: true,
}
beforeEach(() => {
  vi.resetAllMocks()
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
  mocks.posts.mockResolvedValueOnce(firstPage)
})

describe('independent author details and posts', () => {
  it('shows the profile before the posts settle and retries only the failed list', async () => {
    const pending = Promise.withResolvers<typeof firstPage>()
    mocks.posts.mockReset().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(firstPage)
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Author')
      expect(wrapper.get('.author-avatar').attributes('data-author-id')).toBe('author-one')
      expect(wrapper.find('[data-state="empty"]').exists()).toBe(false)
      pending.reject(new ApiError('Posts unavailable', 404))
      await flushPromises()
      expect(wrapper.text()).toContain('Current biography')
      expect(wrapper.get('[role="alert"]').text()).toBe('Posts unavailable')
      expect(wrapper.find('[data-state="empty"]').exists()).toBe(false)
      const retry = wrapper.get('.author-load-more button')
      expect(retry.text()).toBe('common.retry')
      await retry.trigger('click')
      await flushPromises()
      expect(wrapper.get('.test-post').text()).toBe('First item')
      expect(mocks.author).toHaveBeenCalledTimes(1)
      expect(mocks.posts).toHaveBeenCalledTimes(2)
      expect(mocks.posts).toHaveBeenLastCalledWith(
        'author-one',
        { cursor: null, limit: 24 },
        expect.anything()
      )
    } finally {
      wrapper.unmount()
    }
  })

  it('allows pagination before the profile settles and retains both pages on profile retry', async () => {
    const pending = Promise.withResolvers<never>()
    mocks.author.mockReturnValueOnce(pending.promise)
    mocks.posts.mockResolvedValueOnce({
      items: [{ id: 'post-two', title: 'Second item' }],
      next_cursor: null,
      has_more: false,
    })
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.get('.test-post').text()).toBe('First item')
      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()
      pending.reject(new Error('offline'))
      await flushPromises()
      expect(wrapper.text()).toContain('Second item')
      expect(setPublicSnapshot).not.toHaveBeenCalled()
      const retry = wrapper.get('.author-header button')
      expect(retry.text()).toBe('common.retry')
      await retry.trigger('click')
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Author')
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual([
        'First item',
        'Second item',
      ])
      expect(mocks.author).toHaveBeenCalledTimes(2)
      expect(mocks.posts).toHaveBeenCalledTimes(2)
      expect(setPublicSnapshot).toHaveBeenCalledWith(
        'author/detail',
        { id: 'author-one' },
        { author: expect.objectContaining({ id: 'author-one' }), posts: firstPage.items }
      )
    } finally {
      wrapper.unmount()
    }
  })

  it('treats a missing author as a page-level 404 and stops its outstanding posts', async () => {
    const pending = Promise.withResolvers<typeof firstPage>()
    mocks.author.mockRejectedValueOnce(new ApiError('Gone', 404))
    mocks.posts.mockReset().mockReturnValueOnce(pending.promise)
    vi.mocked(authorCache.getAuthor).mockResolvedValueOnce({
      id: 'author-one',
      data: { id: 'author-one', username: 'cached' },
      cached_at: 1,
    })
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.find('[data-state="not-found"]').exists()).toBe(true)
      expect(mocks.posts.mock.calls[0]?.[2].signal.aborted).toBe(true)
      pending.resolve(firstPage)
      await flushPromises()
      expect(wrapper.text()).not.toContain('cached')
      expect(wrapper.find('.test-post').exists()).toBe(false)
      expect(setPublicSnapshot).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('uses cached posts only for a failed list and replaces them on a successful retry', async () => {
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce({
      author: { id: 'author-one', username: 'old' },
      posts: [{ id: 'old-post', title: 'Old post' }],
    })
    mocks.posts
      .mockReset()
      .mockRejectedValueOnce(new ApiError('Unavailable', 503))
      .mockResolvedValueOnce(firstPage)
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Author')
      expect(wrapper.get('.test-post').text()).toBe('Old post')
      expect(setPublicSnapshot).not.toHaveBeenCalled()
      const retry = wrapper.get('.author-load-more button')
      await Promise.all([retry.trigger('click'), retry.trigger('click')])
      await flushPromises()
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['First item'])
      expect(mocks.author).toHaveBeenCalledTimes(1)
      expect(mocks.posts).toHaveBeenCalledTimes(2)
      expect(setPublicSnapshot).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('does not block on slow author cache reads or discard live data on cache write failures', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof authorCache.getAuthor>>>()
    vi.mocked(authorCache.getAuthor).mockReturnValueOnce(pending.promise)
    vi.mocked(authorCache.setAuthor).mockRejectedValueOnce(new Error('cache full'))
    vi.mocked(setPublicSnapshot).mockRejectedValueOnce(new Error('cache full'))
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Author')
      expect(wrapper.get('.test-post').text()).toBe('First item')
      pending.resolve({
        id: 'author-one',
        data: { id: 'author-one', username: 'cached' },
        cached_at: 1,
      })
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Author')
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('cancels an old author retry and pending posts together on a route change', async () => {
    const pendingAuthor = Promise.withResolvers<{ id: string; username: string }>()
    const pendingPosts = Promise.withResolvers<typeof firstPage>()
    mocks.author
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(pendingAuthor.promise)
      .mockResolvedValueOnce({ id: 'author-two', username: 'second' })
    mocks.posts
      .mockReset()
      .mockReturnValueOnce(pendingPosts.promise)
      .mockResolvedValueOnce({ items: [], has_more: false })
    const wrapper = setup()
    try {
      await flushPromises()
      await wrapper.get('.author-header button').trigger('click')
      route.params.id = 'author-two'
      route.path = '/author/author-two'
      await flushPromises()
      expect(mocks.author.mock.calls[1]?.[1].signal.aborted).toBe(true)
      expect(mocks.posts.mock.calls[0]?.[2].signal.aborted).toBe(true)
      pendingAuthor.resolve({ id: 'author-one', username: 'old' })
      pendingPosts.resolve(firstPage)
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('second')
      expect(wrapper.find('[data-state="empty"]').exists()).toBe(true)
      expect(wrapper.find('.test-post').exists()).toBe(false)
      expect(setPublicSnapshot).toHaveBeenCalledTimes(1)
      expect(setPublicSnapshot).toHaveBeenCalledWith(
        'author/detail',
        { id: 'author-two' },
        expect.objectContaining({ posts: [] })
      )
    } finally {
      wrapper.unmount()
    }
  })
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

describe('author detail pagination', () => {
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
    expect(wrapper.findAll('.test-post')).toHaveLength(2)
    expect(wrapper.find('.author-load-more').exists()).toBe(false)
    wrapper.unmount()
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
