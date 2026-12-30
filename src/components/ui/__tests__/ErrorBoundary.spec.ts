import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, type Component } from 'vue'
import { createMemoryHistory, createRouter, RouterView, useRoute } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copyToClipboard } from '@/utils/modernAPIs'
import ErrorBoundary from '../ErrorBoundary.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/utils/modernAPIs', () => ({ copyToClipboard: vi.fn() }))

const wrappers: VueWrapper[] = []
const genericMessage = 'An unexpected error occurred'
const copyToClipboardMock = vi.mocked(copyToClipboard)

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  copyToClipboardMock.mockReset().mockResolvedValue(true)
})

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  vi.restoreAllMocks()
})

async function renderBoundary(
  child: Component,
  fallbackMessage?: string,
  router = createRouter({ history: createMemoryHistory(), routes: [] })
) {
  const appErrorHandler = vi.fn()
  const onError = vi.fn()
  const wrapper = mount(ErrorBoundary, {
    props: {
      logError: false,
      onError,
      ...(fallbackMessage === undefined ? {} : { fallbackMessage }),
    },
    slots: { default: () => h(child) },
    global: {
      plugins: [router],
      config: { errorHandler: appErrorHandler },
      mocks: { $t: (key: string) => key },
      stubs: {
        Button: { template: '<button><slot /></button>' },
        AnimatedIcon: { template: '<span />' },
      },
    },
  })
  wrappers.push(wrapper)
  await nextTick()
  return { wrapper, onError, appErrorHandler }
}

async function captureFailure(thrown: unknown, fallbackMessage?: string) {
  const ThrowingChild = defineComponent({
    name: 'ThrowingChild',
    setup() {
      return () => {
        throw thrown
      }
    },
  })
  return renderBoundary(ThrowingChild, fallbackMessage)
}

function expectReportedError(
  state: Awaited<ReturnType<typeof captureFailure>>,
  message: string,
  original?: Error
) {
  expect(state.wrapper.emitted('error')).toHaveLength(1)
  const event = state.wrapper.emitted('error')?.[0]
  expect(event).toBeDefined()
  const error = event?.[0]
  expect(error).toBeInstanceOf(Error)
  expect(error).toHaveProperty('message', message)
  if (original) expect(error).toBe(original)
  expect(state.onError).toHaveBeenCalledExactlyOnceWith(error, 'render function')
  expect(event?.[1]).toBe('render function')
  expect(state.appErrorHandler).not.toHaveBeenCalled()
  return error
}

describe('ErrorBoundary captured values', () => {
  it.each([
    {
      label: 'a detailed message',
      message: 'The detail could not load',
      displayMessage: 'The detail could not load',
    },
    { label: 'an empty message', message: '', displayMessage: 'common.error' },
    { label: 'a whitespace-only message', message: '   ', displayMessage: '   ' },
  ])('preserves an Error with $label', async ({ message, displayMessage }) => {
    const error = new Error(message)
    const stack = `DetailError: ${message}\n    at detail-loader.ts:12:3`
    error.name = 'DetailError'
    error.stack = stack
    const state = await captureFailure(error)

    expect(state.wrapper.get('.error-message').element.textContent).toBe(displayMessage)
    expect(state.wrapper.get('.error-stack').text()).toContain(stack)
    expect(state.wrapper.get('.error-stack').text()).toContain('Component: ThrowingChild')
    expectReportedError(state, message, error)
    expect(error).toMatchObject({ name: 'DetailError', stack })
  })

  it.each([
    { label: 'null', thrown: null, message: genericMessage, displayMessage: 'common.error' },
    {
      label: 'undefined',
      thrown: undefined,
      message: genericMessage,
      displayMessage: 'common.error',
    },
    {
      label: 'a string',
      thrown: 'The detail is unavailable',
      message: 'The detail is unavailable',
    },
    {
      label: 'an object with a message',
      thrown: { message: 'The preview failed' },
      message: 'The preview failed',
    },
    { label: 'a number', thrown: 42, message: genericMessage, displayMessage: 'common.error' },
    {
      label: 'an empty string',
      thrown: '',
      message: genericMessage,
      displayMessage: 'common.error',
    },
    {
      label: 'a whitespace-only string',
      thrown: '   ',
      message: genericMessage,
      displayMessage: 'common.error',
    },
    {
      label: 'an object with a non-string message',
      thrown: { message: 42 },
      message: genericMessage,
      displayMessage: 'common.error',
    },
    {
      label: 'an object with a whitespace-only message',
      thrown: { message: '   ' },
      message: genericMessage,
      displayMessage: 'common.error',
    },
  ])(
    'contains $label without an error in its own capture hook',
    async ({ thrown, message, displayMessage = message }) => {
      const state = await captureFailure(thrown)

      expect(state.wrapper.get('.error-message').text()).toBe(displayMessage)
      expect(state.wrapper.get('.error-stack').text()).toContain(`Error: ${message}`)
      expectReportedError(state, message)
    }
  )

  it.each([
    {
      label: 'a nonempty override',
      fallbackMessage: 'Please try opening this page again',
      displayMessage: 'Please try opening this page again',
    },
    { label: 'an empty override', fallbackMessage: '', displayMessage: 'Network unavailable' },
    { label: 'a whitespace-only override', fallbackMessage: '   ', displayMessage: '   ' },
  ])(
    'uses $label only at capture time while preserving the captured message in reports',
    async ({ fallbackMessage, displayMessage }) => {
      const state = await captureFailure('Network unavailable', fallbackMessage)

      expect(state.wrapper.get('.error-message').element.textContent).toBe(displayMessage)
      await state.wrapper.setProps({ fallbackMessage: 'A later override' })
      expect(state.wrapper.get('.error-message').element.textContent).toBe(displayMessage)
      expect(state.wrapper.get('.error-stack').text()).toContain('Error: Network unavailable')
      expectReportedError(state, 'Network unavailable')
    }
  )

  it('contains an undefined failure even when fallbackMessage already supplies the display text', async () => {
    const state = await captureFailure(undefined, 'Please try again')

    expect(state.wrapper.get('.error-message').text()).toBe('Please try again')
    expect(state.wrapper.get('.error-stack').text()).toContain(`Error: ${genericMessage}`)
    expectReportedError(state, genericMessage)
  })
})

describe('ErrorBoundary recovery', () => {
  const RoutePage = defineComponent({
    setup() {
      const route = useRoute()
      return () => {
        if (route.params['id'] === 'broken' || route.query['fail'] === 'true') {
          throw new Error('The routed component failed')
        }
        return h('div', { 'data-testid': 'healthy-route' }, 'Healthy route')
      }
    },
  })

  async function renderFailedRoute(initialPath: string) {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: ['/', '/page/:id', '/query', '/healthy'].map((path) => ({
        path,
        component: RoutePage,
      })),
    })
    await router.push(initialPath)
    const { wrapper } = await renderBoundary(RouterView, undefined, router)
    expect(wrapper.find('.error-boundary').exists()).toBe(true)
    return { wrapper, router }
  }

  it.each([
    { label: 'another page', from: '/page/broken', to: '/healthy' },
    { label: 'another route parameter', from: '/page/broken', to: '/page/ready' },
    { label: 'another query', from: '/query?fail=true', to: '/query?fail=false' },
  ])('recovers after navigating to $label', async ({ from, to }) => {
    const { wrapper, router } = await renderFailedRoute(from)

    await router.push(to)
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe(to)
    expect(wrapper.find('.error-boundary').exists()).toBe(false)
    expect(wrapper.get('[data-testid="healthy-route"]').text()).toBe('Healthy route')
    expect(wrapper.emitted('error')).toHaveLength(1)
  })

  it('announces a dynamic failure once and removes the announcement after retry', async () => {
    const shouldFail = ref(false)
    const RecoverableChild = defineComponent({
      setup: () => () => {
        if (shouldFail.value) throw new Error('The preview could not be displayed')
        return h('p', 'Preview content')
      },
    })
    const { wrapper } = await renderBoundary(RecoverableChild)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)

    shouldFail.value = true
    await nextTick()

    expect(wrapper.findAll('[role="alert"]')).toHaveLength(1)
    expect(wrapper.get('[role="alert"]').text()).toBe('The preview could not be displayed')

    shouldFail.value = false
    await wrapper.get('.error-actions button').trigger('click')

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.text()).toBe('Preview content')
  })

  it('keeps the current error when navigation is cancelled', async () => {
    const { wrapper, router } = await renderFailedRoute('/page/broken')
    router.beforeEach(() => false)

    await router.push('/healthy')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/page/broken')
    expect(wrapper.find('.error-boundary').exists()).toBe(true)
    expect(wrapper.find('[data-testid="healthy-route"]').exists()).toBe(false)
  })

  it('captures a new error when the next route also fails', async () => {
    const { wrapper, router } = await renderFailedRoute('/page/broken')

    await router.push('/query?fail=true')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/query?fail=true')
    expect(wrapper.find('.error-boundary').exists()).toBe(true)
    expect(wrapper.emitted('error')).toHaveLength(2)
  })

  it('keeps the current error when returning home is cancelled', async () => {
    const { wrapper, router } = await renderFailedRoute('/page/broken')
    router.beforeEach(() => false)

    await wrapper.get('.error-actions button:nth-child(3)').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/page/broken')
    expect(wrapper.find('.error-boundary').exists()).toBe(true)
    expect(wrapper.emitted('error')).toHaveLength(1)
  })

  it('retries the home page when already at home', async () => {
    const shouldFail = ref(true)
    const HomePage = defineComponent({
      setup: () => () => {
        if (shouldFail.value) throw new Error('Temporary home failure')
        return h('p', 'Recovered home')
      },
    })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: HomePage }],
    })
    await router.push('/')
    const { wrapper } = await renderBoundary(RouterView, undefined, router)
    shouldFail.value = false

    await wrapper.get('.error-actions button:nth-child(3)').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/')
    expect(wrapper.find('.error-boundary').exists()).toBe(false)
    expect(wrapper.text()).toBe('Recovered home')
    expect(wrapper.emitted('error')).toHaveLength(1)
  })

  it('retries the current child after a transient failure', async () => {
    const shouldFail = ref(true)
    const RecoverableChild = defineComponent({
      setup: () => () => {
        if (shouldFail.value) throw new Error('Temporary render failure')
        return h('p', 'Recovered content')
      },
    })
    const { wrapper } = await renderBoundary(RecoverableChild)
    shouldFail.value = false

    await wrapper.get('.error-actions button').trigger('click')

    expect(wrapper.find('.error-boundary').exists()).toBe(false)
    expect(wrapper.text()).toBe('Recovered content')
    expect(wrapper.emitted('retry')).toHaveLength(1)
  })

  it.each([true, false])('shows the current copy result when success is %s', async (success) => {
    copyToClipboardMock.mockResolvedValueOnce(success)
    const { wrapper } = await captureFailure(new Error('The reportable failure'))

    await wrapper.get('.error-actions button:nth-child(2)').trigger('click')
    await flushPromises()

    expect(copyToClipboardMock).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('The reportable failure')
    )
    expect(wrapper.get('.error-actions button:nth-child(2)').text()).toBe(
      success ? 'error.copySuccess' : 'error.copyFailed'
    )
  })

  it.each([true, false])(
    'ignores an old copy result after retry when success is %s',
    async (success) => {
      const pending = Promise.withResolvers<boolean>()
      copyToClipboardMock.mockReturnValueOnce(pending.promise)
      const { wrapper } = await captureFailure(new Error('The retried failure'))
      await wrapper.get('.error-actions button:nth-child(2)').trigger('click')

      await wrapper.get('.error-actions button').trigger('click')
      await flushPromises()
      expect(wrapper.emitted('error')).toHaveLength(2)

      pending.resolve(success)
      await flushPromises()

      expect(wrapper.get('.error-actions button:nth-child(2)').text()).toBe('error.copyReport')
    }
  )

  it.each([true, false])(
    'ignores an old copy result after returning home and encountering a new error when success is %s',
    async (success) => {
      const pending = Promise.withResolvers<boolean>()
      copyToClipboardMock.mockReturnValueOnce(pending.promise)
      const { wrapper, router } = await renderFailedRoute('/page/broken')
      await wrapper.get('.error-actions button:nth-child(2)').trigger('click')

      await wrapper.get('.error-actions button:nth-child(3)').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/')
      expect(wrapper.find('[data-testid="healthy-route"]').exists()).toBe(true)
      await router.push('/query?fail=true')
      await flushPromises()
      expect(wrapper.emitted('error')).toHaveLength(2)

      pending.resolve(success)
      await flushPromises()

      expect(wrapper.get('.error-actions button:nth-child(2)').text()).toBe('error.copyReport')
    }
  )
})
