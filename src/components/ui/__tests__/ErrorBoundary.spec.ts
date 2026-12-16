import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ErrorBoundary from '../ErrorBoundary.vue'

let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.restoreAllMocks()
})

async function mountBoundary() {
  const attempt = vi.fn()
  let broken = true
  const BrokenPage = defineComponent({
    setup() {
      attempt()
      if (broken) throw new Error('Synthetic page failure')
      return () => h('p', 'Recovered page')
    },
    render: () => null,
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<h1>Home page</h1>' } },
      { path: '/broken', component: BrokenPage },
      { path: '/healthy', component: { template: '<h1>Healthy page</h1>' } },
    ],
  })
  await router.push('/broken')
  await router.isReady()
  wrapper = mount(
    defineComponent({
      setup: () => () => h(ErrorBoundary, { logError: false }, () => h(RouterView)),
    }),
    {
      global: {
        plugins: [
          router,
          createI18n({
            legacy: false,
            locale: 'en',
            messages: {
              en: {
                error: {
                  componentError: 'Page failed',
                  copyReport: 'Copy report',
                  technicalDetails: 'Details',
                },
                common: { retry: 'Retry' },
                nav: { home: 'Home' },
              },
            },
          }),
        ],
        stubs: { AnimatedIcon: true, Button: { template: '<button><slot /></button>' } },
      },
    }
  )
  await flushPromises()
  expect(wrapper.get('.error-message').text()).toBe('Synthetic page failure')
  expect(attempt).toHaveBeenCalledOnce()
  return {
    router,
    view: wrapper,
    attempt,
    recover: () => {
      broken = false
    },
  }
}

describe('ErrorBoundary navigation recovery', () => {
  it('renders a healthy route after leaving a failed page through navigation', async () => {
    const { router, view, attempt } = await mountBoundary()
    await router.push('/healthy')
    await flushPromises()
    expect(view.find('.error-boundary').exists()).toBe(false)
    expect(view.get('h1').text()).toBe('Healthy page')
    expect(attempt).toHaveBeenCalledOnce()
  })

  it('allows a changed query to load the page again', async () => {
    const { router, view, attempt, recover } = await mountBoundary()
    recover()
    await router.push('/broken?view=other')
    await flushPromises()
    expect(view.find('.error-boundary').exists()).toBe(false)
    expect(view.text()).toBe('Recovered page')
    expect(attempt).toHaveBeenCalledTimes(2)
  })

  it('keeps the fallback visible when the next navigation also fails to render', async () => {
    const { router, view, attempt } = await mountBoundary()
    await router.push('/broken?attempt=2')
    await flushPromises()
    expect(view.get('.error-message').text()).toBe('Synthetic page failure')
    expect(view.findComponent(ErrorBoundary).emitted('error')).toHaveLength(2)
    expect(attempt).toHaveBeenCalledTimes(2)
  })

  it.each([true, false])('waits for home navigation to settle with allowed=%s', async (allowed) => {
    const { router, view, attempt } = await mountBoundary()
    const decision = Promise.withResolvers<boolean>()
    router.beforeEach(() => decision.promise)
    try {
      await view.get('.error-actions button:last-child').trigger('click')
      await flushPromises()
      expect(view.find('.error-boundary').exists()).toBe(true)
      expect(attempt).toHaveBeenCalledOnce()
    } finally {
      decision.resolve(allowed)
      await flushPromises()
    }
    expect(router.currentRoute.value.path).toBe(allowed ? '/' : '/broken')
    expect(view.find('.error-boundary').exists()).toBe(!allowed)
    expect(view.text()).toContain(allowed ? 'Home page' : 'Synthetic page failure')
    expect(attempt).toHaveBeenCalledOnce()
  })

  it('continues to emit an explicit retry and remount the current page', async () => {
    const { view, attempt, recover } = await mountBoundary()
    recover()
    await view.get('.error-actions button:first-child').trigger('click')
    await flushPromises()
    expect(view.findComponent(ErrorBoundary).emitted('retry')).toEqual([[]])
    expect(view.find('.error-boundary').exists()).toBe(false)
    expect(view.text()).toBe('Recovered page')
    expect(attempt).toHaveBeenCalledTimes(2)
  })
})
