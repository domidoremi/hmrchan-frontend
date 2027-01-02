import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, reactive, ref, type Component } from 'vue'
import { createMemoryHistory, createRouter, RouterView, type Router } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import {
  authorCache,
  deletePublicSnapshot,
  getPublicSnapshot,
  setPublicSnapshot,
  type CachedAuthor,
} from '@/utils/cache'
import { applyPageMeta } from '@/utils/pageMeta'
import AuthorDetailPage from '../AuthorDetailPage.vue'

const mocks = vi.hoisted(() => ({
  useRealRouter: false,
  author: vi.fn(),
  posts: vi.fn(),
  fallbackAuthor: vi.fn(),
  fallbackPosts: vi.fn(),
  push: vi.fn(),
  toastError: vi.fn(),
  storeNavigation: vi.fn(),
  cachePreview: vi.fn(),
}))
const locale = ref<'keys' | 'en' | 'ja'>('keys')
const genericErrorMessages = {
  en: 'Unable to load author content',
  ja: '著者の情報を読み込めませんでした',
}
const translate = (key: string) => {
  const currentLocale = locale.value
  return key === 'common.error' && currentLocale !== 'keys'
    ? genericErrorMessages[currentLocale]
    : key
}
const route = reactive({
  name: 'author-detail',
  params: { id: 'author-one' },
  path: '/author/author-one',
})
vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return {
    ...actual,
    useRoute: () => (mocks.useRealRouter ? actual.useRoute() : route),
    useRouter: () => (mocks.useRealRouter ? actual.useRouter() : { push: mocks.push }),
    RouterLink: { template: '<a><slot /></a>' },
  }
})
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: translate, locale }),
}))
vi.mock('@/api', async () => ({
  authorService: { getAuthor: mocks.author, listAuthorPosts: mocks.posts },
  ApiError: (await import('@/api/client')).ApiError,
}))
vi.mock('@/utils/cache', () => ({
  authorCache: { getAuthor: vi.fn(), setAuthor: vi.fn(), deleteAuthor: vi.fn() },
  deletePublicSnapshot: vi.fn(),
  getPublicSnapshot: vi.fn(),
  setPublicSnapshot: vi.fn(),
}))
vi.mock('@/fallbacks/authorsFallback', () => ({
  getFallbackAuthorById: mocks.fallbackAuthor,
  getFallbackAuthorPosts: mocks.fallbackPosts,
}))
vi.mock('@/utils/pageMeta', () => ({ applyPageMeta: vi.fn() }))
vi.mock('@/stores', () => ({ useToastStore: () => ({ error: mocks.toastError }) }))
vi.mock('@/utils/postNavigation', () => ({ storePostNavigationContext: mocks.storeNavigation }))
vi.mock('@/utils/thumbnailPresentation', () => ({ cachePostThumbnailPreview: mocks.cachePreview }))
const setup = (component: Component = AuthorDetailPage, attachTo?: Element, router?: Router) =>
  mount(component, {
    ...(attachTo ? { attachTo } : {}),
    global: {
      ...(router ? { plugins: [router] } : {}),
      mocks: { $t: translate },
      stubs: {
        Avatar: true,
        Skeleton: true,
        StateIndicator: {
          name: 'UiStateIndicator',
          props: ['variant', 'description'],
          template: "<div :data-state='variant' />",
        },
        PostCard: {
          name: 'PostCard',
          props: ['post'],
          emits: ['click'],
          template:
            '<button type="button" class="test-post" :data-post-id="post.id" @click="$emit(\'click\', post.id, null)">{{ post.title }}</button>',
        },
        Button: {
          props: ['disabled', 'loading'],
          template:
            '<button :disabled="disabled || loading" :aria-busy="loading ? true : undefined"><slot /></button>',
        },
      },
    },
  })
const firstPage = {
  items: [{ id: 'post-one', title: 'First item' }],
  next_cursor: 'cursor-two',
  has_more: true,
}
beforeEach(() => {
  vi.clearAllMocks()
  transitionAuthSessionScope(null)
  vi.mocked(authorCache.getAuthor).mockReset().mockResolvedValue(undefined)
  vi.mocked(authorCache.setAuthor).mockReset().mockResolvedValue(undefined)
  vi.mocked(getPublicSnapshot).mockReset().mockResolvedValue(undefined)
  vi.mocked(setPublicSnapshot).mockReset().mockResolvedValue(undefined)
  locale.value = 'keys'
  mocks.useRealRouter = false
  mocks.push.mockReset().mockResolvedValue(undefined)
  route.name = 'author-detail'
  route.params.id = 'author-one'
  route.path = '/author/author-one'
  mocks.author.mockReset().mockResolvedValue({
    id: 'author-one',
    username: 'reader',
    display_name: 'Author',
    bio: 'Current biography',
    post_count: 3,
  })
  mocks.posts.mockReset().mockResolvedValueOnce({
    items: [{ id: 'post-one', title: 'First item' }],
    next_cursor: 'cursor-two',
    has_more: true,
  })
  mocks.fallbackAuthor.mockReset().mockReturnValue(null)
  mocks.fallbackPosts.mockReset().mockReturnValue({ items: [], next_cursor: null, has_more: false })
})

describe('author detail error locale changes', () => {
  it.each(['generic', 'API'] as const)(
    'keeps initial-load %s errors visible without refetching',
    async (kind) => {
      locale.value = 'en'
      const apiMessage = 'Custom author access message'
      mocks.author.mockRejectedValueOnce(
        kind === 'API' ? new ApiError(apiMessage, 400) : new Error('Author lookup failed')
      )
      const wrapper = setup()
      try {
        await flushPromises()
        const indicator = wrapper.get('[role="alert"]')
        expect(indicator.text()).toBe(kind === 'API' ? apiMessage : genericErrorMessages.en)
        expect(mocks.author).toHaveBeenCalledOnce()
        expect(mocks.posts).toHaveBeenCalledOnce()

        locale.value = 'ja'
        await flushPromises()

        const localizedIndicator = wrapper.get('[role="alert"]')
        expect(mocks.author).toHaveBeenCalledOnce()
        expect(mocks.posts).toHaveBeenCalledOnce()
        expect(localizedIndicator.text()).toBe(
          kind === 'API' ? apiMessage : genericErrorMessages.ja
        )
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each(['generic', 'API'] as const)(
    'keeps pagination %s errors visible without refetching',
    async (kind) => {
      locale.value = 'en'
      const apiMessage = 'Custom author posts message'
      mocks.posts.mockRejectedValueOnce(
        kind === 'API' ? new ApiError(apiMessage, 400) : new Error('Author posts lookup failed')
      )
      const wrapper = setup()
      try {
        await flushPromises()
        await wrapper.get('.author-load-more button').trigger('click')
        await flushPromises()
        expect(wrapper.get('[role="alert"]').text()).toBe(
          kind === 'API' ? apiMessage : genericErrorMessages.en
        )
        expect(mocks.author).toHaveBeenCalledOnce()
        expect(mocks.posts).toHaveBeenCalledTimes(2)

        locale.value = 'ja'
        await flushPromises()

        expect(wrapper.get('.author-load-more button').text()).toBe('common.retry')
        expect(mocks.author).toHaveBeenCalledOnce()
        expect(mocks.posts).toHaveBeenCalledTimes(2)
        expect(wrapper.get('[role="alert"]').text()).toBe(
          kind === 'API' ? apiMessage : genericErrorMessages.ja
        )
      } finally {
        wrapper.unmount()
      }
    }
  )
})

it('clears a fallback author when a reused route switches to an unavailable author', async () => {
  const fallbackAuthor = {
    id: 'author-one',
    username: 'cached-reader',
    display_name: 'Cached author',
    bio: 'Offline author details',
    post_count: 1,
  }
  mocks.author.mockRejectedValueOnce(new Error('Service Unavailable'))
  mocks.fallbackAuthor.mockImplementation((id: string) =>
    id === 'author-one' ? fallbackAuthor : null
  )

  const wrapper = setup()

  try {
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Cached author')

    route.params.id = 'author-two'
    route.path = '/author/author-two'
    mocks.author.mockRejectedValueOnce(new Error('Service Unavailable'))
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('nav.authorDetail')
    expect(wrapper.text()).not.toContain('Cached author')
    expect(wrapper.get('.author-header [role="alert"]').text()).toBe('common.error')
  } finally {
    wrapper.unmount()
  }
})

it('shows a new error and allows retry after returning to a fallback author', async () => {
  mocks.author
    .mockRejectedValueOnce(new Error('Service Unavailable'))
    .mockRejectedValueOnce(new Error('Author not found'))
  mocks.fallbackAuthor.mockReturnValue({
    id: 'author-one',
    username: 'offline-reader',
    display_name: 'Offline author',
  })
  mocks.posts.mockReset().mockResolvedValue({
    items: [{ id: 'post-one', title: 'First item' }],
    has_more: false,
  })
  const wrapper = setup()

  try {
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Offline author')

    route.name = 'post-detail'
    await flushPromises()
    route.name = 'author-detail'
    await flushPromises()

    expect(wrapper.get('.author-header [role="alert"]').text()).toBe('common.error')
    expect(wrapper.get('h1').text()).toBe('Offline author')
    await wrapper.get('.author-header button').trigger('click')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Author')
    expect(wrapper.get('.test-post').text()).toBe('First item')
    expect(wrapper.findComponent(StateIndicator).exists()).toBe(false)
    expect(mocks.author).toHaveBeenCalledTimes(3)
  } finally {
    wrapper.unmount()
  }
})

it('continues to show fallback content when the same author remains unavailable', async () => {
  mocks.author
    .mockRejectedValueOnce(new Error('Service Unavailable'))
    .mockRejectedValueOnce(new Error('Service Unavailable'))
  mocks.fallbackAuthor.mockReturnValue({
    id: 'author-one',
    username: 'offline-reader',
    display_name: 'Offline author',
  })
  mocks.fallbackPosts.mockReturnValue({
    items: [{ id: 'offline-post', title: 'Offline post' }],
    has_more: false,
  })
  mocks.posts.mockReset().mockRejectedValue(new Error('Service Unavailable'))
  const wrapper = setup()

  try {
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Offline author')

    route.name = 'post-detail'
    await flushPromises()
    route.name = 'author-detail'
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('Offline author')
    expect(wrapper.get('.test-post').text()).toBe('Offline post')
    expect(wrapper.findComponent(StateIndicator).exists()).toBe(false)
    expect(mocks.fallbackAuthor).toHaveBeenCalledTimes(2)
  } finally {
    wrapper.unmount()
  }
})

it('loads both live resources without waiting for a slow author cache', async () => {
  const read = Promise.withResolvers<CachedAuthor>()
  vi.mocked(authorCache.getAuthor).mockReturnValueOnce(read.promise)
  const wrapper = setup()
  try {
    await flushPromises()
    expect(mocks.author).toHaveBeenCalledOnce()
    expect(mocks.posts).toHaveBeenCalledOnce()
    expect(wrapper.get('h1').text()).toBe('Author')
    expect(wrapper.get('.test-post').text()).toBe('First item')

    read.resolve({ id: 'author-one', cached_at: Date.now(), data: { username: 'Old author' } })
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Author')
    expect(vi.mocked(applyPageMeta).mock.lastCall?.[0]?.title).toBe('Author')
  } finally {
    wrapper.unmount()
  }
})

it('still uses early author metadata while waiting for live posts', async () => {
  const posts = Promise.withResolvers<unknown>()
  const profile = Promise.withResolvers<{ id: string; username: string; display_name: string }>()
  mocks.author.mockReturnValueOnce(profile.promise)
  mocks.posts.mockReset().mockReturnValueOnce(posts.promise)
  vi.mocked(authorCache.getAuthor).mockResolvedValueOnce({
    id: 'author-one',
    cached_at: Date.now(),
    data: { id: 'author-one', username: 'Cached author' },
  })
  const wrapper = setup()
  try {
    await flushPromises()
    expect(vi.mocked(applyPageMeta).mock.lastCall?.[0]?.title).toBe('Cached author')
    profile.resolve({ id: 'author-one', username: 'reader', display_name: 'Author' })
    posts.resolve({ items: [], has_more: false })
    await flushPromises()
    expect(vi.mocked(applyPageMeta).mock.lastCall?.[0]?.title).toBe('Author')
  } finally {
    wrapper.unmount()
  }
})

it.each(['author', 'session'] as const)(
  'ignores a pending cached profile after changing the %s',
  async (change) => {
    const cached = Promise.withResolvers<Awaited<ReturnType<typeof authorCache.getAuthor>>>()
    const earlier = Promise.withResolvers<{ id: string; username: string }>()
    const current = Promise.withResolvers<{ id: string; username: string }>()
    vi.mocked(authorCache.getAuthor).mockReturnValueOnce(cached.promise)
    mocks.author.mockReturnValueOnce(earlier.promise).mockReturnValueOnce(current.promise)
    mocks.posts.mockReset().mockResolvedValue({ items: [], has_more: false })
    const wrapper = setup()
    const id = change === 'author' ? 'author-two' : 'author-one'
    try {
      await flushPromises()
      const signal = mocks.author.mock.lastCall?.[1]?.signal
      if (change === 'author') {
        route.params.id = id
        route.path = '/author/author-two'
      } else transitionAuthSessionScope('another-user')
      await flushPromises()
      expect(signal?.aborted).toBe(true)
      expect(mocks.author).toHaveBeenCalledTimes(2)
      vi.mocked(applyPageMeta).mockClear()

      cached.resolve({
        id: 'author-one',
        data: { id: 'author-one', username: 'Earlier cached author' },
        cached_at: Date.now(),
      })
      await flushPromises()
      expect(applyPageMeta).not.toHaveBeenCalled()
      expect(wrapper.text()).not.toContain('Earlier cached author')

      current.resolve({ id, username: 'Current author' })
      await flushPromises()
      earlier.resolve({ id: 'author-one', username: 'Earlier live author' })
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Current author')
      expect(applyPageMeta).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: 'Current author' })
      )
    } finally {
      cached.resolve(undefined)
      earlier.resolve({ id: 'author-one', username: 'Earlier live author' })
      current.resolve({ id, username: 'Current author' })
      wrapper.unmount()
    }
  }
)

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

it('keeps the settled first page on return while a background author cache write finishes', async () => {
  const firstWrite = Promise.withResolvers<void>()
  vi.mocked(authorCache.setAuthor).mockReturnValueOnce(firstWrite.promise)
  const newPost = { id: 'post-new', title: 'New post' }
  mocks.posts.mockResolvedValueOnce({ items: [newPost], has_more: false })
  const wrapper = setup()
  try {
    await flushPromises()
    expect(authorCache.setAuthor).toHaveBeenCalledOnce()
    route.name = 'post-detail'
    await flushPromises()
    route.name = 'author-detail'
    await flushPromises()
    expect(wrapper.get('.test-post').text()).toBe('First item')

    expect(mocks.posts).toHaveBeenCalledOnce()
    firstWrite.resolve()
    await flushPromises()
    expect(setPublicSnapshot).toHaveBeenCalledExactlyOnceWith(
      'author/detail',
      { id: 'author-one' },
      expect.objectContaining({ posts: firstPage.items })
    )
  } finally {
    firstWrite.resolve()
    wrapper.unmount()
  }
})

it.each(['author', 'posts'])(
  'preserves the independent live request when %s fails and restores its fallback',
  async (failed) => {
    const read = Promise.withResolvers<CachedAuthor>()
    vi.mocked(authorCache.getAuthor).mockReturnValueOnce(read.promise)
    const pending = Promise.withResolvers<unknown>()
    const error = new Error('Service Unavailable')
    if (failed === 'author') {
      mocks.author.mockRejectedValueOnce(error)
      mocks.posts.mockReset().mockReturnValueOnce(pending.promise)
    } else {
      mocks.author.mockReturnValueOnce(pending.promise)
      mocks.posts.mockReset().mockRejectedValueOnce(error)
    }
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce({
      author: { id: 'author-one', username: 'cached', display_name: 'Offline author' },
      posts: [{ id: 'post-cached', title: 'Offline post' }],
    })
    const wrapper = setup()
    try {
      await flushPromises()
      const signal =
        failed === 'author'
          ? mocks.posts.mock.lastCall?.[2]?.signal
          : mocks.author.mock.lastCall?.[1]?.signal
      expect(signal?.aborted).toBe(false)
      expect(wrapper.find('h1').exists()).toBe(failed === 'author')
      expect(wrapper.find('.test-post').exists()).toBe(failed === 'posts')
      expect(wrapper.text()).toContain(failed === 'author' ? 'Offline author' : 'Offline post')
      pending.resolve(
        failed === 'author'
          ? { items: [{ id: 'live-post', title: 'Live post' }], has_more: false }
          : { id: 'author-one', username: 'live', display_name: 'Live author' }
      )
      await flushPromises()
      read.resolve({
        id: 'author-one',
        cached_at: Date.now(),
        data: { id: 'author-one', username: 'Old author' },
      })
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe(failed === 'author' ? 'Offline author' : 'Live author')
      expect(vi.mocked(applyPageMeta).mock.lastCall?.[0]?.title).toBe(
        failed === 'author' ? 'Offline author' : 'Live author'
      )
      expect(wrapper.get('.test-post').text()).toBe(
        failed === 'author' ? 'Live post' : 'Offline post'
      )
      expect(wrapper.find('.author-load-more').exists()).toBe(failed === 'posts')
    } finally {
      pending.resolve(undefined)
      wrapper.unmount()
    }
  }
)

it.each(['cached', 'bundled'] as const)(
  'retries from %s author content without hiding it while the service is unavailable',
  async (source) => {
    const offlineAuthor = { id: 'author-one', username: 'cached', display_name: 'Offline author' }
    const cachedId = '019ab001-0000-7000-8000-000000000001'
    const offlinePosts = [
      { id: cachedId, title: 'Offline post' },
      { id: cachedId.toUpperCase(), title: 'Repeated post' },
    ]
    if (source === 'cached') {
      vi.mocked(getPublicSnapshot).mockResolvedValueOnce({
        author: offlineAuthor,
        posts: offlinePosts,
        next_cursor: 'offline-cursor',
      })
    } else {
      mocks.fallbackAuthor.mockReturnValue(offlineAuthor)
      mocks.fallbackPosts.mockReturnValue({ items: offlinePosts, has_more: false })
    }
    const pending = Promise.withResolvers<typeof offlineAuthor>()
    mocks.author
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockReturnValueOnce(pending.promise)
    mocks.posts
      .mockReset()
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockResolvedValue({
        items: [{ id: 'post-live', title: 'Live post' }],
        next_cursor: 'live-cursor',
        has_more: true,
      })
    const wrapper = setup(AuthorDetailPage, document.body)
    try {
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Offline author')
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['Offline post'])

      const retry = wrapper.get<HTMLButtonElement>('.author-offline-retry button')
      retry.element.focus()
      await retry.trigger('click')
      expect(retry.attributes('aria-disabled')).toBe('true')
      await retry.trigger('click')

      expect(mocks.posts).toHaveBeenCalledTimes(2)
      expect(mocks.author).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.test-post').text()).toBe('Offline post')

      pending.reject(new Error('Service Unavailable'))
      await flushPromises()
      expect(wrapper.get('.test-post').text()).toBe('Offline post')
      expect(retry.attributes('aria-disabled')).toBeUndefined()
      expect(document.activeElement).toBe(retry.element)

      await retry.trigger('click')
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Author')
      expect(wrapper.get('.test-post').text()).toBe('Live post')
      expect(wrapper.find('.author-offline-retry').exists()).toBe(false)
      expect(document.activeElement).toBe(wrapper.get('h1').element)
      await wrapper.get('.author-load-more button').trigger('click')
      expect(mocks.posts.mock.calls.map(([, query]) => query.cursor)).toEqual([
        null,
        null,
        null,
        'live-cursor',
      ])
      await flushPromises()
    } finally {
      pending.resolve(offlineAuthor)
      wrapper.unmount()
    }
  }
)

describe('author detail pagination', () => {
  it('resumes from the saved first page and rejects a repeated snapshot cursor', async () => {
    const first = setup()
    await flushPromises()
    first.unmount()
    const snapshot = vi.mocked(setPublicSnapshot).mock.calls[0]?.[2]
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce(snapshot)
    mocks.posts
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockResolvedValueOnce({
        items: [{ id: 'post-invalid', title: 'Invalid page' }],
        has_more: true,
        next_cursor: 'cursor-two',
      })
      .mockResolvedValueOnce({
        items: [
          { id: 'post-one', title: 'Duplicate' },
          { id: 'post-two', title: 'Second item' },
        ],
        has_more: false,
      })

    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.get('.test-post').text()).toBe('First item')
      const button = wrapper.get('.author-load-more button')
      await button.trigger('click')
      await flushPromises()
      expect(button.text()).toContain('common.retry')
      expect(wrapper.findAll('.test-post')).toHaveLength(1)

      await button.trigger('click')
      await flushPromises()
      expect(mocks.posts.mock.calls.map(([, params]) => params.cursor)).toEqual([
        null,
        null,
        'cursor-two',
        'cursor-two',
      ])
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual([
        'First item',
        'Second item',
      ])
      expect(wrapper.find('.author-load-more').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['  ', 42])(
    'ignores an unusable snapshot cursor %j without losing cached posts',
    async (cursor) => {
      mocks.posts.mockReset().mockRejectedValueOnce(new Error('Service Unavailable'))
      vi.mocked(getPublicSnapshot).mockResolvedValueOnce({
        author: { id: 'author-one', username: 'cached' },
        posts: [{ id: 'post-cached', title: 'Offline post' }],
        next_cursor: cursor,
      })
      const wrapper = setup()
      try {
        await flushPromises()
        expect(wrapper.get('.test-post').text()).toBe('Offline post')
        expect(wrapper.get('.author-load-more button').text()).toBe('common.retry')
        expect(mocks.posts).toHaveBeenCalledOnce()
        expect(mocks.posts.mock.lastCall?.[1]?.cursor).toBeNull()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('offers keyboard pagination without waiting for background cache writes', async () => {
    const cacheWrite = Promise.withResolvers<void>()
    const snapshotWrite = Promise.withResolvers<void>()
    vi.mocked(authorCache.setAuthor).mockReturnValueOnce(cacheWrite.promise)
    vi.mocked(setPublicSnapshot).mockReturnValueOnce(snapshotWrite.promise)
    mocks.posts.mockResolvedValueOnce({
      items: [{ id: 'post-two', title: 'Second item' }],
      has_more: false,
    })
    const wrapper = setup(AuthorDetailPage, document.body)
    try {
      await flushPromises()
      expect(authorCache.setAuthor).toHaveBeenCalledOnce()
      expect(wrapper.find('.test-post').exists()).toBe(true)
      expect(wrapper.find('.author-load-more').exists()).toBe(true)

      cacheWrite.resolve()
      await flushPromises()
      expect(setPublicSnapshot).toHaveBeenCalledOnce()
      expect(wrapper.find('.author-load-more').exists()).toBe(true)

      snapshotWrite.resolve()
      await flushPromises()
      expect(wrapper.get('.test-post').text()).toBe('First item')
      const button = wrapper.get<HTMLButtonElement>('.author-load-more button').element
      button.focus()
      button.click()
      await flushPromises()
      expect(mocks.posts.mock.lastCall?.[1]).toEqual({ cursor: 'cursor-two', limit: 24 })
      expect(document.activeElement).toBe(wrapper.get('[data-post-id="post-two"]').element)
    } finally {
      cacheWrite.resolve()
      snapshotWrite.resolve()
      wrapper.unmount()
    }
  })

  it('retries the first page when the server omits a required cursor', async () => {
    mocks.posts
      .mockReset()
      .mockResolvedValueOnce({
        items: [{ id: 'invalid', title: 'First response' }],
        has_more: true,
      })
      .mockResolvedValueOnce({ items: [{ id: 'one', title: 'First item' }], has_more: false })
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.get('.author-load-more [role="alert"]').text()).toBe('common.error')
      expect(wrapper.get('.test-post').text()).toBe('First response')
      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()
      expect(mocks.posts.mock.calls.map(([, params]) => params.cursor)).toEqual([null, null])
      expect(wrapper.get('.test-post').text()).toBe('First item')
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps only the first occurrence of each post on the initial page', async () => {
    mocks.posts.mockReset().mockResolvedValueOnce({
      items: [
        { id: 'post-one', title: 'First item' },
        { id: 'post-one', title: 'Duplicate' },
      ],
      has_more: false,
      next_cursor: 'unused',
    })
    const wrapper = setup()
    try {
      await flushPromises()
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['First item'])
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

  it('aborts pending pagination when a cached author page loses its route', async () => {
    const pending = Promise.withResolvers<unknown>()
    mocks.posts.mockReturnValueOnce(pending.promise)
    const wrapper = setup()
    try {
      await flushPromises()
      await wrapper.get('.author-load-more button').trigger('click')
      const signal = mocks.posts.mock.lastCall?.[2]?.signal
      expect(signal?.aborted).toBe(false)
      route.name = 'post-detail'
      route.params.id = 'post-one'
      await flushPromises()
      expect(signal?.aborted).toBe(true)
    } finally {
      pending.resolve({ items: [], has_more: false })
      wrapper.unmount()
    }
  })

  it('preserves paginated posts when returning to the same cached author', async () => {
    mocks.posts
      .mockResolvedValueOnce({
        items: [{ id: 'post-two', title: 'Second item' }],
        next_cursor: 'cursor-three',
        has_more: true,
      })
      .mockResolvedValue({
        items: [{ id: 'post-one', title: 'First item' }],
        next_cursor: 'cursor-two',
        has_more: true,
      })
    const postDetail = defineComponent({ render: () => h('div', 'Post detail') })
    const routeView = defineComponent({
      setup: () => () =>
        h(
          KeepAlive,
          { max: 10 },
          {
            default: () =>
              route.name === 'author-detail'
                ? h(AuthorDetailPage, { key: '/author/:id' })
                : h(postDetail, { key: '/post/:id' }),
          }
        ),
    })
    const wrapper = setup(routeView)
    try {
      await flushPromises()
      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()
      const secondPost = wrapper.findAll('.test-post')[1]?.element
      expect(secondPost?.textContent).toBe('Second item')

      route.name = 'post-detail'
      route.params.id = 'post-two'
      route.path = '/post/post-two'
      await flushPromises()
      expect(wrapper.text()).toBe('Post detail')
      vi.mocked(applyPageMeta).mockClear()

      route.name = 'author-detail'
      route.params.id = 'author-one'
      route.path = '/author/author-one'
      await nextTick()
      expect.soft(wrapper.find('skeleton-stub').exists()).toBe(false)
      expect.soft(wrapper.findAll('.test-post')[1]?.element).toBe(secondPost)
      expect(applyPageMeta).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: 'Author', canonicalPath: '/author/author-one' })
      )
      await flushPromises()
      expect.soft(mocks.author).toHaveBeenCalledTimes(1)
      expect.soft(mocks.posts).toHaveBeenCalledTimes(2)
      expect.soft(wrapper.findAll('.test-post')[1]?.element).toBe(secondPost)

      mocks.posts.mockResolvedValueOnce({
        items: [{ id: 'post-three', title: 'Third item' }],
        next_cursor: null,
        has_more: false,
      })
      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()
      expect(mocks.posts).toHaveBeenLastCalledWith(
        'author-one',
        { cursor: 'cursor-three', limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual([
        'First item',
        'Second item',
        'Third item',
      ])
    } finally {
      wrapper.unmount()
    }
  })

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
        mocks.author.mockResolvedValueOnce({ id, username: 'Current author' })
        if (change === 'author') {
          route.params.id = id
          route.path = '/author/author-two'
        } else transitionAuthSessionScope('another-user')
        await flushPromises()
        expect(signal?.aborted).toBe(true)
        expect(wrapper.find('.test-post').exists()).toBe(false)
        expect(wrapper.get('h1').text()).toBe('Current author')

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
        next.resolve({ items: [], has_more: false })
        wrapper.unmount()
      }
    }
  )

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

      route.name = 'post-detail'
      route.params.id = 'post-one'
      route.path = '/post/post-one'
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
      route.name = 'author-detail'
      route.params.id = 'author-one'
      route.path = '/author/author-one'
      await flushPromises()
      expect(mocks.posts).toHaveBeenLastCalledWith(
        'author-one',
        { cursor: null, limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['Current session'])
    } finally {
      pendingPage.resolve(earlierPage)
      wrapper.unmount()
    }
  })

  it('keeps the first spelling of a public post across pages and skips repeats when reading on', async () => {
    const first = { id: '019ab001-0000-7000-8000-000000000001', title: 'A' }
    const second = { id: '019ab001-0000-7000-8000-000000000002', title: 'B' }
    const third = { id: '019ab001-0000-7000-8000-000000000003', title: 'C' }
    mocks.posts
      .mockReset()
      .mockResolvedValueOnce({ items: [first, second], next_cursor: 'more', has_more: true })
      .mockResolvedValueOnce({
        items: [{ id: first.id.toUpperCase(), title: 'Repeated A' }, third],
        has_more: false,
      })
    const wrapper = setup(AuthorDetailPage, document.body)
    try {
      await flushPromises()
      const button = wrapper.get<HTMLButtonElement>('.author-load-more button')
      button.element.focus()
      await button.trigger('click')
      await flushPromises()
      const cards = wrapper.findAll('.test-post')
      expect(cards.map((post) => post.text())).toEqual(['A', 'B', 'C'])
      expect(document.activeElement).toBe(cards[2]!.element)
      await cards[1]!.trigger('click')
      expect(mocks.storeNavigation).toHaveBeenCalledExactlyOnceWith(
        [first, second, third],
        second.id,
        'author'
      )
    } finally {
      wrapper.unmount()
    }
  })

  it('shows backend copy and loads the next cursor without duplicating earlier posts', async () => {
    mocks.posts.mockResolvedValueOnce({
      items: [
        { id: 'post-one', title: 'First item' },
        { id: 'post-two', title: 'Second item' },
        { id: 'post-two', title: 'Duplicate' },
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

  it.each([null, '   ', 'cursor-two', 'cursor-three'])(
    'rejects invalid continuation %j and retries from the last good cursor',
    async (cursor) => {
      mocks.posts
        .mockResolvedValueOnce({
          items: [{ id: 'post-two', title: 'Second item' }],
          next_cursor: 'cursor-three',
          has_more: true,
        })
        .mockResolvedValueOnce({
          items: [{ id: 'invalid', title: 'Discarded' }],
          next_cursor: cursor,
          has_more: true,
        })
        .mockResolvedValueOnce({
          items: [{ id: 'post-three', title: 'Third item' }],
          next_cursor: null,
          has_more: false,
        })
      const wrapper = setup()
      try {
        await flushPromises()
        const button = wrapper.get('.author-load-more button')
        await button.trigger('click')
        await flushPromises()
        await button.trigger('click')
        await flushPromises()
        expect(wrapper.get('[role="alert"]').text()).toBe('common.error')
        expect(button.text()).toBe('common.retry')
        expect(wrapper.text()).not.toContain('Discarded')
        await button.trigger('click')
        await flushPromises()
        expect(mocks.posts.mock.calls.map(([, params]) => params.cursor)).toEqual([
          null,
          'cursor-two',
          'cursor-three',
          'cursor-three',
        ])
        expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual([
          'First item',
          'Second item',
          'Third item',
        ])
        expect(wrapper.find('.author-load-more').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )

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

describe('author detail pagination focus', () => {
  type PostPage = {
    items: { id: string; title: string }[]
    next_cursor: string | null
    has_more: boolean
  }

  it.each([
    { page: 'empty', items: [] },
    { page: 'populated', items: [{ id: 'post-two', title: 'Second item' }] },
  ])('waits for the $page final page before reporting an empty feed', async ({ items }) => {
    mocks.posts
      .mockReset()
      .mockResolvedValueOnce({ items: [], next_cursor: 'cursor-two', has_more: true })
      .mockResolvedValueOnce({ items, next_cursor: null, has_more: false })
    const wrapper = setup(AuthorDetailPage, document.body)
    try {
      await flushPromises()
      expect(wrapper.findComponent(StateIndicator).exists()).toBe(false)
      const button = wrapper.get<HTMLButtonElement>('.author-load-more button').element
      button.focus()
      button.click()
      await flushPromises()

      expect(mocks.posts.mock.lastCall?.[1]).toEqual({ cursor: 'cursor-two', limit: 24 })
      expect(wrapper.find('.author-load-more').exists()).toBe(false)
      const status = wrapper.get('[role="status"]')
      expect(wrapper.findComponent(StateIndicator).exists()).toBe(items.length === 0)
      expect(status.text()).toBe(items.length ? 'common.noMoreItems' : '')
      const target = items.length ? wrapper.get('[data-post-id="post-two"]') : status
      expect(document.activeElement).toBe(target.element)
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    { page: 'intermediate', cursor: 'cursor-three', hasMore: true },
    { page: 'final', cursor: null, hasMore: false },
  ])(
    'focuses the first newly appended post after the $page page loads',
    async ({ cursor, hasMore }) => {
      const pending = Promise.withResolvers<PostPage>()
      mocks.posts.mockReturnValueOnce(pending.promise)
      const wrapper = setup(AuthorDetailPage, document.body)
      try {
        await flushPromises()
        const button = wrapper.get<HTMLButtonElement>('.author-load-more button').element
        button.focus()
        expect(document.activeElement).toBe(button)
        button.click()
        await nextTick()

        pending.resolve({
          items: [
            { id: 'post-one', title: 'Existing item repeated' },
            { id: 'post-two', title: 'Second item' },
            { id: 'post-two', title: 'New item repeated' },
            { id: 'post-three', title: 'Third item' },
          ],
          next_cursor: cursor,
          has_more: hasMore,
        })
        await flushPromises()

        expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual([
          'First item',
          'Second item',
          'Third item',
        ])
        expect(document.activeElement).toBe(wrapper.get('[data-post-id="post-two"]').element)
      } finally {
        pending.resolve({ items: [], next_cursor: null, has_more: false })
        wrapper.unmount()
      }
    }
  )

  it.each([
    { page: 'empty', items: [] },
    { page: 'duplicate-only', items: [{ id: 'post-one', title: 'Existing item repeated' }] },
  ])('focuses the end notice after an $page final page', async ({ items }) => {
    const pending = Promise.withResolvers<PostPage>()
    mocks.posts.mockReturnValueOnce(pending.promise)
    const wrapper = setup(AuthorDetailPage, document.body)
    try {
      await flushPromises()
      const button = wrapper.get<HTMLButtonElement>('.author-load-more button').element
      button.focus()
      expect(document.activeElement).toBe(button)
      button.click()
      await nextTick()

      pending.resolve({ items, next_cursor: null, has_more: false })
      await flushPromises()

      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['First item'])
      expect(wrapper.find('.author-load-more').exists()).toBe(false)
      const notice = wrapper.get('[role="status"]')
      expect(notice.text()).toBe('common.noMoreItems')
      expect(document.activeElement).toBe(notice.element)
    } finally {
      pending.resolve({ items: [], next_cursor: null, has_more: false })
      wrapper.unmount()
    }
  })

  it('keeps the pending button focused, prevents duplicate requests, and preserves retry focus', async () => {
    const pending = Promise.withResolvers<PostPage>()
    const retry = Promise.withResolvers<PostPage>()
    mocks.posts.mockReturnValueOnce(pending.promise).mockReturnValueOnce(retry.promise)
    const wrapper = setup(AuthorDetailPage, document.body)
    try {
      await flushPromises()
      const button = wrapper.get<HTMLButtonElement>('.author-load-more button').element
      button.focus()
      expect(document.activeElement).toBe(button)
      button.click()
      await nextTick()

      expect.soft(document.activeElement).toBe(button)
      expect.soft(button.disabled).toBe(false)
      expect.soft(button.getAttribute('aria-disabled')).toBe('true')
      expect.soft(button.getAttribute('aria-busy')).toBe('true')
      button.click()
      button.click()
      await nextTick()
      expect(mocks.posts).toHaveBeenCalledTimes(2)

      pending.reject(new Error('offline'))
      await flushPromises()
      expect(document.activeElement).toBe(button)
      expect(button.textContent?.trim()).toBe('common.retry')
      expect(button.disabled).toBe(false)
      expect(button.getAttribute('aria-disabled')).not.toBe('true')

      button.click()
      await nextTick()
      expect(mocks.posts).toHaveBeenCalledTimes(3)
      expect(mocks.posts).toHaveBeenLastCalledWith(
        'author-one',
        { cursor: 'cursor-two', limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      retry.resolve({
        items: [{ id: 'post-two', title: 'Second item' }],
        next_cursor: null,
        has_more: false,
      })
      await flushPromises()
      expect(wrapper.findAll('.test-post')).toHaveLength(2)
    } finally {
      pending.resolve({ items: [], next_cursor: null, has_more: false })
      retry.resolve({ items: [], next_cursor: null, has_more: false })
      wrapper.unmount()
    }
  })

  it('keeps user focus outside the page when the pending page finishes', async () => {
    const pending = Promise.withResolvers<PostPage>()
    mocks.posts.mockReturnValueOnce(pending.promise)
    const outside = document.createElement('button')
    outside.textContent = 'Outside'
    document.body.append(outside)
    const wrapper = setup(AuthorDetailPage, document.body)
    try {
      await flushPromises()
      const button = wrapper.get<HTMLButtonElement>('.author-load-more button').element
      button.focus()
      button.click()
      await nextTick()
      outside.focus()
      expect(document.activeElement).toBe(outside)

      pending.resolve({
        items: [{ id: 'post-two', title: 'Second item' }],
        next_cursor: null,
        has_more: false,
      })
      await flushPromises()

      expect(wrapper.findAll('.test-post')).toHaveLength(2)
      expect(document.activeElement).toBe(outside)
    } finally {
      pending.resolve({ items: [], next_cursor: null, has_more: false })
      wrapper.unmount()
      outside.remove()
    }
  })
})

describe('author post navigation', () => {
  it('ignores a late post module failure after the same author query changes', async () => {
    const pendingModule = Promise.withResolvers<Component>()
    const loadPost = vi.fn(() => pendingModule.promise)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/author/:id', name: 'author-detail', component: AuthorDetailPage },
        { path: '/post/:id', name: 'post-detail', component: loadPost },
      ],
    })
    const routeErrors: unknown[] = []
    router.onError((error) => routeErrors.push(error))
    const unhandledRejections: unknown[] = []
    const onUnhandledRejection = (reason: unknown) => unhandledRejections.push(reason)
    await router.push('/author/author-one')
    await router.isReady()
    mocks.useRealRouter = true
    process.on('unhandledRejection', onUnhandledRejection)
    const wrapper = setup(RouterView, undefined, router)
    try {
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Author')
      const sourcePage = wrapper.getComponent(AuthorDetailPage).vm.$
      await wrapper.get('.test-post').trigger('click')
      await flushPromises()
      expect(loadPost).toHaveBeenCalledOnce()

      await router.push('/author/author-one?page=2')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/author/author-one?page=2')
      expect(wrapper.getComponent(AuthorDetailPage).vm.$).toBe(sourcePage)
      expect(mocks.author).toHaveBeenCalledOnce()
      expect(mocks.posts).toHaveBeenCalledOnce()

      const moduleError = new Error('Old post module unavailable')
      pendingModule.reject(moduleError)
      await flushPromises()
      expect(routeErrors).toEqual([moduleError])
      expect(router.currentRoute.value.fullPath).toBe('/author/author-one?page=2')
      expect(wrapper.getComponent(AuthorDetailPage).vm.$).toBe(sourcePage)
      expect(wrapper.get('.test-post').text()).toBe('First item')
      expect(unhandledRejections).toEqual([])
      expect(mocks.toastError).not.toHaveBeenCalled()
    } finally {
      pendingModule.resolve({ render: () => h('h1', 'Post detail') })
      wrapper.unmount()
      process.removeListener('unhandledRejection', onUnhandledRejection)
    }
  })

  it('preserves the post preview and reports a failed navigation', async () => {
    const pending = Promise.withResolvers<void>()
    const state = { postList: 'author-results' }
    mocks.storeNavigation.mockReturnValueOnce(state)
    void pending.promise.catch(() => {})
    mocks.push.mockReturnValueOnce(pending.promise)
    const wrapper = setup()
    try {
      await flushPromises()
      wrapper.getComponent({ name: 'PostCard' }).vm.$emit('click', 'post-one', '/preview.jpg')
      expect(mocks.push).toHaveBeenCalledExactlyOnceWith({ path: '/post/post-one', state })
      expect(mocks.storeNavigation).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ id: 'post-one' })]),
        'post-one',
        'author'
      )
      expect(mocks.cachePreview).toHaveBeenCalledWith('post-one', '/preview.jpg')
      pending.reject(new Error('Route chunk unavailable'))
      await flushPromises()
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('toast.actionFailed', undefined, {
        title: 'author.posts',
      })
      expect(wrapper.get('.test-post').text()).toBe('First item')
    } finally {
      pending.resolve()
      wrapper.unmount()
    }
  })

  it.each(['author', 'route', 'unmount', 'newer navigation'])(
    'ignores old navigation failures after %s changes',
    async (change) => {
      const pending = Promise.withResolvers<void>()
      void pending.promise.catch(() => {})
      mocks.push.mockReturnValueOnce(pending.promise)
      const wrapper = setup()
      try {
        await flushPromises()
        const card = wrapper.getComponent({ name: 'PostCard' })
        card.vm.$emit('click', 'post-one', null)
        if (change === 'author') route.params.id = 'author-two'
        if (change === 'route') route.name = 'post-detail'
        if (change === 'unmount') wrapper.unmount()
        if (change === 'newer navigation') card.vm.$emit('click', 'post-two', null)
        await flushPromises()
        pending.reject(new Error('Old route chunk unavailable'))
        await flushPromises()
        expect(mocks.toastError).not.toHaveBeenCalled()
      } finally {
        pending.resolve()
        if (change !== 'unmount') wrapper.unmount()
      }
    }
  )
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
        {
          author: expect.objectContaining({ id: 'author-one' }),
          posts: firstPage.items,
          next_cursor: firstPage.next_cursor,
        }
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
