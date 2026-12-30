import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AuthorsPage from '../../AuthorsPage.vue'

const mocks = vi.hoisted(() => ({
  listAuthors: vi.fn(),
  getList: vi.fn(),
  setList: vi.fn(),
  getSnapshot: vi.fn(),
  setSnapshot: vi.fn(),
  toastError: vi.fn(),
  eventError: vi.fn(),
}))

vi.mock('@/api', () => ({
  authorService: { listAuthors: mocks.listAuthors },
  ApiError: class extends Error {},
}))
vi.mock('@/stores', () => ({ useToastStore: () => ({ error: mocks.toastError }) }))
vi.mock('@/utils/cache', () => ({
  authorCache: { getList: mocks.getList, setList: mocks.setList },
  getPublicSnapshot: mocks.getSnapshot,
  setPublicSnapshot: mocks.setSnapshot,
}))
vi.mock('@/utils/modernAPIs', () => ({ shouldPrefetch: () => false }))
vi.mock('@/fallbacks/authorsFallback', () => ({
  getFallbackAuthors: vi.fn(() => ({ items: [], next_cursor: null, has_more: false })),
}))
vi.mock('@/fallbacks/publicPageFallback', () => ({ isServiceUnavailableError: () => false }))
vi.mock('@/components/business/PublicAuthorAvatar.vue', () => ({
  default: { template: '<span />' },
}))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span />' },
}))

let wrapper: VueWrapper | undefined

beforeEach(() => {
  vi.resetAllMocks()
  mocks.getList.mockResolvedValue(null)
  mocks.setList.mockResolvedValue(undefined)
  mocks.setSnapshot.mockResolvedValue(undefined)
  mocks.listAuthors.mockResolvedValue({
    items: [{ id: 'author-1', username: 'reader', display_name: 'Reader', platform: 'youtube' }],
    next_cursor: null,
    has_more: false,
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})

const destinations = [
  {
    name: 'author',
    selector: '.author-card',
    route: '/author/:id',
    path: '/author/author-1',
    heading: 'Author page',
  },
  {
    name: 'explore',
    selector: '.authors-hero button',
    route: '/explore',
    path: '/explore',
    heading: 'Explore page',
  },
] as const

async function mountPage(destination: (typeof destinations)[number]) {
  let unavailable = false
  let pendingModule: Promise<{ template: string }> | undefined
  const loadDestination = vi.fn(async () => {
    if (pendingModule) return pendingModule
    if (unavailable) throw new Error(`${destination.name} module unavailable`)
    return { template: `<h1>${destination.heading}</h1>` }
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/authors', component: AuthorsPage },
      { path: destination.route, component: loadDestination },
    ],
  })
  router.onError(() => {})
  await router.push('/authors')
  await router.isReady()
  wrapper = mount(RouterView, {
    global: {
      config: { errorHandler: mocks.eventError },
      plugins: [
        router,
        createI18n({
          legacy: false,
          locale: 'en',
          messages: {
            en: {
              common: {
                error: 'Error',
                noResults: 'No results',
                loading: 'Loading',
                notFound: 'Not found',
                success: 'Success',
              },
              error: { serviceUnavailable: 'Service unavailable' },
              nav: { authors: 'Authors', explore: 'Explore' },
              authors: { subtitle: 'Browse authors' },
              toast: { actionFailed: 'Action failed' },
            },
          },
        }),
      ],
      stubs: { Skeleton: true },
    },
  })
  await flushPromises()
  expect(wrapper.get('.author-name').text()).toBe('Reader')
  return {
    router,
    view: wrapper,
    loadDestination,
    setUnavailable(value: boolean) {
      unavailable = value
    },
    setPendingModule(value: Promise<{ template: string }>) {
      pendingModule = value
    },
  }
}

describe('AuthorsPage navigation', () => {
  it.each(destinations)('opens the $name page from its visible control', async (destination) => {
    const { router, view, loadDestination } = await mountPage(destination)
    await view.get(destination.selector).trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe(destination.path)
    expect(view.get('h1').text()).toBe(destination.heading)
    expect(loadDestination).toHaveBeenCalledOnce()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.eventError).not.toHaveBeenCalled()
  })

  it.each(destinations)(
    'reports a failed $name module and lets the user retry',
    async (destination) => {
      const { router, view, loadDestination, setUnavailable } = await mountPage(destination)
      setUnavailable(true)
      await view.get(destination.selector).trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.path).toBe('/authors')
      expect(view.get('.author-name').text()).toBe('Reader')
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('Action failed', undefined, {
        title: 'Authors',
      })
      expect(mocks.eventError).not.toHaveBeenCalled()

      setUnavailable(false)
      await view.get(destination.selector).trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.path).toBe(destination.path)
      expect(view.get('h1').text()).toBe(destination.heading)
      expect(loadDestination).toHaveBeenCalledTimes(2)
      expect(mocks.toastError).toHaveBeenCalledOnce()
      expect(mocks.eventError).not.toHaveBeenCalled()
    }
  )

  it('ignores a late module failure after the authors query changes on the same page', async () => {
    const { router, view, loadDestination, setPendingModule } = await mountPage(destinations[0])
    const pending = Promise.withResolvers<{ template: string }>()
    setPendingModule(pending.promise)
    try {
      const sourcePage = view.getComponent(AuthorsPage).vm.$
      await view.get('.author-card').trigger('click')
      await flushPromises()
      expect(loadDestination).toHaveBeenCalledOnce()
      await router.push('/authors?page=2')
      await flushPromises()
      expect(view.getComponent(AuthorsPage).vm.$).toBe(sourcePage)

      pending.reject(new Error('Old author module unavailable'))
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/authors?page=2')
      expect(view.get('.author-name').text()).toBe('Reader')
      expect(mocks.toastError).not.toHaveBeenCalled()
      expect(mocks.eventError).not.toHaveBeenCalled()
    } finally {
      pending.resolve({ template: '<h1>Author page</h1>' })
    }
  })
})
