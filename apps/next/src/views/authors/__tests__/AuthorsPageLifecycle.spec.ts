import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthorListItem, CursorCollectionResponse } from '@/api'
import type { ListAuthorsParams } from '@/api/authorService'
import type { CachedAuthorList } from '@/utils/cache'
import type { PublicPageDataSource } from '@/fallbacks/publicPageFallback'
import AuthorsPage from '@/views/AuthorsPage.vue'

type Page = CursorCollectionResponse<AuthorListItem>

const mocks = vi.hoisted(() => ({
  listAuthors:
    vi.fn<(params: ListAuthorsParams, options: { signal: AbortSignal }) => Promise<Page>>(),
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
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useRoute: () => ({ fullPath: '/authors' }),
}))
vi.mock('@/stores', () => ({ useToastStore: () => ({ error: vi.fn() }) }))
vi.mock('@/components/appearance', async () => ({
  PageHeroShell: { template: '<header><slot name="heading" /><slot name="actions" /></header>' },
  ControlButton: (await import('@/components/appearance/ControlButton.vue')).default,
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
  it.each(['cached', 'fallback'] as const)(
    'keeps the %s cards and cursor when a refresh fails, then replaces them on retry',
    async (source) => {
      const saved = page([author('saved')], 'saved-cursor')
      const firstRetry = Promise.withResolvers<Page>()
      const secondRetry = Promise.withResolvers<Page>()
      mocks.listAuthors
        .mockRejectedValueOnce(new Error('Service Unavailable'))
        .mockReturnValueOnce(firstRetry.promise)
        .mockReturnValueOnce(secondRetry.promise)
        .mockResolvedValueOnce(page([author('next')]))
      if (source === 'cached') mocks.getPublicSnapshot.mockResolvedValueOnce(saved)
      else mocks.getFallbackAuthors.mockReturnValueOnce(saved)
      const { wrapper } = render()
      await flushPromises()

      const status = wrapper.get('.authors-source-status')
      const retry = wrapper.get<HTMLButtonElement>('.authors-retry')
      expect(status.text()).toBe(
        source === 'cached' ? 'authors.cachedDirectory' : 'authors.fallbackDirectory'
      )
      expect(retry.text()).toBe('common.retry')
      expect(visibleAuthors(wrapper)).toEqual(['saved'])

      await retry.trigger('click')
      expect(retry.element.disabled).toBe(true)
      retry.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(mocks.listAuthors).toHaveBeenCalledTimes(2)
      expect(visibleAuthors(wrapper)).toEqual(['saved'])
      expect(wrapper.get<HTMLButtonElement>('.load-more-btn').element.disabled).toBe(true)
      firstRetry.reject(new Error('Service Unavailable'))
      await flushPromises()

      expect(visibleAuthors(wrapper)).toEqual(['saved'])
      expect(retry.element.disabled).toBe(false)
      expect(wrapper.get<HTMLButtonElement>('.load-more-btn').element.disabled).toBe(false)
      expect(status.text()).toBe(
        source === 'cached' ? 'authors.cachedDirectory' : 'authors.fallbackDirectory'
      )

      await retry.trigger('click')
      secondRetry.resolve(page([author('new')], 'new-cursor'))
      await flushPromises()
      expect(wrapper.find('.authors-retry').exists()).toBe(false)
      expect(wrapper.find('.authors-source-status').exists()).toBe(false)
      expect(visibleAuthors(wrapper)).toEqual(['new'])
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(mocks.listAuthors.mock.calls.map(([params]) => params)).toEqual([
        { cursor: null, limit: 24 },
        { cursor: null, limit: 24 },
        { cursor: null, limit: 24 },
        { cursor: 'new-cursor', limit: 24 },
      ])
      expect(visibleAuthors(wrapper)).toEqual(['new', 'next'])
    }
  )

  it('can refresh cached cards even without a snapshot or another page', async () => {
    mocks.getList.mockResolvedValueOnce({
      cache_key: 'directory',
      cached_at: 1,
      data: [author('saved')],
      total: 1,
    })
    mocks.listAuthors
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockResolvedValueOnce(page([author('new')]))
    const { wrapper } = render()
    await flushPromises()
    expect(wrapper.get('.authors-source-status').text()).toBe('authors.cachedDirectory')
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    await wrapper.get('.state-indicator--error .state-indicator__actions button').trigger('click')
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['new'])
    expect(wrapper.find('.authors-source-notice').exists()).toBe(false)
    expect(mocks.getPublicSnapshot).not.toHaveBeenCalled()
  })

  it('keeps an abandoned append out of the refreshed directory', async () => {
    const append = Promise.withResolvers<Page>()
    mocks.getPublicSnapshot.mockResolvedValueOnce(page([author('saved')], 'old-cursor'))
    mocks.listAuthors
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockReturnValueOnce(append.promise)
      .mockResolvedValueOnce(page([author('current')]))
    const { wrapper } = render()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    const appendSignal = mocks.listAuthors.mock.lastCall?.[1]?.signal
    await wrapper.get('.authors-retry').trigger('click')
    await flushPromises()
    expect(appendSignal?.aborted).toBe(true)
    append.resolve(page([author('abandoned')], 'late-cursor'))
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['current'])
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    expect(wrapper.find('.authors-retry').exists()).toBe(false)
  })

  it('keeps the saved continuation usable after a refresh fails', async () => {
    mocks.getPublicSnapshot.mockResolvedValueOnce(page([author('saved')], 'saved-cursor'))
    mocks.listAuthors
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockResolvedValueOnce(page([author('next')]))
    const { wrapper } = render()
    await flushPromises()
    await wrapper.get('.authors-retry').trigger('click')
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(mocks.listAuthors).toHaveBeenLastCalledWith(
      { cursor: 'saved-cursor', limit: 24 },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(visibleAuthors(wrapper)).toEqual(['saved', 'next'])
    expect(wrapper.get('.authors-source-status').text()).toBe('authors.cachedDirectory')
  })

  it('uses a fresh request after leaving while a snapshot refresh is pending', async () => {
    const abandoned = Promise.withResolvers<Page>()
    const fresh = Promise.withResolvers<Page>()
    mocks.getPublicSnapshot.mockResolvedValueOnce(page([author('saved')]))
    mocks.listAuthors
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockReturnValueOnce(abandoned.promise)
      .mockReturnValueOnce(fresh.promise)
    const { wrapper, leave, reopen } = render()
    await flushPromises()
    await wrapper.get('.authors-retry').trigger('click')
    await leave()
    expect(mocks.listAuthors.mock.lastCall?.[1]?.signal.aborted).toBe(true)
    await reopen()

    expect(wrapper.get<HTMLButtonElement>('.authors-retry').element.disabled).toBe(true)
    expect(mocks.listAuthors).toHaveBeenCalledTimes(3)
    await wrapper.get('.authors-retry').trigger('click')
    expect(mocks.listAuthors).toHaveBeenCalledTimes(3)
    abandoned.resolve(page([author('abandoned')]))
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['saved'])
    fresh.resolve(page([author('new')]))
    await flushPromises()

    expect(visibleAuthors(wrapper)).toEqual(['new'])
    expect(wrapper.find('.authors-retry').exists()).toBe(false)
  })

  it.each(['cached', 'fallback'] as const)(
    'keeps the %s source while appending live results to saved cards',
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
      expect(readSource()).toBe(source)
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
