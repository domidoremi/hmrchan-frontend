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
