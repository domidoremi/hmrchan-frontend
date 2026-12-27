import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import {
  authorCache,
  deletePublicSnapshot,
  getPublicSnapshot,
  setPublicSnapshot,
} from '@/utils/cache'
import { reportClientError } from '@/utils/clientReporter'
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
  ApiError: (await import('@/api/client/error-mapping')).ApiError,
}))
vi.mock('@/utils/cache', () => ({
  authorCache: {
    getAuthor: vi.fn(),
    setAuthor: vi.fn(),
    deleteAuthor: vi.fn(async () => undefined),
  },
  deletePublicSnapshot: vi.fn(async () => undefined),
  getPublicSnapshot: vi.fn(),
  setPublicSnapshot: vi.fn(),
}))
vi.mock('@/utils/pageMeta', () => ({ applyPageMeta: vi.fn() }))
vi.mock('@/utils/clientReporter', () => ({ reportClientError: vi.fn() }))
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
function visitAuthor() {
  route.name = 'author-detail'
  route.params.id = 'author-one'
  route.path = '/author/author-one'
}

function visitPost() {
  route.name = 'post-detail'
  route.params.id = 'post-two'
  route.path = '/post/post-two'
}

beforeEach(() => {
  vi.resetAllMocks()
  transitionAuthSessionScope(null)
  visitAuthor()
  mocks.author.mockResolvedValue({
    id: 'author-one',
    username: 'reader',
    display_name: 'Author',
    bio: 'Current biography',
    post_count: 3,
  })
  mocks.posts
    .mockResolvedValue({ items: [], next_cursor: null, has_more: false })
    .mockResolvedValueOnce({
      items: [{ id: 'post-one', title: 'First item' }],
      next_cursor: 'cursor-two',
      has_more: true,
    })
})

it('loads live data without waiting for a slow cached profile and ignores its late metadata', async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof authorCache.getAuthor>>>()
  const writing = Promise.withResolvers<void>()
  vi.mocked(authorCache.getAuthor).mockReturnValueOnce(pending.promise)
  vi.mocked(authorCache.setAuthor).mockReturnValueOnce(writing.promise)
  const wrapper = setup()
  try {
    await flushPromises()
    expect(mocks.author).toHaveBeenCalledOnce()
    expect(mocks.posts).toHaveBeenCalledOnce()
    expect(wrapper.get('h1').text()).toBe('Author')
    pending.resolve({ id: 'author-one', data: { display_name: 'Earlier' }, cached_at: Date.now() })
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Author')
    expect(applyPageMeta).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Author' }))
  } finally {
    pending.resolve(undefined)
    writing.resolve()
    wrapper.unmount()
  }
})

it.each(['author', 'session'] as const)(
  'ignores a pending cached profile after changing the %s',
  async (change) => {
    const cached = Promise.withResolvers<Awaited<ReturnType<typeof authorCache.getAuthor>>>()
    const live = Promise.withResolvers<{ display_name: string }>()
    vi.mocked(authorCache.getAuthor).mockReturnValueOnce(cached.promise)
    mocks.author.mockReturnValue(live.promise)
    const wrapper = setup()
    try {
      await flushPromises()
      const signal = mocks.author.mock.lastCall?.[1]?.signal
      if (change === 'author') {
        route.params.id = 'author-two'
        route.path = '/author/author-two'
      } else transitionAuthSessionScope('another-user')
      await flushPromises()
      expect(signal?.aborted).toBe(true)
      expect(mocks.author).toHaveBeenCalledTimes(2)
      vi.mocked(applyPageMeta).mockClear()
      cached.resolve({
        id: 'author-one',
        data: { display_name: 'Earlier' },
        cached_at: Date.now(),
      })
      await flushPromises()
      expect(applyPageMeta).not.toHaveBeenCalled()
      live.resolve({ display_name: 'Current' })
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Current')
      expect(applyPageMeta).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Current' }))
    } finally {
      cached.resolve(undefined)
      live.resolve({ display_name: 'Current' })
      wrapper.unmount()
    }
  }
)

it('uses cached metadata only until the live author arrives', async () => {
  const pending = Promise.withResolvers<{ display_name: string }>()
  mocks.author.mockReturnValueOnce(pending.promise)
  vi.mocked(authorCache.getAuthor).mockResolvedValueOnce({
    id: 'author-one',
    data: { display_name: 'Earlier' },
    cached_at: Date.now(),
  })
  const wrapper = setup()
  try {
    await flushPromises()
    expect(applyPageMeta).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Earlier' }))
    pending.resolve({ display_name: 'Live' })
    await flushPromises()
    expect(applyPageMeta).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Live' }))
    expect(wrapper.get('h1').text()).toBe('Live')
  } finally {
    wrapper.unmount()
  }
})

it('ignores invalid cached metadata and uses the same trimmed live title on the page and in metadata', async () => {
  vi.mocked(authorCache.getAuthor).mockResolvedValueOnce({
    id: 'author-one',
    data: { display_name: 'Earlier', avatar_url: 42 },
    cached_at: Date.now(),
  })
  mocks.author.mockResolvedValueOnce({
    id: 'author-one',
    display_name: '   ',
    name: '  Live author  ',
    username: 'reader',
    bio: null,
  })
  const wrapper = setup()
  try {
    await flushPromises()
    expect(applyPageMeta).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: 'Live author' })
    )
    expect(wrapper.get('h1').text()).toBe('Live author')
  } finally {
    wrapper.unmount()
  }
})

it('clears cached author metadata and allows retry without waiting for snapshot removal', async () => {
  const id = '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10'
  route.params.id = id.toUpperCase()
  route.path = '/author/' + route.params.id
  const deletion = Promise.withResolvers<void>()
  const failure = new Error('Removal failed')
  vi.mocked(authorCache.getAuthor).mockResolvedValueOnce({
    id,
    data: { display_name: 'Cached author' },
    cached_at: Date.now(),
  })
  vi.mocked(authorCache.deleteAuthor).mockRejectedValueOnce(failure)
  vi.mocked(deletePublicSnapshot).mockReturnValueOnce(deletion.promise)
  mocks.author.mockRejectedValueOnce(new ApiError('Gone', 410))
  const wrapper = setup()
  try {
    await flushPromises()
    expect(wrapper.get('state-indicator-stub').attributes('variant')).toBe('error')
    expect(applyPageMeta).toHaveBeenLastCalledWith({ canonicalPath: route.path })
    expect(authorCache.getAuthor).toHaveBeenCalledWith(id)
    expect(authorCache.deleteAuthor).toHaveBeenCalledExactlyOnceWith(id)
    expect(deletePublicSnapshot).toHaveBeenCalledExactlyOnceWith('author/detail', { id })
    expect(reportClientError).toHaveBeenCalledWith('author.cache_delete_failed', failure, {
      source: 'author',
    })
    mocks.author.mockResolvedValueOnce({ id, display_name: 'Current' })
    wrapper.getComponent({ name: 'StateIndicator' }).vm.$emit('action')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Current')
    expect(authorCache.setAuthor).toHaveBeenCalledWith(id, expect.objectContaining({ id }))
    expect(setPublicSnapshot).toHaveBeenCalledWith('author/detail', { id }, expect.any(Object))
  } finally {
    deletion.resolve()
    wrapper.unmount()
  }
})

it('shows live results when the cached profile cannot be read', async () => {
  const failure = new Error('Profile read failed')
  vi.mocked(authorCache.getAuthor).mockRejectedValueOnce(failure)
  const wrapper = setup()
  try {
    await flushPromises()
    expect(reportClientError).toHaveBeenCalledWith('author.cache_read_failed', failure)
    expect(wrapper.get('h1').text()).toBe('Author')
    expect(wrapper.get('.test-post').text()).toBe('First item')
  } finally {
    wrapper.unmount()
  }
})

it.each(['author', 'snapshot'] as const)(
  'shows the live page and permits pagination while the %s write is pending',
  async (write) => {
    const pending = Promise.withResolvers<void>()
    if (write === 'author') vi.mocked(authorCache.setAuthor).mockReturnValueOnce(pending.promise)
    else vi.mocked(setPublicSnapshot).mockReturnValueOnce(pending.promise)
    mocks.posts.mockResolvedValueOnce({
      items: [{ id: 'post-two', title: 'Second item' }],
      has_more: false,
    })
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Author')
      expect(wrapper.get('.test-post').text()).toBe('First item')
      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()
      expect(mocks.posts).toHaveBeenLastCalledWith(
        'author-one',
        { cursor: 'cursor-two', limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      pending.resolve()
      await flushPromises()
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual([
        'First item',
        'Second item',
      ])
      expect(setPublicSnapshot).toHaveBeenCalledWith(
        'author/detail',
        { id: 'author-one' },
        expect.objectContaining({ posts: [{ id: 'post-one', title: 'First item' }] })
      )
    } finally {
      pending.resolve()
      wrapper.unmount()
    }
  }
)

it('saves the author and first page together even if the profile cache write fails', async () => {
  const failure = new Error('Profile write failed')
  vi.mocked(authorCache.setAuthor).mockRejectedValueOnce(failure)
  const wrapper = setup()
  try {
    await flushPromises()
    expect(reportClientError).toHaveBeenCalledWith('author.cache_write_failed', failure)
    expect(wrapper.get('h1').text()).toBe('Author')
    expect(setPublicSnapshot).toHaveBeenCalledExactlyOnceWith(
      'author/detail',
      { id: 'author-one' },
      {
        author: expect.objectContaining({ id: 'author-one', display_name: 'Author' }),
        posts: [{ id: 'post-one', title: 'First item' }],
        next_cursor: 'cursor-two',
        has_more: true,
      }
    )
  } finally {
    wrapper.unmount()
  }
})

it('does not publish malformed live metadata to the page or either cache', async () => {
  mocks.author.mockResolvedValueOnce({ id: 'author-one', username: 'reader', bio: 42 })
  const wrapper = setup()
  try {
    await flushPromises()
    expect(wrapper.get('state-indicator-stub').attributes('variant')).toBe('error')
    expect(applyPageMeta).not.toHaveBeenCalled()
    expect(authorCache.setAuthor).not.toHaveBeenCalled()
    expect(setPublicSnapshot).not.toHaveBeenCalled()
  } finally {
    wrapper.unmount()
  }
})

it('keeps a paginated author visible if the snapshot write fails', async () => {
  const failure = new Error('Snapshot write failed')
  vi.mocked(setPublicSnapshot).mockRejectedValueOnce(failure)
  const wrapper = setup()
  try {
    await flushPromises()
    expect(reportClientError).toHaveBeenCalledWith('author.cache_write_failed', failure)
    expect(wrapper.get('h1').text()).toBe('Author')
    expect(wrapper.get('.test-post').text()).toBe('First item')
    expect(wrapper.get('.author-load-more button').attributes('disabled')).toBeUndefined()
  } finally {
    wrapper.unmount()
  }
})

it.each(['author', 'posts'] as const)(
  'cancels the other request while reading a snapshot after %s fails',
  async (failed) => {
    const saved = {
      author: { id: 'author-one', username: 'saved', display_name: 'Saved author' },
      posts: [{ id: 'saved-post', title: 'Saved post' }],
      has_more: false,
    }
    const snapshot = Promise.withResolvers<typeof saved>()
    vi.mocked(getPublicSnapshot).mockReturnValueOnce(snapshot.promise)
    const pending = Promise.withResolvers<void>()
    mocks.posts.mockReset()
    mocks[failed].mockRejectedValueOnce(new Error('Service Unavailable'))
    mocks[failed === 'author' ? 'posts' : 'author'].mockReturnValueOnce(pending.promise)
    const wrapper = setup()
    try {
      await flushPromises()
      expect(getPublicSnapshot).toHaveBeenCalledWith('author/detail', { id: 'author-one' })
      const signal =
        failed === 'author'
          ? mocks.posts.mock.lastCall?.[2]?.signal
          : mocks.author.mock.lastCall?.[1]?.signal
      expect(signal?.aborted).toBe(true)

      snapshot.resolve(saved)
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Saved author')
      expect(wrapper.get('.test-post').text()).toBe('Saved post')
    } finally {
      pending.resolve()
      wrapper.unmount()
    }
  }
)

it.each([
  { author: { id: 'other', display_name: 'Other' }, posts: [{ id: 'saved', title: 'Wrong' }] },
  { author: { display_name: 'Missing identity' }, posts: [] },
  { author: { id: 'author-one', display_name: 'Incomplete' }, posts: null },
  { author: { id: 'author-one', display_name: 'Incomplete' }, posts: [null] },
  {
    author: { id: 'author-one', display_name: 'Incomplete' },
    posts: [{ id: 'saved', platform: 42 }],
  },
  {
    author: { id: 'author-one', display_name: 'Incomplete' },
    posts: [{ id: 'saved', tags: 'one' }],
  },
])('does not publish an unrelated or incomplete offline author page: %j', async (snapshot) => {
  mocks.author.mockRejectedValueOnce(new Error('Service Unavailable'))
  vi.mocked(getPublicSnapshot).mockResolvedValueOnce(snapshot)
  const wrapper = setup()
  try {
    await flushPromises()
    expect(getPublicSnapshot).toHaveBeenCalledOnce()
    expect(wrapper.find('h1').exists()).toBe(false)
    expect(wrapper.find('.test-post').exists()).toBe(false)
    expect(wrapper.get('state-indicator-stub').attributes('variant')).toBe('error')
    expect(applyPageMeta).not.toHaveBeenCalled()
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

describe('author detail pagination', () => {
  it.each(['request failure', 'invalid cursor'] as const)(
    'only shows an empty result after retrying an empty continuation with %s',
    async (failure) => {
      const pending = Promise.withResolvers<{
        items: never[]
        has_more: boolean
        next_cursor: null
      }>()
      mocks.posts
        .mockReset()
        .mockResolvedValueOnce({ items: [], next_cursor: 'cursor-two', has_more: true })
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })
      const wrapper = setup()
      try {
        await flushPromises()
        const empty = () => wrapper.find('[variant="empty"]').exists()
        const button = wrapper.get('.author-load-more button')
        expect.soft(empty()).toBe(false)
        expect(button.text()).toBe('common.loadMore')
        await button.trigger('click')
        expect(button.attributes('disabled')).toBeUndefined()
        expect(button.attributes('aria-disabled')).toBe('true')
        expect(button.attributes('aria-busy')).toBe('true')
        expect(button.text()).toBe('common.loadingMore')
        await button.trigger('click')
        expect(mocks.posts).toHaveBeenCalledTimes(2)
        expect.soft(empty()).toBe(false)

        if (failure === 'request failure') pending.reject(new Error('offline'))
        else pending.resolve({ items: [], next_cursor: null, has_more: true })
        await flushPromises()
        expect(wrapper.get('[role="alert"]').text()).toBe('common.error')
        expect.soft(empty()).toBe(false)
        expect.soft(button.text()).toBe('common.retry')
        expect(button.attributes('aria-disabled')).toBeUndefined()
        expect(button.attributes('aria-busy')).toBeUndefined()

        await button.trigger('click')
        await flushPromises()
        expect(mocks.posts.mock.calls.map(([, params]) => params.cursor)).toEqual([
          null,
          'cursor-two',
          'cursor-two',
        ])
        expect(empty()).toBe(true)
        expect(wrapper.find('.author-load-more').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('retries an empty first page with a missing cursor before showing an empty result', async () => {
    mocks.posts
      .mockReset()
      .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: true })
      .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })
    const wrapper = setup()
    try {
      await flushPromises()
      expect.soft(wrapper.find('[variant="empty"]').exists()).toBe(false)
      expect(setPublicSnapshot).not.toHaveBeenCalled()
      const button = wrapper.get('.author-load-more button')
      expect(button.text()).toBe('common.retry')
      await button.trigger('click')
      await flushPromises()
      expect(mocks.posts.mock.calls.map(([, params]) => params.cursor)).toEqual([null, null])
      expect(wrapper.find('[variant="empty"]').exists()).toBe(true)
      expect(wrapper.find('.author-load-more').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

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
    { name: 'a numeric cursor', pagination: { has_more: true, next_cursor: 42 } },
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

  it.each([
    { posts: [], next_cursor: 'saved-cursor', has_more: true },
    { posts: [{ id: 'saved' }], next_cursor: 'saved-cursor', has_more: true },
    { posts: [{ id: 'saved' }], next_cursor: null, has_more: false },
  ])('does not save a stalled first page over a usable snapshot: %j', async (page) => {
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce({
      author: { id: 'author-one', username: 'saved' },
      ...page,
    })
    mocks.posts
      .mockReset()
      .mockResolvedValueOnce({
        items: [{ id: 'live', title: 'Live item' }],
        next_cursor: '  ',
        has_more: true,
      })
      .mockResolvedValueOnce({ items: [], next_cursor: 'recovered', has_more: true })
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.get('.test-post').text()).toBe('Live item')
      expect(wrapper.get('.author-load-more button').text()).toBe('common.retry')
      expect(authorCache.setAuthor).toHaveBeenCalledOnce()
      expect(setPublicSnapshot).not.toHaveBeenCalled()
      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()
      expect(getPublicSnapshot).toHaveBeenCalledExactlyOnceWith('author/detail', {
        id: 'author-one',
      })
      expect(setPublicSnapshot).toHaveBeenCalledExactlyOnceWith(
        'author/detail',
        { id: 'author-one' },
        expect.objectContaining({ next_cursor: 'recovered', has_more: true })
      )
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['unavailable', 'stalled'] as const)(
    'keeps a saved page when the retry is %s until a usable first page arrives',
    async (failure) => {
      mocks.author.mockRejectedValueOnce(new Error('Service Unavailable'))
      vi.mocked(getPublicSnapshot).mockResolvedValueOnce({
        author: { id: 'author-one', display_name: 'Saved author' },
        posts: [{ id: 'saved-post', title: 'Saved item' }],
      })
      const wrapper = setup()
      try {
        await flushPromises()
        const retry = wrapper.get('.author-load-more button')
        if (failure === 'unavailable')
          mocks.posts.mockRejectedValueOnce(new Error('Service Unavailable'))
        else mocks.posts.mockResolvedValueOnce({ items: [], next_cursor: ' ', has_more: true })
        await retry.trigger('click')
        await flushPromises()
        expect(wrapper.get('h1').text()).toBe('Saved author')
        expect(wrapper.get('.test-post').text()).toBe('Saved item')
        expect(wrapper.get('[role="alert"]').text()).toBe('common.error')
        expect(wrapper.get('.author-load-more button').element).toBe(retry.element)
        expect(getPublicSnapshot).toHaveBeenCalledOnce()
        expect(authorCache.getAuthor).toHaveBeenCalledOnce()
        expect(authorCache.setAuthor).not.toHaveBeenCalled()
        expect(applyPageMeta).toHaveBeenLastCalledWith(
          expect.objectContaining({ title: 'Saved author' })
        )
        mocks.posts.mockResolvedValueOnce({
          items: [{ id: 'fresh', title: 'New post' }],
          has_more: false,
        })
        await retry.trigger('click')
        await flushPromises()
        expect(wrapper.get('h1').text()).toBe('Author')
        expect(wrapper.get('.test-post').text()).toBe('New post')
        expect(wrapper.find('.author-load-more').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each(['author', 'session'] as const)(
    'drops the retry page when the %s changes',
    async (change) => {
      const old = Promise.withResolvers<never>()
      const next = Promise.withResolvers<{ items: never[]; has_more: boolean }>()
      mocks.posts
        .mockReset()
        .mockResolvedValueOnce({ items: [{ id: 'post-one', title: 'First item' }], has_more: true })
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(next.promise)
      const wrapper = setup()
      try {
        await flushPromises()
        await wrapper.get('.author-load-more button').trigger('click')
        const signal = mocks.posts.mock.lastCall?.[2]?.signal
        const id = change === 'author' ? 'author-two' : 'author-one'
        mocks.author.mockResolvedValueOnce({ id, display_name: 'Current author' })
        if (change === 'author') {
          route.params.id = id
          route.path = '/author/author-two'
        } else transitionAuthSessionScope('another-user')
        await flushPromises()
        expect(signal?.aborted).toBe(true)
        expect(wrapper.find('h1').exists()).toBe(false)
        expect(wrapper.find('.test-post').exists()).toBe(false)
        next.resolve({ items: [], has_more: false })
        await flushPromises()
        old.reject(new ApiError('Late retry failure', 403))
        await flushPromises()
        expect(authorCache.deleteAuthor).not.toHaveBeenCalled()
        expect(deletePublicSnapshot).not.toHaveBeenCalled()
        expect(wrapper.get('h1').text()).toBe('Current author')
        expect(wrapper.find('.test-post').exists()).toBe(false)
        expect(wrapper.find('.author-load-more').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('keeps a completed retry when an older snapshot check finishes late', async () => {
    const read = Promise.withResolvers<undefined>()
    vi.mocked(getPublicSnapshot).mockReturnValueOnce(read.promise)
    mocks.posts
      .mockReset()
      .mockResolvedValueOnce({ items: [{ id: 'old' }], has_more: true })
      .mockResolvedValueOnce({ items: [{ id: 'new', title: 'New item' }], has_more: false })
    const wrapper = setup()
    try {
      await flushPromises()
      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()
      read.resolve(undefined)
      await flushPromises()
      expect(wrapper.get('.test-post').text()).toBe('New item')
      expect(setPublicSnapshot).toHaveBeenCalledExactlyOnceWith(
        'author/detail',
        { id: 'author-one' },
        expect.objectContaining({ posts: [{ id: 'new', title: 'New item' }], has_more: false })
      )
    } finally {
      read.resolve(undefined)
      wrapper.unmount()
    }
  })

  it('keeps live posts without writing a stalled page if the snapshot cannot be checked', async () => {
    const failure = new Error('Snapshot read failed')
    vi.mocked(getPublicSnapshot).mockRejectedValueOnce(failure)
    mocks.posts.mockReset().mockResolvedValueOnce({
      items: [{ id: 'current', title: 'Current item' }],
      next_cursor: null,
      has_more: true,
    })
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.get('.test-post').text()).toBe('Current item')
      expect(wrapper.get('.author-load-more button').text()).toBe('common.retry')
      expect(setPublicSnapshot).not.toHaveBeenCalled()
      expect(reportClientError).toHaveBeenCalledWith('author.cache_read_failed', failure, {
        source: 'snapshot',
      })
    } finally {
      wrapper.unmount()
    }
  })

  it.each([null, '  ', 42])('retries a live first page with invalid cursor %j', async (cursor) => {
    mocks.posts
      .mockReset()
      .mockResolvedValueOnce({
        items: [{ id: 'post-one', title: 'First item' }],
        next_cursor: cursor,
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [{ id: 'post-two', title: 'Recovered item' }],
        next_cursor: 'recovered-cursor',
        has_more: true,
      })
      .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.get('.test-post').text()).toBe('First item')
      expect(wrapper.get('.author-load-more button').text()).toBe('common.retry')
      expect(setPublicSnapshot).toHaveBeenCalledWith(
        'author/detail',
        { id: 'author-one' },
        expect.objectContaining({ next_cursor: null, has_more: true })
      )
      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()
      expect(mocks.posts).toHaveBeenLastCalledWith(
        'author-one',
        { cursor: null, limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(wrapper.get('.test-post').text()).toBe('Recovered item')
      expect(wrapper.get('.author-load-more button').text()).toBe('common.loadMore')
      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()
      expect(mocks.posts).toHaveBeenLastCalledWith(
        'author-one',
        { cursor: 'recovered-cursor', limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(wrapper.find('.author-load-more').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('renders and saves the first occurrence of each post on a completed live page', async () => {
    const first = { id: '019AB001-0000-7000-8000-000000000001', title: 'First item' }
    const second = { id: 'post-two', title: 'Second item' }
    mocks.posts.mockReset().mockResolvedValueOnce({
      items: [
        first,
        second,
        { id: first.id, title: 'Duplicate' },
        { id: first.id.toLowerCase(), title: 'Alias' },
      ],
      next_cursor: null,
      has_more: false,
    })
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual([
        'First item',
        'Second item',
      ])
      expect(setPublicSnapshot).toHaveBeenCalledWith(
        'author/detail',
        { id: 'author-one' },
        expect.objectContaining({ posts: [first, second] })
      )
      expect(wrapper.find('.author-load-more').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('restores a completed saved page without duplicate posts', async () => {
    const uuid = '019AB001-0000-7000-8000-000000000001'
    mocks.author.mockRejectedValueOnce(new Error('Service Unavailable'))
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce({
      author: { id: 'author-one', username: 'saved', display_name: 'Saved author' },
      posts: [
        { id: uuid, title: 'Saved item' },
        { id: uuid, title: 'Duplicate' },
        { id: uuid.toLowerCase(), title: 'Alias' },
      ],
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

  it.each(['before leaving', 'while away'] as const)(
    'restores the author timeline when pagination finishes %s',
    async (finishTime) => {
      const page = {
        items: [{ id: 'post-two', title: 'Second item' }],
        next_cursor: 'cursor-three',
        has_more: true,
      }
      const pendingPage = Promise.withResolvers<typeof page>()
      mocks.posts.mockReturnValueOnce(pendingPage.promise)
      const wrapper = setup()
      try {
        await flushPromises()
        await wrapper.get('.author-load-more button').trigger('click')
        if (finishTime === 'before leaving') {
          pendingPage.resolve(page)
          await flushPromises()
        }

        visitPost()
        vi.mocked(applyPageMeta).mockClear()
        await flushPromises()
        if (finishTime === 'while away') {
          pendingPage.resolve(page)
          await flushPromises()
        }
        expect(mocks.author).toHaveBeenCalledTimes(1)
        expect(mocks.posts).toHaveBeenCalledTimes(2)
        expect(applyPageMeta).not.toHaveBeenCalled()

        visitAuthor()
        await flushPromises()
        expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual([
          'First item',
          'Second item',
        ])
        expect(mocks.author).toHaveBeenCalledTimes(1)
        expect(mocks.posts).toHaveBeenCalledTimes(2)
        expect(applyPageMeta).toHaveBeenLastCalledWith(
          expect.objectContaining({
            title: 'Author',
            description: 'Current biography',
            canonicalPath: '/author/author-one',
          })
        )

        await wrapper.get('.author-load-more button').trigger('click')
        expect(mocks.posts).toHaveBeenLastCalledWith(
          'author-one',
          { cursor: 'cursor-three', limit: 24 },
          expect.objectContaining({ signal: expect.any(AbortSignal) })
        )
        await flushPromises()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('does not republish a revoked timeline from a slow first-page write while away', async () => {
    const write = Promise.withResolvers<void>()
    const continuation = Promise.withResolvers<never>()
    vi.mocked(authorCache.setAuthor).mockReturnValueOnce(write.promise)
    mocks.posts.mockReturnValueOnce(continuation.promise)
    const wrapper = setup()
    try {
      await flushPromises()
      await wrapper.get('.author-load-more button').trigger('click')
      visitPost()
      await flushPromises()
      vi.mocked(applyPageMeta).mockClear()
      continuation.reject(new ApiError('No access', 403))
      await flushPromises()
      write.resolve()
      await flushPromises()
      expect(setPublicSnapshot).not.toHaveBeenCalled()
      expect(deletePublicSnapshot).toHaveBeenCalledExactlyOnceWith('author/detail', {
        id: 'author-one',
      })
      expect(applyPageMeta).not.toHaveBeenCalled()

      mocks.posts.mockResolvedValueOnce({
        items: [{ id: 'new', title: 'New post' }],
        has_more: false,
      })
      visitAuthor()
      await flushPromises()
      expect(mocks.author).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.test-post').text()).toBe('New post')
    } finally {
      write.resolve()
      wrapper.unmount()
    }
  })

  it('refreshes a saved page when returning to the same author', async () => {
    mocks.author.mockRejectedValueOnce(new Error('Service Unavailable'))
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce({
      author: { id: 'author-one', username: 'saved', display_name: 'Saved author' },
      posts: [{ id: 'saved-post', title: 'Saved item' }],
      has_more: false,
    })
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['Saved item'])

      visitPost()
      await flushPromises()
      mocks.posts.mockResolvedValueOnce({
        items: [{ id: 'live-post', title: 'Live item' }],
        has_more: false,
      })
      visitAuthor()
      await flushPromises()
      expect(mocks.author).toHaveBeenCalledTimes(2)
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['Live item'])
    } finally {
      wrapper.unmount()
    }
  })

  it('cancels cached pagination when the session changes off the author route', async () => {
    transitionAuthSessionScope('first-user')
    const earlierPage = { items: [{ id: 'old-post', title: 'Earlier session' }], has_more: false }
    const pendingPage = Promise.withResolvers<typeof earlierPage>()
    mocks.posts.mockReturnValueOnce(pendingPage.promise)
    const wrapper = setup()
    try {
      await flushPromises()
      await wrapper.get('.author-load-more button').trigger('click')
      const signal = mocks.posts.mock.lastCall?.[2]?.signal
      expect(signal?.aborted).toBe(false)

      visitPost()
      await flushPromises()
      transitionAuthSessionScope('second-user')
      expect(signal?.aborted).toBe(true)
      pendingPage.resolve(earlierPage)
      await flushPromises()
      expect(mocks.posts).toHaveBeenCalledTimes(2)

      mocks.posts.mockResolvedValueOnce({
        items: [{ id: 'new-post', title: 'Current session' }],
        has_more: false,
      })
      visitAuthor()
      await flushPromises()
      expect(mocks.posts).toHaveBeenLastCalledWith(
        'author-one',
        { cursor: null, limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['Current session'])
    } finally {
      wrapper.unmount()
    }
  })

  it('shows backend copy and ignores duplicates within and across pages', async () => {
    const uuid = '019AB001-0000-7000-8000-000000000001'
    mocks.posts.mockResolvedValueOnce({
      items: [
        { id: 'post-one', title: 'Repeated earlier item' },
        { id: uuid, title: 'Second item' },
        { id: uuid, title: 'Duplicate' },
        { id: uuid.toLowerCase(), title: 'Alias' },
      ],
      next_cursor: null,
      has_more: false,
    })
    const wrapper = setup()
    try {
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

  it.each([
    ['repeats the current cursor', 'cursor-two'],
    ['returns no cursor', null],
    ['returns a blank cursor', '  '],
    ['returns a numeric cursor', 42],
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
