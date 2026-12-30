import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthorListItem, CursorCollectionResponse } from '@/api'
import AuthorsPage from '@/views/AuthorsPage.vue'

const { listAuthors } = vi.hoisted(() => ({ listAuthors: vi.fn() }))
vi.mock('@/api', () => ({ authorService: { listAuthors }, ApiError: Error }))
vi.mock('@/utils/cache', () => ({
  authorCache: { getList: async () => null, setList: async () => undefined },
  getPublicSnapshot: async () => null,
  setPublicSnapshot: async () => undefined,
}))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ fullPath: '/authors' }),
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock('@/fallbacks/authorsFallback', () => ({ getFallbackAuthors: vi.fn() }))
vi.mock('@/components/appearance', () => ({
  PageHeroShell: { template: '<header><slot name="heading" /><slot name="actions" /></header>' },
  ControlButton: { template: '<button><slot /></button>' },
}))
vi.mock('@/components/business/AuthorCard.vue', () => ({
  default: { props: ['author'], template: '<button>{{ author.username }}</button>' },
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

let intersections: Map<Element, () => void>

enableAutoUnmount(afterEach)
let pinia: ReturnType<typeof createPinia>
beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  listAuthors.mockReset().mockRejectedValue(new Error('Unexpected author page request'))
  intersections = new Map()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(element: Element) {
        intersections.set(element, () =>
          this.callback(
            [{ target: element, isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver
          )
        )
      }
      unobserve(element: Element) {
        intersections.delete(element)
      }
      takeRecords(): IntersectionObserverEntry[] {
        return []
      }
      disconnect() {
        intersections.clear()
      }
    }
  )
})
afterEach(() => vi.unstubAllGlobals())

const render = () =>
  mount(AuthorsPage, { attachTo: document.body, global: { mocks: { $t: (key: string) => key } } })

const visibleAuthors = (wrapper: ReturnType<typeof render>) =>
  wrapper.findAll('.authors-grid button').map((card) => card.text())

describe('Author directory pagination', () => {
  it('supports manual pagination and retry without IntersectionObserver', async () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    const onError = vi.fn()
    listAuthors
      .mockResolvedValueOnce(page([author('first')], 'A'))
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValueOnce(page([author('last')]))
    const wrapper = mount(AuthorsPage, {
      global: { mocks: { $t: (key: string) => key }, config: { errorHandler: onError } },
    })
    await flushPromises()
    expect(onError).not.toHaveBeenCalled()
    expect(visibleAuthors(wrapper)).toEqual(['first'])
    expect(wrapper.text()).not.toContain('common.scrollToLoad')

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(onError).not.toHaveBeenCalled()
    expect(listAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([null, 'A', 'A'])
    expect(visibleAuthors(wrapper)).toEqual(['first', 'last'])
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
  })

  it('deduplicates the first nonempty page after an empty initial page', async () => {
    listAuthors
      .mockResolvedValueOnce(page([], 'A'))
      .mockResolvedValueOnce(page([author('first'), author('first', 'duplicate'), author('last')]))
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('.state-indicator--empty').exists()).toBe(false)
    const more = wrapper.get<HTMLButtonElement>('.load-more-btn')
    more.element.focus()
    await more.trigger('click')
    await flushPromises()

    expect(visibleAuthors(wrapper)).toEqual(['first', 'last'])
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('section[aria-label="nav.authors"]').element)
  })

  it('shows the empty state only when there are no more pages', async () => {
    listAuthors.mockResolvedValueOnce(page([], 'A')).mockResolvedValueOnce(page([]))
    const wrapper = render()
    await flushPromises()
    const more = wrapper.get<HTMLButtonElement>('.load-more-btn')
    more.element.focus()
    await more.trigger('click')
    await flushPromises()

    expect(wrapper.find('.state-indicator--empty').exists()).toBe(true)
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.state-indicator--empty').element)
  })

  it('keeps existing cards and a visible retry for the same cursor after an append fails', async () => {
    const cursor = 'opaque+/=:%2B'
    const pending = Promise.withResolvers<Page>()
    const first = author('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10', 'first')
    const second = author('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a11', 'second')
    listAuthors
      .mockResolvedValueOnce(page([first], cursor))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(page([{ ...first, username: 'repeated' }, author('disabled'), second]))
    const wrapper = render()
    await flushPromises()

    const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
    const visibleCard = wrapper.get('.authors-grid button').element
    button.element.focus()
    await button.trigger('click')
    expect(document.activeElement).toBe(button.element)
    pending.reject(new Error('Next page unavailable'))
    await flushPromises()

    expect(visibleAuthors(wrapper)).toEqual(['first'])
    expect(wrapper.get('[role="status"]').text()).toContain('journal.browse.moreRetryHint')
    expect(wrapper.get('.load-more-btn').element).toBe(button.element)
    expect(document.activeElement).toBe(button.element)
    expect(button.text()).toBe('common.retry')
    expect(wrapper.text()).not.toContain('common.scrollToLoad')

    await button.trigger('click')
    await flushPromises()
    expect(listAuthors.mock.calls.map(([params]) => params)).toEqual([
      { cursor: null, limit: 24 },
      { cursor, limit: 24 },
      { cursor, limit: 24 },
    ])
    expect(visibleAuthors(wrapper)).toEqual(['first', 'disabled', 'second'])
    expect(wrapper.get('.authors-grid button').element).toBe(visibleCard)
    expect(document.activeElement).toBe(wrapper.findAll('.authors-grid button')[2]?.element)
    expect(wrapper.text()).not.toContain('journal.browse.moreRetryHint')
  })

  it.each(['manual', 'automatic'])(
    'does not take focus from another control on %s completion',
    async (mode) => {
      const pending = Promise.withResolvers<Page>()
      listAuthors.mockResolvedValueOnce(page([], 'A')).mockReturnValueOnce(pending.promise)
      const wrapper = render()
      await flushPromises()
      const other = wrapper.get<HTMLButtonElement>('header button')
      if (mode === 'manual') {
        const more = wrapper.get<HTMLButtonElement>('.load-more-btn')
        more.element.focus()
        await more.trigger('click')
      } else {
        intersections.get(wrapper.get('.scroll-sentinel').element)?.()
      }
      other.element.focus()
      pending.resolve(page([author('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a12', 'last')]))
      await flushPromises()

      expect(visibleAuthors(wrapper)).toEqual(['last'])
      expect(document.activeElement).toBe(other.element)
    }
  )

  it('does not retry an unsuccessful automatic request just because the sentinel is still visible', async () => {
    listAuthors
      .mockResolvedValueOnce(page([author('first')], 'first-cursor'))
      .mockRejectedValueOnce(new Error('Next page unavailable'))
    const wrapper = render()
    await flushPromises()

    const sentinel = wrapper.get('.scroll-sentinel').element
    const intersect = intersections.get(sentinel)
    if (!intersect) throw new Error('Expected the author list sentinel to be observed')
    intersect()
    await flushPromises()
    expect(listAuthors).toHaveBeenCalledTimes(2)
    expect(intersections.has(sentinel)).toBe(false)
    intersect()
    await flushPromises()
    expect(listAuthors).toHaveBeenCalledTimes(2)
  })

  it.each([null, '', '   '])(
    'keeps the first cards and retries from the start when the initial cursor is %j',
    async (nextCursor) => {
      listAuthors
        .mockResolvedValueOnce({ items: [author('old')], next_cursor: nextCursor, has_more: true })
        .mockRejectedValueOnce(new Error('Service Unavailable'))
        .mockResolvedValueOnce(page([author('new')], 'A'))
        .mockResolvedValueOnce(page([author('last')]))
      const wrapper = render()
      await flushPromises()

      for (let attempt = 0; attempt < 2; attempt++) {
        expect(visibleAuthors(wrapper)).toEqual(['old'])
        expect(intersections.size).toBe(0)
        const retry = wrapper.get('.load-more-btn')
        expect(retry.text()).toBe('common.retry')
        await retry.trigger('click')
        await flushPromises()
      }

      expect(visibleAuthors(wrapper)).toEqual(['new'])
      expect(wrapper.text()).not.toContain('journal.browse.moreRetryHint')
      expect(intersections.has(wrapper.get('.scroll-sentinel').element)).toBe(true)
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(listAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([
        null,
        null,
        null,
        'A',
      ])
      expect(visibleAuthors(wrapper)).toEqual(['new', 'last'])
    }
  )

  it('offers manual retry instead of an empty state when the first cursor is missing', async () => {
    listAuthors
      .mockResolvedValueOnce({ items: [], has_more: true })
      .mockResolvedValueOnce(page([author('first')]))
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('.state-indicator').exists()).toBe(false)
    expect(intersections.size).toBe(0)
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(listAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([null, null])
    expect(visibleAuthors(wrapper)).toEqual(['first'])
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

afterEach(() => disposePinia(pinia))
