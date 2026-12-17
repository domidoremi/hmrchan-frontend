import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ErrorBoundary from '../ErrorBoundary.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/utils/modernAPIs', () => ({ copyToClipboard: vi.fn() }))

const wrappers: VueWrapper[] = []
const genericMessage = 'An unexpected error occurred'

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  vi.restoreAllMocks()
})

async function captureFailure(thrown: unknown, fallbackMessage?: string) {
  const appErrorHandler = vi.fn()
  const onError = vi.fn()
  const ThrowingChild = defineComponent({
    name: 'ThrowingChild',
    setup() {
      return () => {
        throw thrown
      }
    },
  })
  const wrapper = mount(ErrorBoundary, {
    props: {
      logError: false,
      onError,
      ...(fallbackMessage === undefined ? {} : { fallbackMessage }),
    },
    slots: { default: () => h(ThrowingChild) },
    global: {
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
  it('preserves an Error identity, message, name, and stack', async () => {
    const error = new Error('The detail could not load')
    error.name = 'DetailError'
    error.stack = 'DetailError: The detail could not load\n    at detail-loader.ts:12:3'
    const state = await captureFailure(error)

    expect(state.wrapper.get('.error-message').text()).toBe(error.message)
    expect(state.wrapper.get('.error-stack').text()).toContain(error.stack)
    expect(state.wrapper.get('.error-stack').text()).toContain('Component: ThrowingChild')
    expectReportedError(state, error.message, error)
  })

  it.each([
    { label: 'null', thrown: null, message: genericMessage },
    { label: 'undefined', thrown: undefined, message: genericMessage },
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
    { label: 'a number', thrown: 42, message: genericMessage },
    { label: 'an empty string', thrown: '', message: genericMessage },
    {
      label: 'an object with a non-string message',
      thrown: { message: 42 },
      message: genericMessage,
    },
  ])('contains $label without an error in its own capture hook', async ({ thrown, message }) => {
    const state = await captureFailure(thrown)

    expect(state.wrapper.get('.error-message').text()).toBe(message)
    expect(state.wrapper.get('.error-stack').text()).toContain(`Error: ${message}`)
    expectReportedError(state, message)
  })

  it('uses fallbackMessage for display while preserving the captured message in reports', async () => {
    const state = await captureFailure('Network unavailable', 'Please try opening this page again')

    expect(state.wrapper.get('.error-message').text()).toBe('Please try opening this page again')
    expect(state.wrapper.get('.error-stack').text()).toContain('Error: Network unavailable')
    expectReportedError(state, 'Network unavailable')
  })

  it('contains an undefined failure even when fallbackMessage already supplies the display text', async () => {
    const state = await captureFailure(undefined, 'Please try again')

    expect(state.wrapper.get('.error-message').text()).toBe('Please try again')
    expect(state.wrapper.get('.error-stack').text()).toContain(`Error: ${genericMessage}`)
    expectReportedError(state, genericMessage)
  })
})
