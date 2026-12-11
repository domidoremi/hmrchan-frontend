import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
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
        StateIndicator: true,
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
  it('restores a saved first-page cursor and continues after returning to an unavailable author', async () => {
    const wrapper = setup()
    try {
      await flushPromises()
      const saved = vi
        .mocked(setPublicSnapshot)
        .mock.calls.find(([scope]) => scope === 'author/detail')
      expect(saved).toEqual([
        'author/detail',
        { id: 'author-one' },
        expect.objectContaining({ next_cursor: 'cursor-two', has_more: true }),
      ])
      const savedPage = saved?.[2]
      expect(savedPage).toBeDefined()

      mocks.posts.mockResolvedValueOnce({ items: [], has_more: false })
      route.params.id = 'author-two'
      await flushPromises()
      mocks.author.mockRejectedValueOnce(new Error('Service Unavailable'))
      mocks.posts.mockResolvedValueOnce({ items: [], has_more: false })
      vi.mocked(getPublicSnapshot).mockResolvedValueOnce(savedPage)
      route.params.id = 'author-one'
      await flushPromises()
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['First item'])
      expect(wrapper.get('.author-load-more button').text()).toBe('common.loadMore')

      mocks.posts.mockResolvedValueOnce({
        items: [{ id: 'post-two', title: 'Second item' }],
        next_cursor: 'cursor-three',
        has_more: true,
      })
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

      mocks.posts.mockResolvedValueOnce({
        items: [{ id: 'post-three', title: 'Invalid page' }],
        next_cursor: 'cursor-two',
        has_more: true,
      })
      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()
      expect(wrapper.get('[role="alert"]').text()).toBe('common.error')
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual([
        'First item',
        'Second item',
      ])
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    { name: 'legacy metadata', pagination: {} },
    { name: 'a missing cursor', pagination: { has_more: true, next_cursor: null } },
    { name: 'a blank cursor', pagination: { has_more: true, next_cursor: '  ' } },
  ])('offers a first-page retry for a saved page with $name', async ({ pagination }) => {
    mocks.author.mockRejectedValueOnce(new Error('Service Unavailable'))
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce({
      author: { id: 'author-one', username: 'saved', display_name: 'Saved author' },
      posts: [{ id: 'saved-post', title: 'Saved item' }],
      ...pagination,
    })
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['Saved item'])
      expect(wrapper.get('.author-load-more button').text()).toBe('common.retry')

      mocks.posts.mockResolvedValueOnce({
        items: [{ id: 'recovered-post', title: 'Recovered item' }],
        next_cursor: 'recovered-cursor',
        has_more: true,
      })
      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()
      expect(mocks.posts).toHaveBeenLastCalledWith(
        'author-one',
        { cursor: null, limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['Recovered item'])
      expect(wrapper.get('.author-load-more button').text()).toBe('common.loadMore')
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps a completed saved page terminal', async () => {
    mocks.author.mockRejectedValueOnce(new Error('Service Unavailable'))
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce({
      author: { id: 'author-one', username: 'saved', display_name: 'Saved author' },
      posts: [{ id: 'saved-post', title: 'Saved item' }],
      next_cursor: null,
      has_more: false,
    })
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['Saved item'])
      expect(wrapper.find('.author-load-more').exists()).toBe(false)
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

  it.each([
    ['repeats the current cursor', 'cursor-two'],
    ['returns no cursor', null],
    ['returns a blank cursor', '  '],
  ])(
    'keeps the cursor and loaded posts when a page %s while more data is reported',
    async (_, nextCursor) => {
      mocks.posts
        .mockResolvedValueOnce({
          items: [{ id: 'post-two', title: 'Second item' }],
          next_cursor: nextCursor,
          has_more: true,
        })
        .mockResolvedValueOnce({
          items: [{ id: 'post-two', title: 'Second item' }],
          next_cursor: 'cursor-three',
          has_more: true,
        })

      const wrapper = setup()
      await flushPromises()
      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()

      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['First item'])
      expect(wrapper.get('[role="alert"]').text()).toBe('common.error')
      expect(wrapper.get('.author-load-more button').attributes('disabled')).toBeUndefined()

      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()

      expect(mocks.posts.mock.calls.map(([authorId, params]) => [authorId, params])).toEqual([
        ['author-one', { cursor: null, limit: 24 }],
        ['author-one', { cursor: 'cursor-two', limit: 24 }],
        ['author-one', { cursor: 'cursor-two', limit: 24 }],
      ])
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual([
        'First item',
        'Second item',
      ])
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      wrapper.unmount()
    }
  )
})
