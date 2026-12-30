import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type AuthorListItem, type CursorCollectionResponse } from '@/api'
import { getPublicSnapshot } from '@/utils/cache'
import { getFallbackAuthors } from '@/fallbacks/authorsFallback'
import { isServiceUnavailableError } from '@/fallbacks/publicPageFallback'
import AuthorsPage from '@/views/AuthorsPage.vue'

const { listAuthors, getAuthorsCache, getSnapshot, isUnavailable, detailLoaded } = vi.hoisted(
  () => ({
    listAuthors: vi.fn(),
    getAuthorsCache: vi.fn(),
    getSnapshot: vi.fn(),
    isUnavailable: vi.fn(),
    detailLoaded: vi.fn(),
  })
)
const { setAuthorsCache, setSnapshot } = vi.hoisted(() => ({
  setAuthorsCache: vi.fn(),
  setSnapshot: vi.fn(),
}))
const i18nLocale = ref('en')
let i18nMessages: Record<string, Record<string, string>> = {}

function translate(key: string) {
  return i18nMessages[i18nLocale.value]?.[key] ?? key
}

vi.mock('@/views/AuthorDetailPage.vue', () => {
  detailLoaded()
  return { default: {} }
})
vi.mock('@/api', () => ({
  authorService: { listAuthors },
  ApiError: class extends Error {},
}))
vi.mock('@/utils/cache', () => ({
  authorCache: { getList: getAuthorsCache, setList: setAuthorsCache },
  getPublicSnapshot: getSnapshot,
  setPublicSnapshot: setSnapshot,
}))
vi.mock('@/fallbacks/publicPageFallback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/fallbacks/publicPageFallback')>()),
  isServiceUnavailableError: isUnavailable,
}))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: translate, locale: i18nLocale }),
}))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useRoute: () => ({ fullPath: '/authors' }),
}))
vi.mock('@/stores', () => ({ useToastStore: () => ({ error: vi.fn() }) }))
vi.mock('@/fallbacks/authorsFallback', () => ({ getFallbackAuthors: vi.fn() }))
vi.mock('@/components/appearance', async () => ({
  PageHeroShell: { template: '<header><slot name="heading" /><slot name="actions" /></header>' },
  ControlButton: (await import('@/components/appearance/ControlButton.vue')).default,
}))
vi.mock('@/components/business/PublicAuthorAvatar.vue', () => ({
  default: { template: '<span />' },
}))

type Page = CursorCollectionResponse<AuthorListItem>
const author = (id: string, username = id): AuthorListItem => ({
  id,
  platform: 'youtube',
  username,
  is_verified: false,
})
const page = (items: AuthorListItem[], cursor?: string): Page => ({
  items,
  next_cursor: cursor ?? null,
  has_more: cursor !== undefined,
})

let intersections: Map<Element, IntersectionObserverCallback>
let intersectionObserver: IntersectionObserver | null

enableAutoUnmount(afterEach)
beforeEach(() => {
  i18nLocale.value = 'en'
  i18nMessages = {}
  listAuthors.mockReset().mockRejectedValue(new Error('Unexpected author page request'))
  getAuthorsCache.mockReset().mockResolvedValue(null)
  setAuthorsCache.mockReset().mockResolvedValue(undefined)
  setSnapshot.mockReset().mockResolvedValue(undefined)
  getSnapshot.mockReset().mockResolvedValue(null)
  vi.mocked(isServiceUnavailableError).mockReset().mockReturnValue(false)
  intersections = new Map()
  intersectionObserver = null
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private callback: IntersectionObserverCallback) {
        intersectionObserver = this as unknown as IntersectionObserver
      }
      observe(element: Element) {
        intersections.set(element, this.callback)
      }
      unobserve(element: Element) {
        intersections.delete(element)
      }
      disconnect() {
        intersections.clear()
      }
    }
  )
})
afterEach(() => vi.unstubAllGlobals())

const render = () =>
  mount(AuthorsPage, { attachTo: document.body, global: { mocks: { $t: translate } } })

const visibleAuthors = (wrapper: VueWrapper) =>
  wrapper.findAll('.author-name').map((name) => name.text())

function intersect(target: Element) {
  intersections.get(target)?.(
    [{ target, isIntersecting: true } as IntersectionObserverEntry],
    intersectionObserver as IntersectionObserver
  )
}

describe('Author directory pagination', () => {
  it('updates a generic first-page error for the current locale without refetching', async () => {
    i18nMessages = {
      en: { 'common.error': 'Unable to load authors' },
      ja: { 'common.error': '作者を読み込めませんでした' },
    }
    listAuthors.mockRejectedValueOnce(new Error('Unexpected failure'))
    const wrapper = render()
    await flushPromises()

    expect(wrapper.get('.state-indicator--error .state-indicator__description').text()).toBe(
      'Unable to load authors'
    )

    i18nLocale.value = 'ja'
    await flushPromises()

    expect(listAuthors).toHaveBeenCalledOnce()
    expect(getAuthorsCache).toHaveBeenCalledOnce()
    expect(wrapper.get('.state-indicator--error .state-indicator__description').text()).toBe(
      '作者を読み込めませんでした'
    )
  })

  it('preserves an API first-page error when the locale changes without refetching', async () => {
    i18nMessages = {
      en: { 'common.error': 'Unable to load authors' },
      ja: { 'common.error': '作者を読み込めませんでした' },
    }
    listAuthors.mockRejectedValueOnce(new ApiError('Author directory is unavailable', 503))
    const wrapper = render()
    await flushPromises()

    expect(wrapper.get('.state-indicator--error .state-indicator__description').text()).toBe(
      'Author directory is unavailable'
    )

    i18nLocale.value = 'ja'
    await flushPromises()

    expect(listAuthors).toHaveBeenCalledOnce()
    expect(getAuthorsCache).toHaveBeenCalledOnce()
    expect(wrapper.get('.state-indicator--error .state-indicator__description').text()).toBe(
      'Author directory is unavailable'
    )
  })

  it.each(['live', 'cache', 'snapshot'])(
    'keeps unique cards and skips a blank cursor on the %s first page',
    async (source) => {
      const first = author('first')
      const second = author('second')
      const initial = page([first, author('first', 'duplicate'), second], '   ')
      if (source === 'live') {
        listAuthors.mockResolvedValueOnce(initial)
      } else if (source === 'cache') {
        getAuthorsCache.mockResolvedValueOnce({
          data: initial.items,
          meta: { next_cursor: initial.next_cursor, has_more: true },
        })
        listAuthors.mockRejectedValueOnce(new Error('offline'))
      } else {
        listAuthors.mockRejectedValueOnce(new Error('service unavailable'))
        isUnavailable.mockReturnValueOnce(true)
        getSnapshot.mockResolvedValueOnce(initial)
      }

      const wrapper = render()
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['first', 'second'])
      expect(wrapper.get('.page-hero-shell__badge').text()).toBe('2')
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
      expect(wrapper.find('.scroll-sentinel').exists()).toBe(false)
      expect(listAuthors).toHaveBeenCalledOnce()
      const params = { cursor: null, limit: 24 }
      const meta = { next_cursor: null, has_more: false }
      expect(setAuthorsCache.mock.calls).toEqual(
        source === 'live' ? [[params, [first, second], 2, undefined, meta]] : []
      )
      expect(setSnapshot.mock.calls).toEqual(
        source === 'live' ? [['authors/list', params, { items: [first, second], ...meta }]] : []
      )
    }
  )

  it('defers hover and focus prefetch until the network allows it', async () => {
    listAuthors.mockResolvedValueOnce(page([author('first')]))
    const wrapper = render()
    await flushPromises()
    const card = wrapper.get('.author-card')
    vi.stubGlobal('navigator', { onLine: true, connection: { saveData: true } })
    await card.trigger('mouseenter')
    vi.stubGlobal('navigator', { onLine: false })
    await card.trigger('focus')
    await vi.dynamicImportSettled()
    expect(detailLoaded).not.toHaveBeenCalled()

    vi.stubGlobal('navigator', { onLine: true })
    await card.trigger('focus')
    await vi.dynamicImportSettled()
    expect(detailLoaded).toHaveBeenCalledOnce()
  })

  it('uses the live cards and cursor before a slow directory cache returns', async () => {
    const read = Promise.withResolvers<unknown>()
    getAuthorsCache.mockReturnValueOnce(read.promise)
    listAuthors
      .mockResolvedValueOnce(page([author('first')], 'live-cursor'))
      .mockResolvedValueOnce(page([author('second')]))
    const wrapper = render()
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['first'])

    read.resolve({ data: [author('stale')], meta: { has_more: true, next_cursor: 'old-cursor' } })
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(listAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([null, 'live-cursor'])
    expect(visibleAuthors(wrapper)).toEqual(['first', 'second'])
    expect(getAuthorsCache).toHaveBeenCalledOnce()
  })

  it('retains the slow cached directory and retry if the live request fails first', async () => {
    const read = Promise.withResolvers<unknown>()
    getAuthorsCache.mockReturnValueOnce(read.promise)
    listAuthors.mockRejectedValueOnce(new ApiError('Offline', 503))
    isUnavailable.mockReturnValueOnce(true)
    const wrapper = render()
    await flushPromises()
    expect(listAuthors).toHaveBeenCalledOnce()

    read.resolve({ data: [author('cached')] })
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['cached'])
    expect(wrapper.get('.state-indicator--error .state-indicator__description').text()).toBe(
      'Offline'
    )
    expect(getSnapshot).not.toHaveBeenCalled()
  })

  it('reads the initial author cache only once on KeepAlive activation', async () => {
    const isActive = ref(true)
    const host = defineComponent({
      setup: () => () =>
        h(KeepAlive, null, {
          default: () => (isActive.value ? h(AuthorsPage) : null),
        }),
    })
    const wrapper = mount(host, { global: { mocks: { $t: (key: string) => key } } })

    await flushPromises()

    expect(getAuthorsCache).toHaveBeenCalledOnce()
    expect(listAuthors).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('resumes an interrupted live first page after showing cached authors', async () => {
    const interrupted = Promise.withResolvers<Page>()
    const resumed = Promise.withResolvers<Page>()
    getAuthorsCache.mockResolvedValueOnce({
      data: [author('cached')],
      meta: { next_cursor: null, has_more: false },
    })
    listAuthors.mockReturnValueOnce(interrupted.promise).mockReturnValueOnce(resumed.promise)
    const isActive = ref(true)
    const host = defineComponent({
      setup: () => () =>
        h(KeepAlive, null, {
          default: () => (isActive.value ? h(AuthorsPage) : null),
        }),
    })
    const wrapper = mount(host, { global: { mocks: { $t: (key: string) => key } } })
    const authorNames = () => visibleAuthors(wrapper)

    try {
      await flushPromises()
      expect(authorNames()).toEqual(['cached'])
      expect(listAuthors).toHaveBeenCalledOnce()
      const firstSignal = listAuthors.mock.calls[0]?.[1].signal as AbortSignal
      expect(firstSignal.aborted).toBe(false)

      isActive.value = false
      await flushPromises()
      expect(firstSignal.aborted).toBe(true)
      isActive.value = true
      await flushPromises()
      expect(listAuthors).toHaveBeenCalledTimes(2)
      expect(listAuthors.mock.lastCall?.[0]).toEqual({ cursor: null, limit: 24 })
      expect(getAuthorsCache).toHaveBeenCalledOnce()
      expect(authorNames()).toEqual(['cached'])

      interrupted.resolve(page([author('stale')]))
      await flushPromises()
      expect(authorNames()).toEqual(['cached'])
      resumed.resolve(page([author('fresh')]))
      await flushPromises()
      expect(authorNames()).toEqual(['fresh'])

      isActive.value = false
      await flushPromises()
      isActive.value = true
      await flushPromises()
      expect(listAuthors).toHaveBeenCalledTimes(2)
      expect(authorNames()).toEqual(['fresh'])
    } finally {
      interrupted.resolve(page([author('stale')]))
      resumed.resolve(page([author('fresh')]))
      wrapper.unmount()
    }
  })

  it.each([
    { cachedPage: 'continuation', cursor: 'cached-cursor', retry: 'manual' },
    { cachedPage: 'final page', cursor: undefined, retry: 'manual' },
    { cachedPage: 'continuation', cursor: 'cached-cursor', retry: 'reactivation' },
  ] as const)(
    'retains the cached $cachedPage after a resumed refresh fails and retries by $retry',
    async ({ cursor, retry }) => {
      const interrupted = Promise.withResolvers<Page>()
      const resumed = Promise.withResolvers<Page>()
      const retried = Promise.withResolvers<Page>()
      getAuthorsCache.mockResolvedValueOnce({
        data: [author('cached')],
        meta: { next_cursor: cursor ?? null, has_more: cursor !== undefined },
      })
      listAuthors
        .mockReturnValueOnce(interrupted.promise)
        .mockReturnValueOnce(resumed.promise)
        .mockReturnValueOnce(retried.promise)
        .mockResolvedValueOnce(page([author('next')]))
      const isActive = ref(true)
      const host = defineComponent({
        setup: () => () =>
          h(KeepAlive, null, {
            default: () => (isActive.value ? h(AuthorsPage) : null),
          }),
      })
      const wrapper = mount(host, { global: { mocks: { $t: (key: string) => key } } })
      const authorNames = () => visibleAuthors(wrapper)

      try {
        await flushPromises()
        const cachedCard = wrapper.get('.author-card').element
        expect(authorNames()).toEqual(['cached'])
        expect(listAuthors).toHaveBeenCalledOnce()
        const firstSignal = listAuthors.mock.calls[0]?.[1].signal as AbortSignal

        isActive.value = false
        await flushPromises()
        expect(firstSignal.aborted).toBe(true)
        isActive.value = true
        await flushPromises()
        expect(listAuthors).toHaveBeenCalledTimes(2)
        expect(listAuthors.mock.lastCall?.[0]).toEqual({ cursor: null, limit: 24 })
        expect(getAuthorsCache).toHaveBeenCalledOnce()
        expect(wrapper.get('.author-card').element).toBe(cachedCard)
        const pendingButtons = wrapper.findAll<HTMLButtonElement>('.load-more-btn')
        const expectedButtons = cursor ? [{ disabled: true, ariaBusy: 'true' }] : []
        expect
          .soft(
            pendingButtons.map((button) => ({
              disabled: button.element.disabled,
              ariaBusy: button.attributes('aria-busy'),
            }))
          )
          .toEqual(expectedButtons)

        resumed.reject(new Error('First page temporarily unavailable'))
        await flushPromises()
        expect(authorNames()).toEqual(['cached'])
        expect(wrapper.get('.author-card').element).toBe(cachedCard)
        expect.soft(wrapper.find('.state-indicator--error').exists()).toBe(true)
        expect.soft(wrapper.find('.load-more-btn').exists()).toBe(cursor !== undefined)
        const sentinel = wrapper.find('.scroll-sentinel')
        if (sentinel.exists()) {
          intersect(sentinel.element)
          await flushPromises()
          intersect(sentinel.element)
          await flushPromises()
        }
        expect(listAuthors).toHaveBeenCalledTimes(2)

        if (retry === 'manual') {
          await wrapper
            .get('.state-indicator--error .state-indicator__actions button')
            .trigger('click')
        } else {
          isActive.value = false
          await flushPromises()
          isActive.value = true
        }
        await flushPromises()
        expect(listAuthors).toHaveBeenCalledTimes(3)
        expect(listAuthors.mock.lastCall?.[0]).toEqual({ cursor: null, limit: 24 })
        expect(authorNames()).toEqual(['cached'])

        retried.resolve(page([author('fresh')], 'fresh-cursor'))
        await flushPromises()
        expect(authorNames()).toEqual(['fresh'])
        expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
        await wrapper.get('.load-more-btn').trigger('click')
        await flushPromises()
        expect(listAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([
          null,
          null,
          null,
          'fresh-cursor',
        ])
        expect(authorNames()).toEqual(['fresh', 'next'])

        interrupted.resolve(page([author('stale')], 'stale-cursor'))
        await flushPromises()
        expect(authorNames()).toEqual(['fresh', 'next'])
        expect(wrapper.find('.load-more-btn').exists()).toBe(false)
      } finally {
        interrupted.resolve(page([author('stale')]))
        resumed.resolve(page([author('resumed')]))
        retried.resolve(page([author('fresh')]))
        wrapper.unmount()
      }
    }
  )

  it('keeps the first-page retry available while paging through cached authors', async () => {
    const pending = Promise.withResolvers<Page>()
    getAuthorsCache.mockResolvedValueOnce({
      data: [author('cached')],
      meta: { next_cursor: 'cached-cursor', has_more: true },
    })
    listAuthors
      .mockRejectedValueOnce(new ApiError('First page unavailable', 503))
      .mockResolvedValueOnce(page([author('second')], 'next-cursor'))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(page([author('fresh')]))
    const wrapper = render()
    await flushPromises()

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['cached', 'second'])
    expect(wrapper.get('.state-indicator--error').text()).toContain('First page unavailable')
    intersect(wrapper.get('.scroll-sentinel').element)
    await flushPromises()
    expect(listAuthors).toHaveBeenCalledTimes(2)

    await wrapper.get('.load-more-btn').trigger('click')
    const signal = listAuthors.mock.lastCall?.[1].signal as AbortSignal
    await wrapper.get('.state-indicator--error .state-indicator__actions button').trigger('click')
    await flushPromises()
    expect(signal.aborted).toBe(true)
    expect(listAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([
      null,
      'cached-cursor',
      'next-cursor',
      null,
    ])
    expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
    expect(visibleAuthors(wrapper)).toEqual(['fresh'])

    pending.resolve(page([author('stale')], 'stale-cursor'))
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['fresh'])
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
  })

  it.each(['snapshot', 'fallback'])(
    'refreshes a settled %s on return and retains its cards for manual retry',
    async (source) => {
      const preview = page([author(source)], source === 'snapshot' ? 'preview-cursor' : undefined)
      if (source === 'snapshot') getSnapshot.mockResolvedValueOnce(preview)
      else vi.mocked(getFallbackAuthors).mockReturnValueOnce(preview)
      isUnavailable.mockReturnValueOnce(true).mockReturnValueOnce(true)
      const retry = Promise.withResolvers<Page>()
      listAuthors
        .mockRejectedValueOnce(new Error('service unavailable'))
        .mockRejectedValueOnce(new Error('still unavailable'))
        .mockReturnValueOnce(retry.promise)
        .mockResolvedValueOnce(page([author('next')]))

      const active = ref(true)
      const wrapper = mount(
        defineComponent({
          setup: () => () =>
            h(KeepAlive, null, { default: () => (active.value ? h(AuthorsPage) : null) }),
        }),
        { global: { mocks: { $t: translate } } }
      )
      async function revisit() {
        active.value = false
        await flushPromises()
        active.value = true
        await flushPromises()
      }

      await flushPromises()
      expect(listAuthors).toHaveBeenCalledOnce()
      expect(visibleAuthors(wrapper)).toEqual([source])
      const status = wrapper.get('header [aria-live="polite"]')
      expect(status.text()).toBe('error.serviceUnavailable')
      const card = wrapper.get('.author-card').element
      await revisit()
      expect(listAuthors).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.author-card').element).toBe(card)
      expect(getSnapshot).toHaveBeenCalledOnce()
      expect(setAuthorsCache).not.toHaveBeenCalled()
      if (source === 'snapshot') intersect(wrapper.get('.scroll-sentinel').element)
      await flushPromises()
      expect(listAuthors).toHaveBeenCalledTimes(2)
      const button = wrapper.get<HTMLButtonElement>('.authors-retry')
      expect(button.text()).toContain('common.retry')
      button.element.click()
      button.element.click()
      await flushPromises()
      expect(listAuthors).toHaveBeenCalledTimes(3)
      expect(button.element.disabled).toBe(true)
      expect(status.text()).toBe('common.loading')
      expect(visibleAuthors(wrapper)).toEqual([source])
      retry.resolve(page([author('fresh')], 'fresh-cursor'))
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['fresh'])
      expect(wrapper.find('.authors-retry').exists()).toBe(false)
      expect(status.text()).toBe('authors.subtitle')
      await revisit()
      expect(listAuthors).toHaveBeenCalledTimes(3)
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(listAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([
        null,
        null,
        null,
        'fresh-cursor',
      ])
      expect(visibleAuthors(wrapper)).toEqual(['fresh', 'next'])
    }
  )

  it('ignores a stale snapshot when the kept-alive page reloads after reactivation', async () => {
    const staleSnapshot = Promise.withResolvers<Page>()
    const freshAuthors = page([author('fresh')])
    listAuthors
      .mockRejectedValueOnce(new Error('service unavailable'))
      .mockResolvedValueOnce(freshAuthors)
    vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
    getSnapshot.mockReturnValueOnce(staleSnapshot.promise)

    const isActive = ref(true)
    const host = defineComponent({
      setup: () => () =>
        h(KeepAlive, null, {
          default: () => (isActive.value ? h(AuthorsPage) : null),
        }),
    })
    const wrapper = mount(host, { global: { mocks: { $t: (key: string) => key } } })
    const authorNames = () => visibleAuthors(wrapper)

    try {
      await flushPromises()
      expect(getPublicSnapshot).toHaveBeenCalledOnce()

      isActive.value = false
      await flushPromises()
      isActive.value = true
      await flushPromises()
      expect(authorNames()).toEqual(['fresh'])

      staleSnapshot.resolve(page([author('stale')]))
      await flushPromises()

      expect(authorNames()).toEqual(['fresh'])
    } finally {
      wrapper.unmount()
    }
  })

  it('accepts a later live cursor that was only seen in the cached first page', async () => {
    getAuthorsCache.mockResolvedValueOnce({
      data: [author('cached')],
      meta: { next_cursor: 'cached-cursor', has_more: true },
    })
    listAuthors
      .mockResolvedValueOnce(page([author('first')], 'live-cursor'))
      .mockResolvedValueOnce(page([author('second')], 'cached-cursor'))
      .mockResolvedValueOnce(page([author('third')]))
    const wrapper = render()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(visibleAuthors(wrapper)).toEqual(['first', 'second'])
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(listAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([
      null,
      'live-cursor',
      'cached-cursor',
    ])
    expect(visibleAuthors(wrapper)).toEqual(['first', 'second', 'third'])
  })

  it('keeps the live cursor with its cards when deactivated during a cache write', async () => {
    const write = Promise.withResolvers<void>()
    setAuthorsCache.mockReturnValueOnce(write.promise)
    getAuthorsCache.mockResolvedValueOnce({
      data: [author('cached')],
      meta: { next_cursor: 'cached-cursor', has_more: true },
    })
    listAuthors
      .mockResolvedValueOnce(page([author('first')], 'live-cursor'))
      .mockResolvedValueOnce(page([author('second')]))
    const isActive = ref(true)
    const host = defineComponent({
      setup: () => () =>
        h(KeepAlive, null, {
          default: () => (isActive.value ? h(AuthorsPage) : null),
        }),
    })
    const wrapper = mount(host, { global: { mocks: { $t: (key: string) => key } } })
    try {
      await flushPromises()
      expect(visibleAuthors(wrapper)).toEqual(['first'])
      isActive.value = false
      await flushPromises()
      isActive.value = true
      await flushPromises()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(listAuthors.mock.lastCall?.[0].cursor).toBe('live-cursor')

      write.resolve()
      await flushPromises()
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
      expect(setSnapshot).toHaveBeenCalledOnce()
    } finally {
      write.resolve()
      wrapper.unmount()
    }
  })

  it.each(['response', 'snapshot'])(
    'resumes automatic paging without waiting for a discarded %s',
    async (phase) => {
      const stale = Promise.withResolvers<Page>()
      const write = Promise.withResolvers<void>()
      listAuthors
        .mockResolvedValueOnce(page([author('first')], 'after-first'))
        .mockReturnValueOnce(
          phase === 'response'
            ? stale.promise
            : Promise.resolve(page([author('second')], 'after-second'))
        )
        .mockResolvedValueOnce(page([author('last')]))
      if (phase === 'snapshot') {
        setSnapshot.mockResolvedValueOnce(undefined).mockReturnValueOnce(write.promise)
      }
      const active = ref(true)
      const host = defineComponent({
        setup: () => () =>
          h(KeepAlive, null, { default: () => (active.value ? h(AuthorsPage) : null) }),
      })
      const wrapper = mount(host, { global: { mocks: { $t: translate } } })
      try {
        await flushPromises()
        intersect(wrapper.get('.scroll-sentinel').element)
        await flushPromises()
        expect(listAuthors).toHaveBeenCalledTimes(2)
        const signal = listAuthors.mock.lastCall?.[1].signal as AbortSignal
        active.value = false
        await flushPromises()
        expect(signal.aborted).toBe(true)
        active.value = true
        await flushPromises()
        intersect(wrapper.get('.scroll-sentinel').element)
        await flushPromises()
        expect(listAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([
          null,
          'after-first',
          phase === 'response' ? 'after-first' : 'after-second',
        ])
        stale.resolve(page([author('discarded')], 'obsolete'))
        write.resolve()
        await flushPromises()
        expect(visibleAuthors(wrapper)).toEqual(
          phase === 'response' ? ['first', 'last'] : ['first', 'second', 'last']
        )
        expect(wrapper.find('.load-more-btn').exists()).toBe(false)
      } finally {
        stale.resolve(page([]))
        write.resolve()
      }
    }
  )

  it('continues from the matching saved page when the author directory is unavailable', async () => {
    const cursor = 'opaque+/=:%2B'
    getAuthorsCache.mockResolvedValueOnce({
      data: [author('first')],
      meta: { next_cursor: cursor, has_more: true },
    })
    listAuthors.mockRejectedValue(new Error('Service unavailable'))
    isUnavailable.mockReturnValue(true)
    getSnapshot.mockResolvedValueOnce(page([author('first', 'duplicate'), author('last')]))

    const wrapper = render()
    await flushPromises()
    const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()

    expect(getSnapshot.mock.calls).toEqual([['authors/list', { cursor, limit: 24 }]])
    expect(visibleAuthors(wrapper)).toEqual(['first', 'last'])
    expect(wrapper.get('.state-indicator--error').text()).toContain('common.retry')
    expect(wrapper.text()).toContain('authors.cachedPages')
    expect(wrapper.text()).toContain('common.noMoreItems')
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.findAll('.author-card')[1]?.element)
    expect(setSnapshot).not.toHaveBeenCalled()
  })

  it('offers a directory refresh after using a saved continuation with a live first page', async () => {
    listAuthors
      .mockResolvedValueOnce(page([author('first')], 'next'))
      .mockRejectedValueOnce(new Error('Service unavailable'))
      .mockResolvedValueOnce(page([author('fresh')]))
    isUnavailable.mockReturnValueOnce(true)
    getSnapshot.mockResolvedValueOnce(page([author('saved')]))

    const wrapper = render()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(visibleAuthors(wrapper)).toEqual(['first', 'saved'])
    expect(wrapper.text()).toContain('authors.cachedPages')
    await wrapper.get('.authors-retry').trigger('click')
    await flushPromises()

    expect(listAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([null, 'next', null])
    expect(visibleAuthors(wrapper)).toEqual(['fresh'])
    expect(wrapper.text()).not.toContain('authors.cachedPages')
    expect(wrapper.find('.authors-retry').exists()).toBe(false)
  })

  it.each([undefined, page([author('invalid')], 'next')])(
    'retries the same cursor if the service is unavailable without a usable saved page',
    async (cached) => {
      listAuthors
        .mockResolvedValueOnce(page([author('first')], 'next'))
        .mockRejectedValueOnce(new Error('Service unavailable'))
        .mockResolvedValueOnce(page([author('last')]))
      isUnavailable.mockReturnValueOnce(true)
      getSnapshot.mockResolvedValueOnce(cached)

      const wrapper = render()
      await flushPromises()
      const button = wrapper.get('.load-more-btn')
      await button.trigger('click')
      await flushPromises()

      expect(getSnapshot).toHaveBeenCalledWith('authors/list', { cursor: 'next', limit: 24 })
      expect(visibleAuthors(wrapper)).toEqual(['first'])
      expect(button.text()).toBe('common.retry')
      expect(wrapper.text()).not.toContain('authors.cachedPages')
      await button.trigger('click')
      await flushPromises()
      expect(listAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([
        null,
        'next',
        'next',
      ])
      expect(visibleAuthors(wrapper)).toEqual(['first', 'last'])
    }
  )

  it('keeps existing cards and a visible retry for the same cursor after an append fails', async () => {
    const cursor = 'opaque+/=:%2B'
    const pending = Promise.withResolvers<Page>()
    listAuthors
      .mockResolvedValueOnce(page([author('first')], cursor))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(page([author('first', 'repeated'), author('second')]))
    const wrapper = render()
    await flushPromises()

    const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
    const visibleCard = wrapper.get('.author-card').element
    button.element.focus()
    await button.trigger('click')
    expect(button.element.disabled).toBe(false)
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(button.attributes('aria-busy')).toBe('true')
    await button.trigger('click')
    expect(listAuthors).toHaveBeenCalledTimes(2)
    pending.reject(new Error('Next page unavailable'))
    await flushPromises()

    expect(visibleAuthors(wrapper)).toEqual(['first'])
    expect(wrapper.get('[role="status"]').text()).toContain('journal.browse.moreRetryHint')
    expect(wrapper.get('.load-more-btn').element).toBe(button.element)
    expect(document.activeElement).toBe(button.element)
    expect(button.attributes('aria-disabled')).toBeUndefined()
    expect(button.text()).toBe('common.retry')
    expect(wrapper.text()).not.toContain('common.scrollToLoad')

    await button.trigger('click')
    await flushPromises()
    expect(listAuthors.mock.calls.map(([params]) => params)).toEqual([
      { cursor: null, limit: 24 },
      { cursor, limit: 24 },
      { cursor, limit: 24 },
    ])
    expect(visibleAuthors(wrapper)).toEqual(['first', 'second'])
    expect(wrapper.get('.author-card').element).toBe(visibleCard)
    expect(document.activeElement).toBe(wrapper.findAll('.author-card')[1]?.element)
    expect(wrapper.text()).not.toContain('journal.browse.moreRetryHint')
  })

  it.each(['more', undefined])(
    'focuses the first new author after a manual page (next: %s)',
    async (cursor) => {
      listAuthors
        .mockResolvedValueOnce(page([author('first')], 'start'))
        .mockResolvedValueOnce(page([author('first'), author('new'), author('last')], cursor))
      const wrapper = render()
      await flushPromises()
      const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
      button.element.focus()
      await button.trigger('click')
      await flushPromises()

      expect(visibleAuthors(wrapper)).toEqual(['first', 'new', 'last'])
      expect(document.activeElement).toBe(wrapper.findAll('.author-card')[1]?.element)
      expect(wrapper.find('.load-more-btn').exists()).toBe(Boolean(cursor))
    }
  )

  it('keeps an empty directory page retryable until the last cursor is exhausted', async () => {
    listAuthors
      .mockResolvedValueOnce(page([], 'next'))
      .mockRejectedValueOnce(new Error('Next page unavailable'))
      .mockResolvedValueOnce(page([]))
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('.state-indicator--empty').exists()).toBe(false)

    const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(button.text()).toBe('common.retry')
    expect(wrapper.find('.state-indicator--empty').exists()).toBe(false)
    await button.trigger('click')
    await flushPromises()

    expect(listAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([null, 'next', 'next'])
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('common.noMoreItems')
    const notice = wrapper.get('[role="status"]')
    expect(notice.get('.state-indicator--empty').text()).toContain('common.noResults')
    expect(document.activeElement).toBe(notice.element)
  })

  it('focuses the completion notice when the last page adds no authors', async () => {
    listAuthors
      .mockResolvedValueOnce(page([author('only')], 'next'))
      .mockResolvedValueOnce(page([author('only')]))
    const wrapper = render()
    await flushPromises()
    const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()

    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    const notice = wrapper.get('[role="status"]')
    expect(notice.text()).toBe('common.noMoreItems')
    expect(document.activeElement).toBe(notice.element)
  })

  it.each(['automatic', 'moved', 'blurred'])(
    'does not redirect focus after %s pagination',
    async (mode) => {
      const pending = Promise.withResolvers<Page>()
      listAuthors
        .mockResolvedValueOnce(page([author('first')], 'next'))
        .mockReturnValueOnce(pending.promise)
      const wrapper = render()
      await flushPromises()
      const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
      button.element.focus()
      if (mode === 'automatic') intersect(wrapper.get('.scroll-sentinel').element)
      else await button.trigger('click')
      if (mode === 'moved') wrapper.get<HTMLButtonElement>('.author-card').element.focus()
      if (mode === 'blurred') button.element.blur()
      const focused = document.activeElement
      pending.resolve(page([author('new')], 'more'))
      await flushPromises()

      expect(visibleAuthors(wrapper)).toEqual(['first', 'new'])
      expect(document.activeElement).toBe(focused)
    }
  )

  it('does not retry an unsuccessful automatic request just because the sentinel is still visible', async () => {
    listAuthors
      .mockResolvedValueOnce(page([author('first')], 'first-cursor'))
      .mockRejectedValueOnce(new Error('Next page unavailable'))
    const wrapper = render()
    await flushPromises()

    const sentinel = wrapper.get('.scroll-sentinel').element
    intersect(sentinel)
    await flushPromises()
    expect(listAuthors).toHaveBeenCalledTimes(2)
    intersect(sentinel)
    await flushPromises()
    expect(listAuthors).toHaveBeenCalledTimes(2)
  })

  it.each([null, '   ', 'second-cursor', 'first-cursor'])(
    'retains the last good page on an invalid continuation cursor (%j)',
    async (nextCursor) => {
      listAuthors
        .mockResolvedValueOnce(page([author('first')], 'first-cursor'))
        .mockResolvedValueOnce(page([author('second')], 'second-cursor'))
        .mockResolvedValueOnce({
          items: [author('invalid')],
          next_cursor: nextCursor,
          has_more: true,
        })
        .mockResolvedValueOnce(page([author('third')]))
      const wrapper = render()
      await flushPromises()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()

      expect(visibleAuthors(wrapper)).toEqual(['first', 'second'])
      const retry = wrapper.get('.load-more-btn')
      expect(retry.text()).toBe('common.retry')
      await retry.trigger('click')
      await flushPromises()
      expect(listAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([
        null,
        'first-cursor',
        'second-cursor',
        'second-cursor',
      ])
      expect(visibleAuthors(wrapper)).toEqual(['first', 'second', 'third'])
    }
  )
})
