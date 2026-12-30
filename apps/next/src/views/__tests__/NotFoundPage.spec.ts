import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import NotFoundPage from '../NotFoundPage.vue'

const { toastError, eventError } = vi.hoisted(() => ({
  toastError: vi.fn(),
  eventError: vi.fn(),
}))
vi.mock('@/stores', () => ({ useToastStore: () => ({ error: toastError }) }))

let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.clearAllMocks()
})

async function mountPage() {
  let homeUnavailable = false
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/',
        component: async () => {
          if (homeUnavailable) throw new Error('Home module unavailable')
          return { template: '<h1>Home page</h1>' }
        },
      },
      { path: '/:pathMatch(.*)*', component: NotFoundPage },
    ],
  })
  router.onError(() => {})
  await router.push('/missing-page')
  await router.isReady()
  wrapper = mount(RouterView, {
    global: {
      config: { errorHandler: eventError },
      plugins: [
        router,
        createI18n({
          legacy: false,
          locale: 'en',
          messages: {
            en: {
              error: {
                notFound: 'Page not found',
                notFoundMessage: 'This page could not be found.',
                goHome: 'Back to home',
              },
              toast: { actionFailed: 'Action failed' },
            },
          },
        }),
      ],
      stubs: { AnimatedIcon: true },
    },
  })
  await flushPromises()
  return {
    router,
    view: wrapper,
    setHomeUnavailable: (value: boolean) => {
      homeUnavailable = value
    },
  }
}

describe('NotFoundPage home navigation', () => {
  it('opens the home page from an unknown route', async () => {
    const { router, view } = await mountPage()
    await view.get('button').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/')
    expect(view.get('h1').text()).toBe('Home page')
    expect(toastError).not.toHaveBeenCalled()
    expect(eventError).not.toHaveBeenCalled()
  })

  it('reports a failed home import and lets the user retry', async () => {
    const { router, view, setHomeUnavailable } = await mountPage()
    setHomeUnavailable(true)
    await view.get('button').trigger('click')
    await flushPromises()

    expect(toastError).toHaveBeenCalledExactlyOnceWith('Action failed', undefined, {
      title: 'Back to home',
    })
    expect(eventError).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/missing-page')
    expect(view.get('h1').text()).toBe('404')

    setHomeUnavailable(false)
    await view.get('button').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
    expect(view.get('h1').text()).toBe('Home page')
    expect(toastError).toHaveBeenCalledOnce()
  })

  it('keeps the page usable when a navigation guard cancels going home', async () => {
    const { router, view } = await mountPage()
    router.beforeEach(() => false)
    await view.get('button').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/missing-page')
    expect(view.get('button').text()).toBe('Back to home')
    expect(toastError).not.toHaveBeenCalled()
    expect(eventError).not.toHaveBeenCalled()
  })

  it.each(['route', 'unmount'])(
    'ignores a late navigation error after %s changes',
    async (change) => {
      const { router, view } = await mountPage()
      const pending = Promise.withResolvers<boolean>()
      router.beforeEach((to) => {
        if (to.path === '/') return pending.promise
        return true
      })
      try {
        await view.get('button').trigger('click')
        await flushPromises()
        if (change === 'route') await router.push('/another-missing-page')
        if (change === 'unmount') {
          view.unmount()
          wrapper = undefined
        }
        pending.reject(new Error('Old navigation failed'))
        await flushPromises()

        expect(toastError).not.toHaveBeenCalled()
        expect(eventError).not.toHaveBeenCalled()
      } finally {
        pending.resolve(true)
      }
    }
  )
})
