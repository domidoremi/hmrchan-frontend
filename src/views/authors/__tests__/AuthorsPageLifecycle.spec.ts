import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthorListItem, CursorCollectionResponse } from '@/api'
import type { ListAuthorsParams } from '@/api/authorService'
import { ApiError } from '@/api/client'
import type { CachedAuthorList } from '@/utils/cache'
import type { PublicPageDataSource } from '@/fallbacks/publicPageFallback'
import { resolveInvalidContractResourceRedirect } from '@/router/routeSecurityPolicy'
import { isContractResourceId } from '@/utils/contractResourceId'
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
  routerPush: vi.fn(),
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
  useRoute: () => ({ fullPath: '/authors' }),
  useRouter: () => ({ push: mocks.routerPush }),
}))
vi.mock('@/components/appearance', async () => ({
  PageHeroShell: { template: '<header><slot name="heading" /><slot name="actions" /></header>' },
  ControlButton: (await import('@/components/appearance/ControlButton.vue')).default,
}))
vi.mock('@/components/business/AuthorCard.vue', () => ({
  default: {
    props: ['author'],
    emits: ['click'],
    template:
      '<button class="test-author-card" type="button" @click="$emit(\'click\', author.id)">{{ author.username }}</button>',
  },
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
let pinia: ReturnType<typeof createPinia>
beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  mocks.listAuthors.mockReset().mockRejectedValue(new Error('Unexpected author page request'))
  mocks.getList.mockReset().mockResolvedValue(undefined)
  mocks.setList.mockReset().mockResolvedValue(undefined)
  mocks.getPublicSnapshot.mockReset().mockResolvedValue(undefined)
  mocks.setPublicSnapshot.mockReset().mockResolvedValue(undefined)
  mocks.getFallbackAuthors.mockReset().mockReturnValue(page([author('bundled')]))
  mocks.routerPush.mockReset()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      takeRecords(): IntersectionObserverEntry[] {
        return []
      }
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
  wrapper.findAll('.test-author-card').map((card) => card.text())

describe('Author directory request lifecycle', () => {
  it.each([
    { issue: 'read error', data: undefined },
    { issue: 'null row', data: [author('stale'), null] },
    { issue: 'blank id', data: [author('  ')] },
    { issue: 'incomplete card', data: [{ id: 'partial' }] },
    { issue: 'invalid portrait', data: [{ ...author('stale'), avatar_url: 42 }] },
    { issue: 'invalid name', data: [{ ...author('stale'), display_name: {} }] },
  ])('ignores a list cache $issue and uses the live cursor', async ({ data }) => {
    if (data) {
      mocks.getList.mockResolvedValueOnce({
        cache_key: 'authors',
        cached_at: Date.now(),
        data,
        total: data.length,
        meta: { next_cursor: 'old', has_more: true },
      })
    } else mocks.getList.mockRejectedValueOnce(new Error('Cache unavailable'))
    const live = Promise.withResolvers<Page>()
    mocks.listAuthors
      .mockReturnValueOnce(live.promise)
      .mockResolvedValueOnce(page([author('last')]))
    const { wrapper, readSource } = render()
    await flushPromises()
    expect(mocks.listAuthors).toHaveBeenCalledTimes(1)
    expect(visibleAuthors(wrapper)).toEqual([])

    live.resolve(page([author('first')], 'live-cursor'))
    await flushPromises()
    expect(readSource()).toBe('live')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(mocks.listAuthors).toHaveBeenLastCalledWith(
      { cursor: 'live-cursor', limit: 24 },
      expect.anything()
    )
    expect(visibleAuthors(wrapper)).toEqual(['first', 'last'])
  })

  it.each(['read error', 'invalid row'])(
    'uses bundled authors on a snapshot %s during service unavailability',
    async (issue) => {
      mocks.listAuthors.mockRejectedValueOnce(new Error('Service Unavailable'))
      if (issue === 'read error') {
        mocks.getPublicSnapshot.mockRejectedValueOnce(new Error('Snapshot unavailable'))
      } else mocks.getPublicSnapshot.mockResolvedValueOnce(page([author('  ')], 'old'))
      const { wrapper, readSource } = render()
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['bundled'])
      expect(readSource()).toBe('fallback')
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    }
  )

  it('reads the list cache only once when KeepAlive first activates the directory', async () => {
    const pending = Promise.withResolvers<CachedAuthorList | undefined>()
    mocks.getList.mockReturnValue(pending.promise)
    mocks.listAuthors.mockResolvedValueOnce(page([author('first')]))
    const { wrapper } = render()
    await flushPromises()
    expect(mocks.getList).toHaveBeenCalledTimes(1)
    expect(mocks.listAuthors).not.toHaveBeenCalled()

    pending.resolve(undefined)
    await flushPromises()
    expect(mocks.listAuthors).toHaveBeenCalledTimes(1)
    expect(visibleAuthors(wrapper)).toEqual(['first'])
  })

  it('restarts an unfinished first page on return and ignores its abandoned response', async () => {
    const pending = Promise.withResolvers<Page>()
    mocks.listAuthors
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(page([author('current')]))
    const { wrapper, leave, reopen } = render()
    await flushPromises()
    expect(mocks.listAuthors).toHaveBeenCalledTimes(1)

    await leave()
    await reopen()
    expect(mocks.listAuthors).toHaveBeenCalledTimes(2)
    expect(mocks.listAuthors).toHaveBeenLastCalledWith(
      { cursor: null, limit: 24 },
      expect.anything()
    )
    pending.resolve(page([author('earlier')], 'old-cursor'))
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['current'])
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
  })

  it('renders and saves each author once per page, keeping the first card for each id', async () => {
    const first = author('first')
    const second = author('second')
    const third = author('third')
    const duplicate = { ...first, username: 'duplicate' }
    mocks.listAuthors
      .mockResolvedValueOnce(page([first, second, duplicate], 'A'))
      .mockResolvedValueOnce(page([duplicate, third, { ...third, username: 'repeated' }]))
    const { wrapper } = render()
    await flushPromises()

    expect(visibleAuthors(wrapper)).toEqual(['first', 'second'])
    expect(wrapper.get('.page-hero-shell__badge').text()).toBe('2')
    const params = { cursor: null, limit: 24 }
    expect(mocks.setList).toHaveBeenCalledWith(params, [first, second], 2, undefined, {
      next_cursor: 'A',
      has_more: true,
    })
    expect(mocks.setPublicSnapshot).toHaveBeenCalledWith(
      'authors/list',
      params,
      page([first, second], 'A')
    )
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(visibleAuthors(wrapper)).toEqual(['first', 'second', 'third'])
    expect(wrapper.get('.page-hero-shell__badge').text()).toBe('3')
    expect(mocks.setPublicSnapshot).toHaveBeenLastCalledWith(
      'authors/list',
      { cursor: 'A', limit: 24 },
      page([duplicate, third])
    )
  })

  it.each(['list', 'snapshot'] as const)(
    'keeps a successful empty response when the %s cache write fails',
    async (failedCache) => {
      mocks.listAuthors.mockResolvedValueOnce(page([]))
      if (failedCache === 'list') {
        mocks.setList.mockRejectedValueOnce(new Error('Cache write failed'))
      } else {
        mocks.setPublicSnapshot.mockRejectedValueOnce(new Error('Snapshot write failed'))
      }
      const { wrapper, readSource } = render()

      await flushPromises()

      expect(readSource()).toBe('live')
      expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
      expect(wrapper.find('.state-indicator--empty').exists()).toBe(true)
    }
  )

  it.each(['list', 'snapshot'] as const)(
    'lets an empty first page continue while its %s write is pending',
    async (storage) => {
      const write = Promise.withResolvers<void>()
      const save = storage === 'list' ? mocks.setList : mocks.setPublicSnapshot
      save.mockReturnValueOnce(write.promise)
      const first = page([], 'A')
      mocks.listAuthors.mockResolvedValueOnce(first).mockResolvedValueOnce(page([author('next')]))
      const { wrapper } = render()
      await flushPromises()

      try {
        expect(save).toHaveBeenCalledOnce()
        expect(wrapper.find('.author-skeleton-card').exists()).toBe(false)
        await wrapper.get('.load-more-btn').trigger('click')
        await flushPromises()
        expect(mocks.listAuthors).toHaveBeenLastCalledWith(
          { cursor: 'A', limit: 24 },
          expect.anything()
        )
        expect(visibleAuthors(wrapper)).toEqual(['next'])
      } finally {
        write.resolve()
        await flushPromises()
      }

      expect(mocks.setPublicSnapshot).toHaveBeenCalledWith(
        'authors/list',
        { cursor: null, limit: 24 },
        first
      )
      expect(visibleAuthors(wrapper)).toEqual(['next'])
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    }
  )

  it('allows the next page before a previous append finishes saving its snapshot', async () => {
    const write = Promise.withResolvers<void>()
    mocks.listAuthors
      .mockResolvedValueOnce(page([author('first')], 'A'))
      .mockResolvedValueOnce(page([author('second')], 'B'))
      .mockResolvedValueOnce(page([author('third')]))
    const { wrapper } = render()
    await flushPromises()
    mocks.setPublicSnapshot.mockReturnValueOnce(write.promise)

    try {
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(mocks.setPublicSnapshot).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.load-more-btn').attributes('aria-busy')).toBeUndefined()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['first', 'second', 'third'])
    } finally {
      write.reject(new Error('Delayed snapshot write failed'))
      await flushPromises()
    }

    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    expect(visibleAuthors(wrapper)).toEqual(['first', 'second', 'third'])
  })

  it('keeps paginated live results and continues after a snapshot write fails', async () => {
    const first = author('first')
    const second = author('second')
    const third = author('third')
    mocks.listAuthors
      .mockResolvedValueOnce(page([first], 'A'))
      .mockResolvedValueOnce(page([second], 'B'))
      .mockResolvedValueOnce(page([third]))
    mocks.setPublicSnapshot
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Snapshot write failed'))
      .mockResolvedValueOnce(undefined)
    const { wrapper } = render()
    await flushPromises()

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(visibleAuthors(wrapper)).toEqual(['first', 'second'])
    expect(wrapper.get('.load-more-btn').text()).not.toBe('common.retry')

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(mocks.listAuthors).toHaveBeenLastCalledWith(
      { cursor: 'B', limit: 24 },
      expect.anything()
    )
    expect(visibleAuthors(wrapper)).toEqual(['first', 'second', 'third'])
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
  })

  it.each(['Next page failed', 'Service Unavailable'])(
    'retries the same cursor after an empty first page and a failed append (%s)',
    async (message) => {
      mocks.listAuthors
        .mockResolvedValueOnce(page([], 'A'))
        .mockRejectedValueOnce(new Error(message))
        .mockResolvedValueOnce(page([author('next')]))
      const { wrapper, leave, reopen } = render()
      await flushPromises()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      await leave()
      await reopen()

      expect(mocks.listAuthors).toHaveBeenCalledTimes(2)
      expect(mocks.getPublicSnapshot.mock.calls).toEqual(
        message === 'Service Unavailable' ? [['authors/list', { cursor: 'A', limit: 24 }]] : []
      )
      expect(mocks.getFallbackAuthors).not.toHaveBeenCalled()
      expect(wrapper.find('.state-indicator').exists()).toBe(false)
      expect(wrapper.get('.load-more-btn').text()).toBe('common.retry')
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()

      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: 'A', limit: 24 },
        expect.anything()
      )
      expect(visibleAuthors(wrapper)).toEqual(['next'])
      for (const [index, cursor] of [null, 'A', 'A'].entries()) {
        expect(mocks.listAuthors).toHaveBeenNthCalledWith(
          index + 1,
          { cursor, limit: 24 },
          expect.anything()
        )
      }
    }
  )

  it.each(['list', 'snapshot'] as const)(
    'restarts a cached %s with an unusable cursor and saves only the recovered first page',
    async (source) => {
      const old = page([author('old')], '   ')
      if (source === 'list') {
        mocks.getList.mockResolvedValue({
          cache_key: 'authors',
          cached_at: Date.now(),
          data: old.items,
          total: 1,
          meta: { has_more: true, next_cursor: null },
        })
      } else mocks.getPublicSnapshot.mockResolvedValueOnce(old)
      const recovered = page([author('current')], 'A')
      mocks.listAuthors
        .mockRejectedValueOnce(new Error('Service Unavailable'))
        .mockResolvedValueOnce(page([author('invalid')], '  '))
        .mockResolvedValueOnce(recovered)
      const { wrapper } = render()
      await flushPromises()

      for (let attempt = 0; attempt < 2; attempt++) {
        expect(visibleAuthors(wrapper)).toEqual(['old'])
        expect(mocks.setList).not.toHaveBeenCalled()
        expect(mocks.setPublicSnapshot).not.toHaveBeenCalled()
        const retry = wrapper.get('.load-more-btn')
        expect(retry.text()).toBe('common.retry')
        await retry.trigger('click')
        await flushPromises()
      }

      const params = { cursor: null, limit: 24 }
      expect(mocks.listAuthors).toHaveBeenLastCalledWith(params, expect.anything())
      expect(visibleAuthors(wrapper)).toEqual(['current'])
      expect(mocks.setList).toHaveBeenCalledWith(params, recovered.items, 1, undefined, {
        next_cursor: 'A',
        has_more: true,
      })
      expect(mocks.setPublicSnapshot).toHaveBeenCalledWith('authors/list', params, recovered)
    }
  )

  describe('cached empty directory with a continuation', () => {
    beforeEach(() => {
      mocks.getList.mockResolvedValueOnce({
        cache_key: 'authors',
        cached_at: Date.now(),
        data: [],
        total: 0,
        meta: { has_more: true, next_cursor: 'A' },
      })
    })

    it.each(['503', 'offline', 'interrupted'])(
      'keeps the list cursor after a failed refresh (%s)',
      async (failure) => {
        if (failure === 'interrupted') {
          mocks.listAuthors.mockReturnValueOnce(Promise.withResolvers<Page>().promise)
          mocks.getPublicSnapshot.mockResolvedValueOnce(page([author('older')], 'B'))
        }
        const error =
          failure === 'offline'
            ? new ApiError('Offline', 0, undefined, undefined, 'error.networkError')
            : new ApiError('Service Unavailable', 503)
        mocks.listAuthors.mockRejectedValueOnce(error).mockResolvedValueOnce(page([author('next')]))
        const { wrapper, leave, reopen, readSource } = render()
        await flushPromises()
        if (failure === 'interrupted') {
          await leave()
          await reopen()
        }
        expect(mocks.getList).toHaveBeenCalledOnce()
        expect(mocks.getPublicSnapshot).not.toHaveBeenCalled()
        expect(mocks.getFallbackAuthors).not.toHaveBeenCalled()
        expect(readSource()).toBe('cached')
        expect(wrapper.find('.state-indicator').exists()).toBe(false)
        await wrapper.get('.load-more-btn').trigger('click')
        await flushPromises()
        expect(mocks.listAuthors).toHaveBeenLastCalledWith(
          { cursor: 'A', limit: 24 },
          expect.anything()
        )
        expect(visibleAuthors(wrapper)).toEqual(['next'])
      }
    )

    it('replaces the cached cursor after a successful refresh', async () => {
      mocks.listAuthors
        .mockResolvedValueOnce(page([], 'B'))
        .mockResolvedValueOnce(page([author('live')]))
      const { wrapper } = render()
      await flushPromises()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: 'B', limit: 24 },
        expect.anything()
      )
      expect(visibleAuthors(wrapper)).toEqual(['live'])
    })
  })

  it.each(['list', 'snapshot'])(
    'ignores a non-boolean continuation flag in the %s cache',
    async (source) => {
      const items = [author('cached')]
      const meta = { next_cursor: 'old', has_more: 'false' }
      if (source === 'list') {
        mocks.getList.mockResolvedValueOnce({
          cache_key: 'authors',
          cached_at: Date.now(),
          data: items,
          total: 1,
          meta,
        })
      } else mocks.getPublicSnapshot.mockResolvedValueOnce({ items, ...meta } as unknown as Page)
      mocks.listAuthors.mockRejectedValueOnce(new Error('Service Unavailable'))
      const { wrapper } = render()
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['cached'])
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    }
  )

  describe('cached first page', () => {
    beforeEach(() => {
      mocks.getList.mockResolvedValue({
        cache_key: 'authors',
        cached_at: Date.now(),
        data: [author('cached'), { ...author('cached'), username: 'duplicate' }],
        total: 2,
        meta: { has_more: true, next_cursor: 'A' },
      })
    })

    it('resumes an interrupted refresh on return without losing the cached cursor', async () => {
      const abandoned = Promise.withResolvers<Page>()
      const retry = Promise.withResolvers<Page>()
      mocks.listAuthors
        .mockReturnValueOnce(abandoned.promise)
        .mockReturnValueOnce(retry.promise)
        .mockResolvedValueOnce(page([author('second')]))
      const { wrapper, leave, reopen, readSource } = render()
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['cached'])
      await leave()
      await reopen()
      expect(mocks.listAuthors).toHaveBeenCalledTimes(2)
      expect(visibleAuthors(wrapper)).toEqual(['cached'])
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: null, limit: 24 },
        expect.anything()
      )
      expect(mocks.getList).toHaveBeenCalledTimes(1)

      abandoned.resolve(page([author('old')], 'old-cursor'))
      retry.reject(new Error('Service Unavailable'))
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['cached'])
      expect(readSource()).toBe('cached')
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: 'A', limit: 24 },
        expect.anything()
      )
      expect(visibleAuthors(wrapper)).toEqual(['cached', 'second'])
      expect(readSource()).toBe('cached')
    })

    it('accepts a cursor from the old cache after a successful refresh', async () => {
      const refresh = Promise.withResolvers<Page>()
      mocks.listAuthors
        .mockReturnValueOnce(refresh.promise)
        .mockResolvedValueOnce(page([author('second')], 'A'))
        .mockResolvedValueOnce(page([author('last')]))
      const { wrapper } = render()
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['cached'])

      refresh.resolve(page([author('first')], 'B'))
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['first'])
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['first', 'second'])
      expect(wrapper.text()).not.toContain('journal.browse.moreRetryHint')

      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['first', 'second', 'last'])
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('journal.browse.moreRetryHint')
      expect(mocks.listAuthors).toHaveBeenCalledTimes(3)
      for (const [index, cursor] of [null, 'B', 'A'].entries()) {
        expect(mocks.listAuthors).toHaveBeenNthCalledWith(
          index + 1,
          { cursor, limit: 24 },
          expect.anything()
        )
      }
    })

    it('rejects a repeated cached cursor after a failed refresh', async () => {
      mocks.listAuthors
        .mockRejectedValueOnce(new Error('Service Unavailable'))
        .mockResolvedValueOnce(page([author('invalid')], 'A'))
      const { wrapper } = render()
      await flushPromises()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()

      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: 'A', limit: 24 },
        expect.anything()
      )
      expect(visibleAuthors(wrapper)).toEqual(['cached'])
      expect(wrapper.text()).toContain('journal.browse.moreRetryHint')
      expect(wrapper.get('.load-more-btn').text()).toBe('common.retry')
    })
  })

  it.each(['manual retry', 'returning to the directory'] as const)(
    'keeps real bundled authors out of invalid routes and recovers after %s',
    async (recoveryAction) => {
      const { getFallbackAuthors } = await vi.importActual<
        typeof import('@/fallbacks/authorsFallback')
      >('@/fallbacks/authorsFallback')
      mocks.getFallbackAuthors.mockImplementation(getFallbackAuthors)
      const bundled = getFallbackAuthors({ limit: 24 }).items
      const current = author('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10')
      const recovery = Promise.withResolvers<Page>()
      mocks.listAuthors
        .mockRejectedValueOnce(new Error('Service Unavailable'))
        .mockReturnValueOnce(recovery.promise)
      const { wrapper, readSource, leave, reopen } = render()
      await flushPromises()

      expect(bundled.length).toBeGreaterThan(0)
      expect(visibleAuthors(wrapper)).toEqual(bundled.map((item) => item.username))
      expect(readSource()).toBe('fallback')
      for (const item of bundled) {
        expect(isContractResourceId(item.id)).toBe(false)
        expect(
          resolveInvalidContractResourceRedirect({
            name: 'author-detail',
            path: `/author/${item.id}`,
            params: { id: item.id },
            query: {},
            hash: '',
          })
        ).toMatchObject({ name: 'not-found' })
      }
      for (const card of wrapper.findAll<HTMLButtonElement>('.test-author-card')) {
        card.element.click()
        expect(card.element.disabled).toBe(true)
      }
      expect(mocks.routerPush).not.toHaveBeenCalled()
      const retry = wrapper.findAll('button').find((button) => button.text() === 'common.retry')
      expect(retry).toBeDefined()

      if (recoveryAction === 'manual retry') await retry!.trigger('click')
      else {
        await leave()
        await reopen()
      }

      expect(mocks.listAuthors).toHaveBeenCalledTimes(2)
      expect(retry!.attributes('disabled')).toBeDefined()
      recovery.resolve(page([current]))
      await flushPromises()

      expect(visibleAuthors(wrapper)).toEqual([current.username])
      expect(readSource()).toBe('live')
      expect(wrapper.findAll('button').some((button) => button.text() === 'common.retry')).toBe(
        false
      )
      expect(isContractResourceId(current.id)).toBe(true)
      expect(
        resolveInvalidContractResourceRedirect({
          name: 'author-detail',
          path: `/author/${current.id}`,
          params: { id: current.id },
          query: {},
          hash: '',
        })
      ).toBeNull()
      const card = wrapper.get<HTMLButtonElement>('.test-author-card')
      expect(card.element.disabled).toBe(false)
      await card.trigger('click')
      expect(mocks.routerPush).toHaveBeenCalledWith(`/author/${current.id}`)
    }
  )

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
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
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
    await wrapper.get('.authors-retry').trigger('click')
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
    mocks.getPublicSnapshot.mockResolvedValueOnce(page([author('saved')]))
    mocks.listAuthors
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockReturnValueOnce(abandoned.promise)
      .mockResolvedValueOnce(page([author('new')]))
    const { wrapper, leave, reopen } = render()
    await flushPromises()
    await wrapper.get('.authors-retry').trigger('click')
    await leave()
    expect(mocks.listAuthors.mock.lastCall?.[1]?.signal.aborted).toBe(true)
    await reopen()

    expect(mocks.listAuthors).toHaveBeenCalledTimes(3)
    expect(wrapper.find('.authors-retry').exists()).toBe(false)
    await flushPromises()
    abandoned.resolve(page([author('abandoned')]))
    await flushPromises()

    expect(visibleAuthors(wrapper)).toEqual(['new'])
    expect(wrapper.find('.authors-retry').exists()).toBe(false)
  })

  it.each(['cached', 'fallback'] as const)(
    'keeps the %s source while appending live results to saved cards',
    async (source) => {
      const current = page(
        [author('current'), { ...author('current'), username: 'duplicate' }],
        'current-cursor'
      )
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

  it('refreshes a restored snapshot on return and leaves the live result intact on later visits', async () => {
    mocks.getPublicSnapshot.mockResolvedValueOnce(page([author('saved')], 'saved-cursor'))
    mocks.listAuthors
      .mockRejectedValueOnce(new Error('Service Unavailable'))
      .mockResolvedValueOnce(page([author('current')]))
    const { wrapper, leave, reopen } = render()
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['saved'])

    await leave()
    await reopen()
    expect(visibleAuthors(wrapper)).toEqual(['current'])
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    await leave()
    await reopen()
    expect(mocks.listAuthors).toHaveBeenCalledTimes(2)
    expect(visibleAuthors(wrapper)).toEqual(['current'])
  })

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

  it.each([{ firstPage: [] }, { firstPage: [author('current')] }])(
    'allows pagination to resume after leaving with first page $firstPage while the next page is pending',
    async ({ firstPage }) => {
      const pendingNextPage = Promise.withResolvers<Page>()
      const current = page(firstPage, 'current-cursor')
      const next = page([author('next')])
      mocks.listAuthors
        .mockResolvedValueOnce(current)
        .mockReturnValueOnce(pendingNextPage.promise)
        .mockResolvedValueOnce(next)
      const { wrapper, leave, reopen } = render()
      await flushPromises()

      await wrapper.get('.load-more-btn').trigger('click')
      expect(mocks.listAuthors).toHaveBeenCalledTimes(2)

      await leave()
      await reopen()
      expect(mocks.listAuthors).toHaveBeenCalledTimes(2)

      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()

      expect(mocks.listAuthors).toHaveBeenCalledTimes(3)
      expect(mocks.listAuthors).toHaveBeenLastCalledWith(
        { cursor: 'current-cursor', limit: 24 },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(visibleAuthors(wrapper)).toEqual([...firstPage.map((item) => item.username), 'next'])
    }
  )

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

afterEach(() => disposePinia(pinia))
