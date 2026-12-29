import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthorListItem, CursorCollectionResponse } from '@/api'
import type { CachedAuthorList } from '@/utils/cache'
import type { PublicPageDataSource } from '@/fallbacks/publicPageFallback'
import AuthorsPage from '@/views/AuthorsPage.vue'

type Page = CursorCollectionResponse<AuthorListItem>

const mocks = vi.hoisted(() => ({
  listAuthors: vi.fn<() => Promise<Page>>(),
  getList: vi.fn<() => Promise<CachedAuthorList | undefined>>(),
  setList: vi.fn<() => Promise<void>>(),
  getPublicSnapshot: vi.fn<() => Promise<Page | undefined>>(),
  setPublicSnapshot: vi.fn<() => Promise<void>>(),
  getFallbackAuthors: vi.fn<() => Page>(),
}))
vi.mock('@/api', () => ({ authorService: { listAuthors: mocks.listAuthors }, ApiError: Error }))
vi.mock('@/utils/cache', () => ({
  authorCache: { getList: mocks.getList, setList: mocks.setList },
  getPublicSnapshot: mocks.getPublicSnapshot,
  setPublicSnapshot: mocks.setPublicSnapshot,
}))
vi.mock('@/fallbacks/authorsFallback', () => ({ getFallbackAuthors: mocks.getFallbackAuthors }))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/components/appearance', () => ({
  PageHeroShell: { template: '<header><slot name="heading" /><slot name="actions" /></header>' },
  ControlButton: { template: '<button><slot /></button>' },
}))
vi.mock('@/components/business/AuthorCard.vue', () => ({
  default: { props: ['author'], template: '<article>{{ author.username }}</article>' },
}))

const author = (id: string): AuthorListItem => ({
  id,
  platform: 'youtube',
  username: id,
  is_verified: false,
})
const page = (items: AuthorListItem[], cursor?: string): Page => ({
  items,
  next_cursor: cursor ?? null,
  has_more: cursor !== undefined,
})
const cachedPage = (items: AuthorListItem[], cursor: string): CachedAuthorList => ({
  cache_key: 'authors',
  data: items,
  total: items.length,
  cached_at: Date.now(),
  meta: { next_cursor: cursor, has_more: true },
})

enableAutoUnmount(afterEach)
beforeEach(() => {
  mocks.listAuthors.mockReset().mockRejectedValue(new Error('Unexpected author page request'))
  mocks.getList.mockReset().mockResolvedValue(undefined)
  mocks.setList.mockReset().mockResolvedValue(undefined)
  mocks.getPublicSnapshot.mockReset().mockResolvedValue(undefined)
  mocks.setPublicSnapshot.mockReset().mockResolvedValue(undefined)
  mocks.getFallbackAuthors.mockReset().mockReturnValue(page([author('bundled')]))
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
})
afterEach(() => vi.unstubAllGlobals())

function render() {
  const visible = ref(true)
  const wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(KeepAlive, null, { default: () => (visible.value ? h(AuthorsPage) : null) }),
    }),
    { global: { mocks: { $t: (key: string) => key } } }
  )
  const readSource = () =>
    (wrapper.getComponent(AuthorsPage).vm as unknown as { dataSource: PublicPageDataSource })
      .dataSource
  return {
    wrapper,
    readSource,
    async leave() {
      visible.value = false
      await flushPromises()
    },
    async reopen() {
      visible.value = true
      await flushPromises()
    },
  }
}

const visibleAuthors = (wrapper: ReturnType<typeof render>['wrapper']) =>
  wrapper.findAll('.authors-grid article').map((card) => card.text())

describe('Author directory request lifecycle', () => {
  it.each(['preview', 'snapshot', 'bundled'] as const)(
    'offers a first-page retry without discarding the %s directory on another failure',
    async (source) => {
      const retry = Promise.withResolvers<Page>()
      const cards = [author(source)]
      if (source === 'preview') mocks.getList.mockResolvedValueOnce(cachedPage(cards, 'older'))
      if (source === 'snapshot') mocks.getPublicSnapshot.mockResolvedValueOnce(page(cards))
      mocks.listAuthors
        .mockRejectedValueOnce(new Error('Service Unavailable'))
        .mockReturnValueOnce(retry.promise)
        .mockResolvedValueOnce(page([author('fresh')], 'new'))
        .mockResolvedValueOnce(page([author('last')]))
      const { wrapper, readSource } = render()
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual([source])
      const button = wrapper.get('.authors-retry')
      expect(button.text()).toBe('journal.states.retryNamed')
      expect(wrapper.get('[aria-live="polite"]').text()).toBe('journal.browse.errorKicker')
      await button.trigger('click')
      await button.trigger('click')
      expect(mocks.listAuthors).toHaveBeenCalledTimes(2)
      expect(button.attributes('disabled')).toBeDefined()
      expect(wrapper.get('[aria-live="polite"]').text()).toBe('journal.browse.retrying')
      expect(visibleAuthors(wrapper)).toEqual([source])
      retry.reject(new Error('Still offline'))
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual([source])
      expect(button.attributes('disabled')).toBeUndefined()
      expect(mocks.setPublicSnapshot).not.toHaveBeenCalled()
      expect(mocks.getList).toHaveBeenCalledOnce()
      await button.trigger('click')
      await flushPromises()
      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: null, limit: 24 },
        expect.any(Object)
      )
      expect(visibleAuthors(wrapper)).toEqual(['fresh'])
      expect(wrapper.find('.authors-retry').exists()).toBe(false)
      expect(readSource()).toBe('live')
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: 'new', limit: 24 },
        expect.any(Object)
      )
      expect(visibleAuthors(wrapper)).toEqual(['fresh', 'last'])
    }
  )

  it('refreshes a terminal offline directory on return without clearing its cards or accepting stale requests', async () => {
    const abandoned = Promise.withResolvers<Page>()
    const resumed = Promise.withResolvers<Page>()
    mocks.listAuthors
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockReturnValueOnce(abandoned.promise)
      .mockReturnValueOnce(resumed.promise)
    const { wrapper, leave, reopen } = render()
    await flushPromises()
    await leave()
    await reopen()
    expect(mocks.listAuthors).toHaveBeenCalledTimes(2)
    expect(visibleAuthors(wrapper)).toEqual(['bundled'])
    await leave()
    await reopen()
    expect(mocks.listAuthors).toHaveBeenCalledTimes(3)
    abandoned.resolve(page([author('abandoned')]))
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['bundled'])
    expect(mocks.setList).not.toHaveBeenCalled()
    resumed.resolve(page([author('latest')]))
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['latest'])
    expect(wrapper.find('.authors-retry').exists()).toBe(false)
  })

  it.each([null, '   '])(
    'keeps readable cards without persisting or following a bad first cursor %j',
    async (cursor) => {
      mocks.listAuthors
        .mockResolvedValueOnce({
          items: [author('first'), author('first')],
          has_more: true,
          next_cursor: cursor,
        })
        .mockResolvedValueOnce(page([author('updated')]))
      const { wrapper } = render()
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['first'])
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
      expect(mocks.setList).not.toHaveBeenCalled()
      expect(mocks.setPublicSnapshot).not.toHaveBeenCalled()
      await wrapper.get('.authors-retry').trigger('click')
      await flushPromises()
      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: null, limit: 24 },
        expect.any(Object)
      )
      expect(visibleAuthors(wrapper)).toEqual(['updated'])
      expect(mocks.setList).toHaveBeenCalledOnce()
      expect(wrapper.find('.authors-retry').exists()).toBe(false)
    }
  )

  it('never replaces a usable preview or its continuation with an empty incomplete first page', async () => {
    const incoming = Promise.withResolvers<Page>()
    mocks.getList.mockResolvedValueOnce(cachedPage([author('preview')], 'resume'))
    mocks.listAuthors
      .mockReturnValueOnce(incoming.promise)
      .mockResolvedValueOnce(page([author('next')]))
    const { wrapper } = render()
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['preview'])
    expect(wrapper.find('.authors-retry').exists()).toBe(false)
    incoming.resolve({ items: [], has_more: true, next_cursor: null })
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['preview'])
    expect(wrapper.find('.authors-retry').exists()).toBe(true)
    expect(mocks.setList).not.toHaveBeenCalled()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(mocks.listAuthors).toHaveBeenLastCalledWith(
      { cursor: 'resume', limit: 24 },
      expect.any(Object)
    )
    expect(visibleAuthors(wrapper)).toEqual(['preview', 'next'])
  })

  it.each([{ items: [] }, { items: [author('incomplete')] }])(
    'keeps a late usable preview when an incomplete first page arrives before storage',
    async ({ items }) => {
      const preview = Promise.withResolvers<CachedAuthorList>()
      mocks.getList.mockReturnValueOnce(preview.promise)
      mocks.listAuthors
        .mockResolvedValueOnce({ items, has_more: true, next_cursor: null })
        .mockResolvedValueOnce(page([author('next')]))
      const { wrapper, readSource } = render()
      await flushPromises()
      preview.resolve(cachedPage([author('preview')], 'resume'))
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['preview'])
      expect(readSource()).toBe('cached')
      expect(wrapper.find('.authors-retry').exists()).toBe(true)
      expect(mocks.setList).not.toHaveBeenCalled()
      expect(mocks.setPublicSnapshot).not.toHaveBeenCalled()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: 'resume', limit: 24 },
        expect.any(Object)
      )
      expect(visibleAuthors(wrapper)).toEqual(['preview', 'next'])
    }
  )

  it('shows an error rather than an empty directory when no first page can be read', async () => {
    mocks.listAuthors
      .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: null })
      .mockResolvedValueOnce(page([]))
    const { wrapper } = render()
    await flushPromises()
    expect(wrapper.find('.state-indicator--empty').exists()).toBe(false)
    await wrapper.get('.state-indicator--error button').trigger('click')
    await flushPromises()
    expect(mocks.listAuthors).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.state-indicator--empty').exists()).toBe(true)
    expect(wrapper.find('.authors-retry').exists()).toBe(false)
  })

  it('opens and paginates online without waiting for a blocked cache read or write', async () => {
    const preview = Promise.withResolvers<CachedAuthorList>()
    const write = Promise.withResolvers<void>()
    const snapshot = Promise.withResolvers<void>()
    mocks.getList.mockReturnValueOnce(preview.promise)
    mocks.setList.mockReturnValueOnce(write.promise)
    mocks.setPublicSnapshot.mockReturnValueOnce(snapshot.promise)
    mocks.listAuthors
      .mockResolvedValueOnce(page([author('live')], 'second'))
      .mockResolvedValueOnce(page([author('two')], 'third'))
      .mockResolvedValueOnce(page([author('three')]))
    const { wrapper, readSource } = render()
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['live'])
    expect(mocks.setList).toHaveBeenCalledOnce()

    preview.resolve(cachedPage([author('old')], 'old-cursor'))
    await flushPromises()
    expect(readSource()).toBe('live')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['live', 'two'])
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['live', 'two', 'three'])

    write.resolve()
    snapshot.resolve()
    await flushPromises()
    expect(mocks.setPublicSnapshot).toHaveBeenCalledWith(
      'authors/list',
      { cursor: null, limit: 24 },
      page([author('live')], 'second')
    )
  })

  it('does not turn a successful page into an append failure when its snapshot fails', async () => {
    mocks.setPublicSnapshot
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('quota'))
    mocks.listAuthors
      .mockResolvedValueOnce(page([author('first')], 'second'))
      .mockResolvedValueOnce(page([author('two')], 'third'))
    const { wrapper } = render()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['first', 'two'])
    expect(wrapper.text()).not.toContain('journal.browse.moreRetryHint')
    expect(wrapper.get('.load-more-btn').text()).not.toBe('common.retry')
  })

  it('keeps the cached preview while resuming an interrupted first-page refresh on return', async () => {
    const abandoned = Promise.withResolvers<Page>()
    const resumed = Promise.withResolvers<Page>()
    mocks.getList.mockResolvedValueOnce(cachedPage([author('preview')], 'old-cursor'))
    mocks.listAuthors.mockReturnValueOnce(abandoned.promise).mockReturnValueOnce(resumed.promise)
    const { wrapper, leave, reopen } = render()
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['preview'])
    await leave()
    await reopen()
    expect(visibleAuthors(wrapper)).toEqual(['preview'])
    expect(mocks.listAuthors).toHaveBeenCalledTimes(2)
    abandoned.resolve(page([author('late')]))
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['preview'])
    resumed.resolve(page([author('fresh')]))
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['fresh'])
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
  })

  it('falls back when the service is unavailable and the browser cannot finish opening storage', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const preview = Promise.withResolvers<CachedAuthorList>()
    const snapshot = Promise.withResolvers<Page>()
    mocks.getList.mockReturnValueOnce(preview.promise)
    mocks.getPublicSnapshot.mockReturnValueOnce(snapshot.promise)
    mocks.listAuthors.mockRejectedValueOnce(new Error('Service Unavailable'))
    try {
      const { wrapper } = render()
      await vi.advanceTimersByTimeAsync(1000)
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['bundled'])
      preview.resolve(cachedPage([author('old')], 'old-cursor'))
      snapshot.resolve(page([author('outdated')]))
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['bundled'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a late preview and its cursor when the live refresh fails first', async () => {
    const preview = Promise.withResolvers<CachedAuthorList>()
    mocks.getList.mockReturnValueOnce(preview.promise)
    mocks.listAuthors
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockResolvedValueOnce(page([author('next')]))
    mocks.getPublicSnapshot.mockResolvedValueOnce(page([author('older')]))
    const { wrapper, readSource } = render()
    await flushPromises()
    preview.resolve(cachedPage([author('preview')], 'resume'))
    await flushPromises()
    expect(readSource()).toBe('cached')
    expect(visibleAuthors(wrapper)).toEqual(['preview'])
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(mocks.listAuthors).toHaveBeenLastCalledWith(
      { cursor: 'resume', limit: 24 },
      expect.any(Object)
    )
    expect(visibleAuthors(wrapper)).toEqual(['preview', 'next'])
  })

  it('only reads the directory cache once on first activation', async () => {
    mocks.listAuthors.mockResolvedValueOnce(page([author('current')]))
    const { wrapper } = render()
    await flushPromises()

    expect(mocks.getList).toHaveBeenCalledTimes(1)
    expect(mocks.listAuthors).toHaveBeenCalledTimes(1)
    expect(visibleAuthors(wrapper)).toEqual(['current'])
  })

  it('resumes the same page immediately on return, even if the first append ignores cancellation', async () => {
    const abandoned = Promise.withResolvers<Page>()
    const retry = Promise.withResolvers<Page>()
    mocks.listAuthors
      .mockResolvedValueOnce(page([author('first')], 'cursor'))
      .mockReturnValueOnce(abandoned.promise)
      .mockReturnValueOnce(retry.promise)
    const { wrapper, leave, reopen } = render()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await leave()
    await reopen()
    await wrapper.get('.load-more-btn').trigger('click')
    expect(mocks.listAuthors).toHaveBeenCalledTimes(3)
    expect(mocks.listAuthors).toHaveBeenLastCalledWith(
      { cursor: 'cursor', limit: 24 },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )

    abandoned.resolve(page([author('stale')], 'unrelated'))
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['first'])
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeDefined()
    retry.resolve(page([author('second')]))
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['first', 'second'])
  })

  it('accepts a real continuation seen only in the earlier cache preview', async () => {
    mocks.getList.mockResolvedValue(cachedPage([author('old')], 'preview'))
    mocks.listAuthors
      .mockResolvedValueOnce(page([author('first')], 'live'))
      .mockResolvedValueOnce(page([author('second')], 'preview'))
      .mockResolvedValueOnce(page([author('third')]))
    const { wrapper } = render()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['first', 'second'])
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(mocks.listAuthors).toHaveBeenLastCalledWith(
      { cursor: 'preview', limit: 24 },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(visibleAuthors(wrapper)).toEqual(['first', 'second', 'third'])
  })

  it.each(['live', 'cached'] as const)(
    'keeps the %s continuation through a service interruption with no visible cards',
    async (source) => {
      if (source === 'cached') {
        mocks.getList.mockResolvedValue(cachedPage([], 'resume'))
        mocks.listAuthors.mockRejectedValueOnce(new Error('Service Unavailable'))
      } else {
        mocks.listAuthors.mockResolvedValueOnce(page([], 'resume'))
      }
      mocks.listAuthors
        .mockRejectedValueOnce(new Error('Service Unavailable'))
        .mockResolvedValueOnce(page([author('recovered')]))
      const { wrapper, leave, reopen } = render()
      await flushPromises()

      expect(mocks.getFallbackAuthors).not.toHaveBeenCalled()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(wrapper.get('.load-more-btn').text()).toBe('common.retry')
      expect(wrapper.text()).not.toContain('common.noResults')
      await leave()
      await reopen()
      expect(mocks.listAuthors).toHaveBeenCalledTimes(2)
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: 'resume', limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(visibleAuthors(wrapper)).toEqual(['recovered'])
    }
  )

  it.each(['cached', 'fallback'] as const)(
    'still loads and paginates a current %s response',
    async (source) => {
      const current = page([author('current')], 'current-cursor')
      mocks.listAuthors
        .mockRejectedValueOnce(new Error('Service Unavailable'))
        .mockResolvedValueOnce(page([author('next')]))
      if (source === 'cached') mocks.getPublicSnapshot.mockResolvedValueOnce(current)
      else mocks.getFallbackAuthors.mockReturnValueOnce(current)
      const { wrapper, readSource } = render()
      await flushPromises()

      expect(visibleAuthors(wrapper)).toEqual(['current'])
      expect(readSource()).toBe(source)
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()

      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: 'current-cursor', limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(visibleAuthors(wrapper)).toEqual(['current', 'next'])
      expect(readSource()).toBe('live')
    }
  )

  it.each(['cached', 'fallback'] as const)(
    'keeps the reopened live cards and cursor when an older %s lookup settles',
    async (source) => {
      const pendingSnapshot = Promise.withResolvers<Page | undefined>()
      const older = page([author('older')], 'older-cursor')
      mocks.getPublicSnapshot.mockReturnValueOnce(pendingSnapshot.promise)
      mocks.getFallbackAuthors.mockReturnValueOnce(older)
      mocks.listAuthors
        .mockRejectedValueOnce(new Error('Service Unavailable'))
        .mockResolvedValueOnce(page([author('current')], 'current-cursor'))
        .mockResolvedValueOnce(page([author('next')]))
      const { wrapper, readSource, leave, reopen } = render()
      await flushPromises()
      expect(mocks.getPublicSnapshot).toHaveBeenCalledWith('authors/list', {
        cursor: null,
        limit: 24,
      })

      await leave()
      await reopen()
      expect(visibleAuthors(wrapper)).toEqual(['current'])
      pendingSnapshot.resolve(source === 'cached' ? older : undefined)
      await flushPromises()

      expect(visibleAuthors(wrapper)).toEqual(['current'])
      expect(readSource()).toBe('live')
      expect(mocks.getFallbackAuthors).not.toHaveBeenCalled()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: 'current-cursor', limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(visibleAuthors(wrapper)).toEqual(['current', 'next'])
    }
  )

  it('retries on return after the abandoned snapshot completed while the page was inactive', async () => {
    const pendingSnapshot = Promise.withResolvers<Page | undefined>()
    mocks.getPublicSnapshot.mockReturnValueOnce(pendingSnapshot.promise)
    mocks.listAuthors
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockResolvedValueOnce(page([author('current')]))
    const { wrapper, leave, reopen } = render()
    await flushPromises()

    await leave()
    pendingSnapshot.resolve(page([author('older')], 'older-cursor'))
    await flushPromises()
    await reopen()

    expect(mocks.listAuthors).toHaveBeenCalledTimes(2)
    expect(visibleAuthors(wrapper)).toEqual(['current'])
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
  })

  it('keeps the new request loading when an abandoned snapshot arrives first', async () => {
    const pendingSnapshot = Promise.withResolvers<Page | undefined>()
    const currentRequest = Promise.withResolvers<Page>()
    mocks.getPublicSnapshot.mockReturnValueOnce(pendingSnapshot.promise)
    mocks.listAuthors
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockReturnValueOnce(currentRequest.promise)
    const { wrapper, leave, reopen } = render()
    await flushPromises()

    await leave()
    await reopen()
    pendingSnapshot.resolve(page([author('older')], 'older-cursor'))
    await flushPromises()

    expect(wrapper.findAll('.author-skeleton-card')).toHaveLength(8)
    expect(visibleAuthors(wrapper)).toEqual([])
    currentRequest.resolve(page([author('current')]))
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['current'])
  })

  it('preserves live cards and their continuation after leaving during a slow cache write', async () => {
    const pendingWrite = Promise.withResolvers<void>()
    mocks.setList.mockReturnValueOnce(pendingWrite.promise)
    mocks.listAuthors
      .mockResolvedValueOnce(page([author('current')], 'current-cursor'))
      .mockResolvedValueOnce(page([author('next')]))
    const { wrapper, readSource, leave, reopen } = render()
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['current'])

    await leave()
    pendingWrite.resolve()
    await flushPromises()
    await reopen()

    expect(mocks.listAuthors).toHaveBeenCalledTimes(1)
    expect(visibleAuthors(wrapper)).toEqual(['current'])
    expect(readSource()).toBe('live')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(mocks.listAuthors).toHaveBeenLastCalledWith(
      { cursor: 'current-cursor', limit: 24 },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(visibleAuthors(wrapper)).toEqual(['current', 'next'])
  })

  it.each(['cached', 'fallback'] as const)(
    'keeps the current %s cursor and source when an earlier empty live page finishes caching',
    async (source) => {
      const pendingWrite = Promise.withResolvers<void>()
      const older = page([])
      const current = page([author('current')], 'current-cursor')
      mocks.setList.mockReturnValueOnce(pendingWrite.promise)
      mocks.listAuthors
        .mockResolvedValueOnce(older)
        .mockRejectedValueOnce(new Error('Service Unavailable'))
        .mockResolvedValueOnce(page([author('next')]))
      if (source === 'cached') mocks.getPublicSnapshot.mockResolvedValueOnce(current)
      else mocks.getFallbackAuthors.mockReturnValueOnce(current)
      const { wrapper, readSource, leave, reopen } = render()
      await flushPromises()
      expect(mocks.setList).toHaveBeenCalledTimes(1)

      await leave()
      await reopen()
      expect(visibleAuthors(wrapper)).toEqual(['current'])
      expect(readSource()).toBe(source)
      pendingWrite.resolve()
      await flushPromises()

      expect(visibleAuthors(wrapper)).toEqual(['current'])
      expect(readSource()).toBe(source)
      expect(mocks.setPublicSnapshot).not.toHaveBeenCalled()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: 'current-cursor', limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(visibleAuthors(wrapper)).toEqual(['current', 'next'])
    }
  )
})
