import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { ApiError, handleTransportError } from '@/api/client/error-mapping'
import AuthorDetailPage from '@/views/AuthorDetailPage.vue'

const mocks = vi.hoisted(() => ({
  author: vi.fn(),
  posts: vi.fn(),
  snapshot: vi.fn(),
  deleteAuthor: vi.fn(),
  deleteSnapshot: vi.fn(),
  routerPush: vi.fn(),
}))

vi.mock('@/i18n', async () => {
  const { createI18n } = await import('vue-i18n')
  return {
    default: createI18n({
      legacy: false,
      locale: 'ja',
      fallbackLocale: 'en',
      messages: {
        en: (await import('@/i18n/locales/en.json')).default,
        ja: (await import('@/i18n/locales/ja.json')).default,
        'zh-CN': (await import('@/i18n/locales/zh-CN.json')).default,
        'zh-TW': (await import('@/i18n/locales/zh-TW.json')).default,
      },
    }),
  }
})
vi.mock('@/api', async () => {
  const { ApiError } = await import('@/api/client/error-mapping')
  return { authorService: { getAuthor: mocks.author, listAuthorPosts: mocks.posts }, ApiError }
})
vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@/api/client/error-mapping')
  return { ApiError }
})
vi.mock('vue-router', () => ({
  useRoute: () => ({
    name: 'author-detail',
    params: { id: 'author-one' },
    path: '/author/author-one',
  }),
  useRouter: () => ({ push: mocks.routerPush }),
  RouterLink: { template: '<a><slot /></a>' },
}))
vi.mock('@/utils/cache', () => ({
  authorCache: {
    getAuthor: async () => undefined,
    setAuthor: async () => undefined,
    deleteAuthor: mocks.deleteAuthor,
  },
  deletePublicSnapshot: mocks.deleteSnapshot,
  getPublicSnapshot: mocks.snapshot,
  setPublicSnapshot: async () => undefined,
}))
vi.mock('@/utils/pageMeta', () => ({ applyPageMeta: vi.fn() }))
vi.mock('@/components/business/PublicAuthorAvatar.vue', () => ({
  default: { template: '<span />' },
}))
vi.mock('@/components/business/PostCard.vue', () => ({
  default: {
    props: ['post'],
    template: '<button class="test-post" :data-post-id="post.id">{{ post.title }}</button>',
  },
}))
vi.mock('@/components/ui/Skeleton.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({ default: { template: '<span />' } }))

const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
type TestLocale = keyof typeof translations
type Failure = 'transport' | 'generic' | 'custom'
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'en'] as const
const customMessage = 'The requested author content is currently unavailable.'
const firstPage = {
  items: [{ id: 'first-post', title: 'First item' }],
  next_cursor: 'cursor-two',
  has_more: true,
}

enableAutoUnmount(afterEach)
beforeEach(() => {
  i18n.global.locale.value = 'ja'
  mocks.author.mockReset().mockResolvedValue({
    id: 'author-one',
    username: 'reader',
    display_name: 'Current author',
    bio: 'Current biography',
  })
  mocks.posts.mockReset().mockResolvedValue(firstPage)
  mocks.snapshot.mockReset().mockResolvedValue(undefined)
  mocks.deleteAuthor.mockReset().mockResolvedValue(undefined)
  mocks.deleteSnapshot.mockReset().mockResolvedValue(undefined)
  mocks.routerPush.mockReset()
})

async function requestFailure(kind: Failure): Promise<Error> {
  if (kind === 'generic') return new Error('Unexpected response content')
  if (kind === 'custom') return new ApiError(customMessage, 400, 'AUTHOR_UNAVAILABLE')
  const body = new ReadableStream({
    start(controller) {
      controller.error(new Error('Response body interrupted'))
    },
  })
  try {
    await new Response(body).json()
  } catch (readError) {
    try {
      await handleTransportError(readError, true)
    } catch (error) {
      if (error instanceof ApiError) return error
      throw error
    }
  }
  throw new Error('Expected a response-body transport failure')
}

function failureMessage(kind: Failure | 'cursor', locale: TestLocale): string {
  if (kind === 'custom') return customMessage
  return kind === 'transport'
    ? translations[locale].error.networkError
    : translations[locale].common.error
}

const render = () =>
  mount(AuthorDetailPage, { attachTo: document.body, global: { plugins: [createPinia(), i18n] } })

async function switchErrorLanguages(
  wrapper: VueWrapper,
  selector: string,
  retrySelector: string,
  kind: Failure | 'cursor',
  postsRequests: number,
  authorRequests = 1
) {
  const description = wrapper.get(selector)
  const retry = wrapper.get<HTMLButtonElement>(retrySelector)
  expect(description.text()).toBe(failureMessage(kind, 'ja'))
  retry.element.focus()
  for (const locale of languageChanges) {
    i18n.global.locale.value = locale
    await nextTick()
    expect(wrapper.get(selector).element).toBe(description.element)
    expect.soft(description.text()).toBe(failureMessage(kind, locale))
    expect(wrapper.get(retrySelector).element).toBe(retry.element)
    expect(retry.text()).toBe(translations[locale].common.retry)
    expect(document.activeElement).toBe(retry.element)
    expect(mocks.author).toHaveBeenCalledTimes(authorRequests)
    expect(mocks.posts).toHaveBeenCalledTimes(postsRequests)
  }
  return retry
}

describe('AuthorDetailPage pagination focus', () => {
  it.each(['append', 'first-page retry'])(
    'keeps the button focused and blocks repeated requests during %s',
    async (action) => {
      const pending = Promise.withResolvers<{ items: never[]; has_more: boolean }>()
      mocks.posts
        .mockResolvedValueOnce({
          items: [],
          has_more: true,
          next_cursor: action === 'append' ? 'cursor-two' : null,
        })
        .mockReturnValueOnce(pending.promise)
      const wrapper = render()
      await flushPromises()
      const button = wrapper.get<HTMLButtonElement>('.author-load-more button')
      button.element.focus()
      await button.trigger('click')
      expect(button.element.disabled).toBe(false)
      expect(document.activeElement).toBe(button.element)
      expect(button.attributes('aria-busy')).toBe('true')
      expect(button.attributes('aria-disabled')).toBe('true')
      expect(button.text()).toBe(ja.common.loadingMore)
      await button.trigger('click')
      expect(mocks.posts).toHaveBeenCalledTimes(2)
      pending.resolve({ items: [], has_more: false })
      await flushPromises()
      expect(document.activeElement).toBe(wrapper.get('.state-indicator--empty').element)
    }
  )

  it.each(['transport', 'generic', 'custom'] as const)(
    'keeps the current page and retry focus after a %s refresh failure',
    async (kind) => {
      const pending = Promise.withResolvers<typeof firstPage>()
      mocks.posts
        .mockResolvedValueOnce({ ...firstPage, next_cursor: null })
        .mockReturnValueOnce(pending.promise)
      const wrapper = render()
      await flushPromises()
      const author = wrapper.get('h1')
      const post = wrapper.get('.test-post')
      const button = wrapper.get<HTMLButtonElement>('.author-load-more button')
      button.element.focus()
      await button.trigger('click')
      expect(wrapper.get('h1').element).toBe(author.element)
      expect(wrapper.get('.test-post').element).toBe(post.element)
      expect(button.attributes('aria-busy')).toBe('true')
      pending.reject(await requestFailure(kind))
      await flushPromises()
      expect(document.activeElement).toBe(button.element)
      expect(button.attributes('aria-busy')).toBeUndefined()
      expect(button.attributes('aria-disabled')).toBeUndefined()
      const retry = await switchErrorLanguages(
        wrapper,
        '.author-load-more [role="alert"]',
        '.author-load-more button',
        kind,
        2,
        2
      )
      expect(wrapper.get('h1').element).toBe(author.element)
      expect(wrapper.get('.test-post').element).toBe(post.element)
      expect(mocks.snapshot).toHaveBeenCalledTimes(kind === 'transport' ? 1 : 0)
      mocks.posts.mockResolvedValueOnce({
        items: [{ id: 'recovered', title: 'Recovered' }],
        has_more: false,
      })
      await retry.trigger('click')
      await flushPromises()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(wrapper.findAll('.test-post').map((item) => item.text())).toEqual(['Recovered'])
      expect(document.activeElement).toBe(wrapper.get('.test-post').element)
    }
  )

  it.each([401, 403, 404, 410])(
    'focuses the page retry action when access is lost (%i)',
    async (status) => {
      mocks.posts.mockResolvedValueOnce({ ...firstPage, next_cursor: null })
      const wrapper = render()
      await flushPromises()
      mocks.snapshot.mockClear()
      mocks.author.mockRejectedValueOnce(new ApiError(customMessage, status))
      const button = wrapper.get<HTMLButtonElement>('.author-load-more button')
      button.element.focus()
      await button.trigger('click')
      await flushPromises()
      expect(mocks.snapshot).not.toHaveBeenCalled()
      expect(wrapper.find('h1').exists()).toBe(false)
      expect(wrapper.find('.test-post').exists()).toBe(false)
      expect(document.activeElement).toBe(wrapper.get('.state-indicator--error button').element)
      expect(mocks.deleteAuthor).toHaveBeenCalledExactlyOnceWith('author-one')
      expect(mocks.deleteSnapshot).toHaveBeenCalledExactlyOnceWith('author/detail', {
        id: 'author-one',
      })
    }
  )

  it.each([401, 403, 404, 410])(
    'clears the timeline after a continuation loses access (%i) and retries from the first page',
    async (status) => {
      const wrapper = render()
      await flushPromises()
      mocks.posts.mockRejectedValueOnce(new ApiError(customMessage, status))
      const more = wrapper.get<HTMLButtonElement>('.author-load-more button')
      more.element.focus()
      await more.trigger('click')
      await flushPromises()

      expect(wrapper.find('h1').exists()).toBe(false)
      expect(wrapper.find('.test-post').exists()).toBe(false)
      expect(mocks.deleteAuthor).toHaveBeenCalledExactlyOnceWith('author-one')
      expect(mocks.deleteSnapshot).toHaveBeenCalledExactlyOnceWith('author/detail', {
        id: 'author-one',
      })
      const retry = wrapper.get('.state-indicator--error button')
      expect(document.activeElement).toBe(retry.element)
      await retry.trigger('click')
      await flushPromises()
      expect(mocks.author).toHaveBeenCalledTimes(2)
      expect(mocks.posts).toHaveBeenLastCalledWith(
        'author-one',
        { cursor: null, limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(wrapper.get('.test-post').text()).toBe('First item')
    }
  )

  it.each(['author', 'posts'] as const)(
    'does not restore an author after a 403 from %s followed by an offline retry',
    async (request) => {
      mocks.snapshot.mockResolvedValue({
        author: { id: 'author-one', display_name: 'Old author' },
        posts: [{ id: 'old', title: 'Old post' }],
        has_more: false,
      })
      mocks.deleteSnapshot.mockImplementationOnce(async () => {
        mocks.snapshot.mockResolvedValue(undefined)
      })
      mocks[request].mockRejectedValueOnce(new ApiError(customMessage, 403))
      const wrapper = render()
      await flushPromises()
      mocks.author.mockRejectedValueOnce(await requestFailure('transport'))
      await wrapper.get('.state-indicator--error button').trigger('click')
      await flushPromises()

      expect(mocks.snapshot).not.toHaveBeenCalled()
      expect(wrapper.find('h1').exists()).toBe(false)
      expect(wrapper.find('.test-post').exists()).toBe(false)
      expect(wrapper.find('.state-indicator--error').exists()).toBe(true)
    }
  )

  it('leaves focus on the previous post if the reader moves during a request', async () => {
    const pending = Promise.withResolvers<typeof firstPage>()
    mocks.posts.mockResolvedValueOnce(firstPage).mockReturnValueOnce(pending.promise)
    const wrapper = render()
    await flushPromises()
    const button = wrapper.get<HTMLButtonElement>('.author-load-more button')
    button.element.focus()
    await button.trigger('click')
    const first = wrapper.get<HTMLButtonElement>('.test-post')
    first.element.focus()
    pending.resolve({ ...firstPage, items: [{ id: 'second', title: 'Next' }], has_more: false })
    await flushPromises()
    expect(wrapper.find('.author-load-more').exists()).toBe(false)
    expect(document.activeElement).toBe(first.element)
  })
})

describe('AuthorDetailPage error language', () => {
  it.each([
    null,
    { display_name: 42 },
    { name: {} },
    { username: false },
    { avatar_url: [] },
    { description: 42 },
    { username: '  ' },
  ])('keeps the network error and retry for unreadable author metadata: %j', async (broken) => {
    mocks.author.mockRejectedValueOnce(await requestFailure('transport'))
    if (broken) {
      mocks.snapshot.mockResolvedValueOnce({
        author: { id: 'author-one', username: 'reader', ...broken },
        posts: [],
        has_more: false,
      })
    } else {
      mocks.snapshot.mockRejectedValueOnce(new Error('Snapshot unavailable'))
    }
    const wrapper = render()
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe(ja.nav.authorDetail)
    expect(wrapper.get('.author-header [role="alert"]').text()).toBe(ja.error.networkError)
    expect(wrapper.get('.test-post').text()).toBe('First item')
    await wrapper.get('.author-header button').trigger('click')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Current author')
    expect(wrapper.get('.test-post').text()).toBe('First item')
  })

  it.each(['author', 'posts'] as const)(
    'restores only the failed %s section when its response stream breaks',
    async (request) => {
      mocks[request].mockRejectedValueOnce(await requestFailure('transport'))
      mocks.snapshot.mockResolvedValueOnce({
        author: { id: 'author-one', username: 'reader', display_name: 'Saved author' },
        posts: [{ id: 'saved', title: 'Saved post' }],
        next_cursor: 'saved-cursor',
        has_more: true,
      })
      const wrapper = render()
      await flushPromises()
      expect(mocks.snapshot).toHaveBeenCalledExactlyOnceWith('author/detail', { id: 'author-one' })
      expect(wrapper.get('h1').text()).toBe(
        request === 'author' ? 'Saved author' : 'Current author'
      )
      expect(wrapper.get('.test-post').text()).toBe(
        request === 'posts' ? 'Saved post' : 'First item'
      )

      await wrapper.get('.author-load-more button').trigger('click')
      await flushPromises()
      expect(mocks.posts).toHaveBeenLastCalledWith(
        'author-one',
        { cursor: request === 'posts' ? 'saved-cursor' : 'cursor-two', limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(
        request === 'posts' ? ['Saved post', 'First item'] : ['First item']
      )
    }
  )

  it('does not replace an unmarked status-zero error with a snapshot', async () => {
    mocks.author.mockRejectedValueOnce(new ApiError(customMessage, 0))
    const wrapper = render()
    await flushPromises()
    expect(mocks.snapshot).not.toHaveBeenCalled()
    expect(wrapper.get('.author-header [role="alert"]').text()).toBe(customMessage)
  })

  it.each([
    ['transport', { status: 0, messageKey: 'error.networkError' }],
    ['generic', { message: 'Unexpected response content' }],
    ['custom', { message: customMessage, status: 400 }],
  ] as const)(
    'keeps first-page %s failure current without refetching or replacing retry focus',
    async (kind, expectedError) => {
      const failure = await requestFailure(kind)
      expect(failure).toMatchObject(expectedError)
      mocks.author.mockRejectedValueOnce(failure)
      const wrapper = render()
      await flushPromises()
      const retry = await switchErrorLanguages(
        wrapper,
        '.author-header [role="alert"]',
        '.author-header button',
        kind,
        1
      )
      await retry.trigger('click')
      await flushPromises()
      expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
      expect(wrapper.get('h1').text()).toBe('Current author')
      expect(wrapper.get('.test-post').text()).toBe('First item')
      expect(mocks.author).toHaveBeenCalledTimes(2)
      expect(mocks.posts).toHaveBeenCalledTimes(1)
    }
  )

  it.each(['transport', 'generic', 'custom', 'cursor'] as const)(
    'keeps continuation %s failure current and retries the original cursor',
    async (kind) => {
      if (kind === 'cursor') {
        mocks.posts.mockResolvedValueOnce(firstPage).mockResolvedValueOnce({
          items: [{ id: 'ignored-post', title: 'Ignored item' }],
          next_cursor: 'cursor-two',
          has_more: true,
        })
      } else {
        mocks.posts
          .mockResolvedValueOnce(firstPage)
          .mockRejectedValueOnce(await requestFailure(kind))
      }
      const wrapper = render()
      await flushPromises()
      const firstPost = wrapper.get('.test-post')
      const author = wrapper.get('h1')
      const more = wrapper.get<HTMLButtonElement>('.author-load-more button')
      more.element.focus()
      await more.trigger('click')
      await flushPromises()
      expect(document.activeElement).toBe(more.element)
      const retry = await switchErrorLanguages(
        wrapper,
        '.author-load-more [role="alert"]',
        '.author-load-more button',
        kind,
        2
      )
      expect(wrapper.get('h1').element).toBe(author.element)
      expect(wrapper.get('.test-post').element).toBe(firstPost.element)
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual(['First item'])
      mocks.posts.mockResolvedValueOnce({
        items: [{ id: 'second-post', title: 'Second item' }],
        next_cursor: null,
        has_more: false,
      })
      await retry.trigger('click')
      await flushPromises()
      expect(mocks.author).toHaveBeenCalledOnce()
      expect(mocks.posts).toHaveBeenCalledTimes(3)
      expect(mocks.posts).toHaveBeenLastCalledWith(
        'author-one',
        { cursor: 'cursor-two', limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal), skipErrorToast: true })
      )
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(wrapper.find('.author-load-more').exists()).toBe(false)
      expect(document.activeElement).toBe(wrapper.findAll('.test-post')[1]?.element)
      expect(wrapper.findAll('.test-post').map((post) => post.text())).toEqual([
        'First item',
        'Second item',
      ])
    }
  )
})
