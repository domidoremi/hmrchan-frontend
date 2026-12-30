import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import en from '@/i18n/locales/en.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import ClientChallengeDialog from '../ClientChallengeDialog.vue'

enableAutoUnmount(afterEach)

const mocks = vi.hoisted(() => ({
  getStatus: vi.fn(),
  verify: vi.fn(),
  resolveClientChallenge: vi.fn(),
  dismissClientChallenge: vi.fn(),
  setClientChallengeSiteKey: vi.fn(),
  resetWidget: vi.fn(),
  rerenderWidget: vi.fn(),
}))
const state = await vi.hoisted(async () => {
  const { ref } = await import('vue')
  return { isOpen: ref(false), turnstileSiteKey: ref('') }
})

vi.mock('@/api', () => ({ ApiError: class extends Error {} }))
vi.mock('@/api/clientSecurityService', () => ({
  clientSecurityService: { getStatus: mocks.getStatus, verify: mocks.verify },
}))
vi.mock('@/api/clientChallengeBridge', () => ({
  clientChallengeState: state,
  resolveClientChallenge: mocks.resolveClientChallenge,
  dismissClientChallenge: mocks.dismissClientChallenge,
  setClientChallengeSiteKey: mocks.setClientChallengeSiteKey,
}))

beforeEach(() => {
  vi.resetAllMocks()
  state.isOpen.value = false
  state.turnstileSiteKey.value = ''
})

function renderChallenge(siteKey = 'site-key') {
  state.isOpen.value = true
  state.turnstileSiteKey.value = siteKey
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en, 'zh-CN': zhCN },
  })
  const wrapper = mount(ClientChallengeDialog, {
    global: {
      plugins: [i18n],
      stubs: {
        Dialog: { template: '<section><slot /><slot name="footer" /></section>' },
        TurnstileWidget: {
          name: 'TurnstileWidget',
          template: '<div data-testid="challenge-widget" />',
          methods: { reset: mocks.resetWidget, rerender: mocks.rerenderWidget },
        },
      },
    },
  })
  return { wrapper, i18n }
}

function expectChallengePending() {
  expect(mocks.resolveClientChallenge).not.toHaveBeenCalled()
  expect(mocks.dismissClientChallenge).not.toHaveBeenCalled()
  expect(mocks.resetWidget).not.toHaveBeenCalled()
  expect(mocks.rerenderWidget).not.toHaveBeenCalled()
}

describe('ClientChallengeDialog error language', () => {
  it.each(['status', 'verification'] as const)(
    'updates the %s failure without retrying the request',
    async (source) => {
      const request = source === 'status' ? mocks.getStatus : mocks.verify
      request.mockRejectedValueOnce(new Error('Offline'))
      const { wrapper, i18n } = renderChallenge(source === 'status' ? '' : 'site-key')
      if (source === 'verification') {
        wrapper.getComponent({ name: 'TurnstileWidget' }).vm.$emit('verify', 'fixture-token')
      }
      await flushPromises()
      const error = wrapper.get('.field-error')
      expect(error.text()).toBe(en.auth.error.turnstileFailed)

      i18n.global.locale.value = 'zh-CN'
      await flushPromises()

      expect(error.text()).toBe(zhCN.auth.error.turnstileFailed)
      expect(wrapper.get('.field-error').element).toBe(error.element)
      expect(wrapper.get('.client-challenge-dialog__detail').text()).toBe('Offline')
      expect(request).toHaveBeenCalledOnce()
      expect(source === 'status' ? mocks.verify : mocks.getStatus).not.toHaveBeenCalled()
      expectChallengePending()
    }
  )

  it.each([
    { event: 'expire', failure: undefined, key: 'auth.error.turnstileRequired', detail: '' },
    {
      event: 'error',
      failure: new Error('Widget failure'),
      key: 'auth.error.turnstileFailed',
      detail: '',
    },
    {
      event: 'error',
      failure: new Error('Widget error 110200'),
      key: 'auth.error.turnstileHostnameMismatch',
      detail: '110200',
    },
    {
      event: 'error',
      failure: new Error('Failed to load Turnstile script'),
      key: 'error.networkError',
      detail: '',
    },
  ])(
    'updates $key after widget $event without restarting it',
    async ({ event, failure, key, detail }) => {
      const { wrapper, i18n } = renderChallenge()
      const widget = wrapper.getComponent({ name: 'TurnstileWidget' })
      widget.vm.$emit(event, failure)
      await flushPromises()
      const error = wrapper.get('.field-error')
      expect(error.text()).toBe(i18n.global.t(key))

      i18n.global.locale.value = 'zh-CN'
      await flushPromises()

      expect(error.text()).toBe(i18n.global.t(key))
      expect(wrapper.get('.field-error').element).toBe(error.element)
      expect(wrapper.getComponent({ name: 'TurnstileWidget' }).vm).toBe(widget.vm)
      expect(
        wrapper.findAll('.client-challenge-dialog__detail').map((item) => item.text())
      ).toEqual(detail ? [detail] : [])
      expect(mocks.getStatus).not.toHaveBeenCalled()
      expect(mocks.verify).not.toHaveBeenCalled()
      expectChallengePending()
    }
  )

  it.each(['status', 'verification'] as const)(
    'preserves the %s API error message when language changes',
    async (source) => {
      const request = source === 'status' ? mocks.getStatus : mocks.verify
      request.mockRejectedValueOnce(new ApiError('Service unavailable', 503))
      const { wrapper, i18n } = renderChallenge(source === 'status' ? '' : 'site-key')
      if (source === 'verification') {
        wrapper.getComponent({ name: 'TurnstileWidget' }).vm.$emit('verify', 'fixture-token')
      }
      await flushPromises()
      expect(wrapper.get('.field-error').text()).toBe('Service unavailable')

      i18n.global.locale.value = 'zh-CN'
      await flushPromises()

      expect(wrapper.get('.field-error').text()).toBe('Service unavailable')
      expect(wrapper.get('.client-challenge-dialog__detail').text()).toBe('Service unavailable')
      expect(request).toHaveBeenCalledOnce()
      expectChallengePending()
    }
  )
})
