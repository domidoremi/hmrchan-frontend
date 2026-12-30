import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, reactive } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ErrorBoundary from '../ErrorBoundary.vue'
import { copyToClipboard } from '@/utils/modernAPIs'

vi.mock('@/utils/modernAPIs', () => ({ copyToClipboard: vi.fn() }))
const { toastError, eventError } = vi.hoisted(() => ({
  toastError: vi.fn(),
  eventError: vi.fn(),
}))
vi.mock('@/stores', () => ({ useToastStore: () => ({ error: toastError }) }))

let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

async function mountBoundary(
  failure: { value: unknown; message: string } = {
    value: new Error('Synthetic page failure'),
    message: 'Synthetic page failure',
  },
  onError?: (error: Error, info: string) => void,
  initialPath = '/broken'
) {
  const attempt = vi.fn()
  const boundaryProps = reactive({ fallbackMessage: '' })
  let broken = true
  const BrokenPage = defineComponent({
    setup() {
      attempt()
      if (broken) throw failure.value
      return () => h('p', 'Recovered page')
    },
    render: () => null,
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/',
        component: initialPath === '/' ? BrokenPage : { template: '<h1>Home page</h1>' },
      },
      { path: '/broken', component: BrokenPage },
      { path: '/healthy', component: { template: '<h1>Healthy page</h1>' } },
    ],
  })
  await router.push(initialPath)
  await router.isReady()
  wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(
          ErrorBoundary,
          { ...boundaryProps, logError: false, ...(onError ? { onError } : {}) },
          () => h(RouterView)
        ),
    }),
    {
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
                  componentError: 'Page failed',
                  copyReport: 'Copy report',
                  copySuccess: 'Copied report',
                  copyFailed: 'Copy failed',
                  technicalDetails: 'Details',
                },
                common: { retry: 'Retry', error: 'Something went wrong' },
                nav: { home: 'Home' },
                toast: { actionFailed: 'Action failed' },
              },
              'zh-CN': {
                error: {
                  componentError: '页面出错',
                  copyReport: '复制报告',
                  copySuccess: '已复制',
                  copyFailed: '复制失败',
                  technicalDetails: '详细信息',
                },
                common: { retry: '重试', error: '发生错误' },
                nav: { home: '首页' },
              },
            },
          }),
        ],
        stubs: { AnimatedIcon: true, Button: { template: '<button><slot /></button>' } },
      },
    }
  )
  await flushPromises()
  expect(wrapper.get('.error-message').text()).toBe(failure.message)
  expect(attempt).toHaveBeenCalledOnce()
  return {
    router,
    view: wrapper,
    attempt,
    boundaryProps,
    recover: () => {
      broken = false
    },
  }
}

describe('ErrorBoundary navigation recovery', () => {
  it('updates localized and explicit fallbacks after capture', async () => {
    const { view, boundaryProps } = await mountBoundary({
      value: null,
      message: 'Something went wrong',
    })
    expect(view.get('[role="alert"]').text()).toBe('Something went wrong')
    view.vm.$i18n.locale = 'zh-CN'
    await flushPromises()
    expect(view.get('[role="alert"]').text()).toBe('发生错误')
    boundaryProps.fallbackMessage = 'Custom recovery message'
    await flushPromises()
    expect(view.get('[role="alert"]').text()).toBe('Custom recovery message')
  })

  it('retries the current home page when Home is selected from a failed home boundary', async () => {
    const { view, recover, attempt } = await mountBoundary(undefined, undefined, '/')
    recover()
    await view.get('.error-actions button:last-child').trigger('click')
    await flushPromises()
    expect(view.find('.error-boundary').exists()).toBe(false)
    expect(view.text()).toBe('Recovered page')
    expect(attempt).toHaveBeenCalledTimes(2)
  })
  it.each([
    { value: null, message: 'Something went wrong' },
    { value: undefined, message: 'Something went wrong' },
    { value: 'Plain thrown failure', message: 'Plain thrown failure' },
    { value: 42, message: 'Something went wrong' },
    { value: { message: 'Object failure' }, message: 'Object failure' },
    { value: { message: 42 }, message: 'Something went wrong' },
  ])('recovers after a child throws $value', async (failure) => {
    const { view, recover } = await mountBoundary(failure)

    expect(view.findComponent(ErrorBoundary).emitted('error')?.[0]).toEqual([
      expect.any(Error),
      expect.any(String),
    ])
    expect(eventError).not.toHaveBeenCalled()

    recover()
    await view.get('.error-actions button:first-child').trigger('click')
    await flushPromises()

    expect(view.find('.error-boundary').exists()).toBe(false)
    expect(view.text()).toBe('Recovered page')
  })

  it('reports the original Error once through the error listener', async () => {
    const error = new Error('Original child failure')
    const onError = vi.fn()
    const { view } = await mountBoundary(
      { value: error, message: 'Original child failure' },
      onError
    )

    expect(onError).toHaveBeenCalledExactlyOnceWith(error, expect.any(String))
    expect(view.findComponent(ErrorBoundary).emitted('error')).toEqual([
      [error, expect.any(String)],
    ])
    expect(eventError).not.toHaveBeenCalled()
  })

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

  it('reports a rejected home navigation and preserves the recovery actions', async () => {
    const { router, view } = await mountBoundary()
    router.onError(() => {})
    router.beforeEach(() => {
      throw new Error('Home module unavailable')
    })

    await view.get('.error-actions button:last-child').trigger('click')
    await flushPromises()

    expect(toastError).toHaveBeenCalledExactlyOnceWith('Action failed', undefined, {
      title: 'Home',
    })
    expect(eventError).not.toHaveBeenCalled()
    expect(view.get('.error-message').text()).toBe('Synthetic page failure')
    expect(view.findAll('.error-actions button')).toHaveLength(3)
    expect(router.currentRoute.value.path).toBe('/broken')
  })

  it.each(['route', 'retry', 'unmount', 'newer navigation'])(
    'ignores a rejected home navigation after %s changes',
    async (change) => {
      const { router, view, recover } = await mountBoundary()
      const pending = Promise.withResolvers<void>()
      const push = router.push.bind(router)
      vi.spyOn(router, 'push').mockReturnValueOnce(pending.promise)
      try {
        await view.get('.error-actions button:last-child').trigger('click')
        if (change === 'route') await push('/healthy')
        if (change === 'retry') {
          recover()
          await view.get('.error-actions button:first-child').trigger('click')
        }
        if (change === 'unmount') {
          view.unmount()
          wrapper = undefined
        }
        if (change === 'newer navigation') {
          await view.get('.error-actions button:last-child').trigger('click')
        }
        await flushPromises()
        pending.reject(new Error('Old home navigation failed'))
        await flushPromises()
        expect(toastError).not.toHaveBeenCalled()
        expect(eventError).not.toHaveBeenCalled()
      } finally {
        pending.resolve()
      }
    }
  )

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

  it.each([true, false])(
    'ignores an old copy result after another page fails (copied=%s)',
    async (copied) => {
      const copying = Promise.withResolvers<boolean>()
      vi.mocked(copyToClipboard).mockReturnValueOnce(copying.promise)
      const { router, view } = await mountBoundary()
      await view.get('.error-actions button:nth-child(2)').trigger('click')
      await router.push('/broken?attempt=2')
      await flushPromises()

      copying.resolve(copied)
      await flushPromises()

      expect(view.get('.error-actions button:nth-child(2)').text()).toBe('Copy report')
    }
  )

  it.each(['route', 'retry', 'unmount', 'new error', 'newer copy'])(
    'does not run a late fallback copy after %s invalidates the report',
    async (change) => {
      const { copyToClipboard: copyReportText } =
        await vi.importActual<typeof import('@/utils/modernAPIs')>('@/utils/modernAPIs')
      vi.mocked(copyToClipboard).mockImplementation(copyReportText)
      const originalClipboard = navigator.clipboard
      const originalExecCommand = document.execCommand
      const writing = Promise.withResolvers<void>()
      const writeText = vi.fn().mockReturnValueOnce(writing.promise).mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      })
      document.execCommand = vi.fn(() => true)
      try {
        const { router, view, recover } = await mountBoundary()
        await view.get('.error-actions button:nth-child(2)').trigger('click')
        expect(writeText).toHaveBeenCalledExactlyOnceWith(
          expect.stringContaining('Synthetic page failure')
        )

        if (change === 'route') await router.push('/healthy')
        else if (change === 'retry') {
          recover()
          await view.get('.error-actions button:first-child').trigger('click')
        } else if (change === 'unmount') {
          view.unmount()
          wrapper = undefined
        } else if (change === 'new error') await router.push('/broken?attempt=2')
        else await view.get('.error-actions button:nth-child(2)').trigger('click')
        await flushPromises()

        writing.reject(new Error('Clipboard unavailable'))
        await flushPromises()

        expect(writeText).toHaveBeenCalledTimes(change === 'newer copy' ? 2 : 1)
        expect(document.execCommand).not.toHaveBeenCalled()
        expect(document.querySelector('textarea')).toBeNull()
        expect(eventError).not.toHaveBeenCalled()
      } finally {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: originalClipboard,
        })
        document.execCommand = originalExecCommand
        writing.resolve()
        vi.mocked(copyToClipboard).mockReset()
      }
    }
  )

  it('preserves the latest copy result when an earlier attempt finishes later', async () => {
    const earlier = Promise.withResolvers<boolean>()
    vi.mocked(copyToClipboard).mockReturnValueOnce(earlier.promise).mockResolvedValueOnce(true)
    const { view } = await mountBoundary()
    const copy = view.get('.error-actions button:nth-child(2)')
    await copy.trigger('click')
    await copy.trigger('click')
    await flushPromises()
    expect(copy.text()).toBe('Copied report')

    earlier.resolve(false)
    await flushPromises()
    expect(copy.text()).toBe('Copied report')
  })

  it.each([true, false])('shows the current copy result (copied=%s)', async (copied) => {
    vi.mocked(copyToClipboard).mockResolvedValueOnce(copied)
    const { view } = await mountBoundary()
    await view.get('.error-actions button:nth-child(2)').trigger('click')
    await flushPromises()

    expect(view.get('.error-actions button:nth-child(2)').text()).toBe(
      copied ? 'Copied report' : 'Copy failed'
    )
  })

  it.each([
    { copied: undefined, expected: '复制报告' },
    { copied: true, expected: '已复制' },
    { copied: false, expected: '复制失败' },
  ])(
    'updates the copy label after a locale change (copied=$copied)',
    async ({ copied, expected }) => {
      const { view } = await mountBoundary()
      const copy = view.get('.error-actions button:nth-child(2)')
      if (copied !== undefined) {
        vi.mocked(copyToClipboard).mockResolvedValueOnce(copied)
        await copy.trigger('click')
        await flushPromises()
      }

      view.vm.$i18n.locale = 'zh-CN'
      await flushPromises()

      expect(view.get('.error-actions button:first-child').text()).toBe('重试')
      expect(copy.text()).toBe(expected)
    }
  )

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
