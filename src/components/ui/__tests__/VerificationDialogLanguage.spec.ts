import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import { closeVerificationDialog, openVerificationDialog } from '@/api/verificationState'
import en from '@/i18n/locales/en.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import VerificationDialog from '../VerificationDialog.vue'

enableAutoUnmount(afterEach)

const mocks = vi.hoisted(() => ({
  verifyIdentity: vi.fn(),
  resolveVerification: vi.fn(),
  dismissVerification: vi.fn(),
  clearAuthRuntimeSession: vi.fn(),
  sessionExpired: false,
}))

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  authService: { verifyIdentity: mocks.verifyIdentity },
}))
vi.mock('@/api/verificationBridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/verificationBridge')>()),
  resolveVerification: mocks.resolveVerification,
  dismissVerification: mocks.dismissVerification,
  isUnauthenticatedVerificationError: () => mocks.sessionExpired,
}))
vi.mock('@/api/client/auth-runtime', () => ({
  clearAuthRuntimeSession: mocks.clearAuthRuntimeSession,
}))

beforeEach(() => {
  vi.resetAllMocks()
  mocks.sessionExpired = false
  closeVerificationDialog()
})
afterEach(closeVerificationDialog)

async function renderFailure() {
  openVerificationDialog({ action: 'export_data' })
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en, 'zh-CN': zhCN },
  })
  const wrapper = mount(VerificationDialog, {
    global: {
      plugins: [i18n],
      stubs: { Dialog: { template: '<section><slot /><slot name="footer" /></section>' } },
    },
  })
  await wrapper.get('input').setValue('fixture-value')
  await wrapper.get('input').trigger('keydown', { key: 'Enter' })
  await flushPromises()
  return { wrapper, i18n }
}

describe('VerificationDialog error language', () => {
  it.each([
    {
      name: 'missing token',
      prepare: () =>
        mocks.verifyIdentity.mockResolvedValueOnce({ verified: true, verification_token: ' ' }),
      key: 'auth.stepUp.invalidPassword',
    },
    {
      name: 'unverified response',
      prepare: () =>
        mocks.verifyIdentity.mockResolvedValueOnce({
          verified: false,
          verification_token: 'fixture-token',
        }),
      key: 'auth.stepUp.invalidPassword',
    },
    {
      name: 'verification rejection',
      prepare: () => mocks.verifyIdentity.mockRejectedValueOnce(new ApiError('Invalid', 401)),
      key: 'auth.stepUp.invalidPassword',
    },
    {
      name: 'expired session',
      prepare: () => {
        mocks.sessionExpired = true
        mocks.verifyIdentity.mockRejectedValueOnce(new ApiError('Expired', 401))
      },
      key: 'auth.stepUp.sessionExpired',
    },
    {
      name: 'request failure',
      prepare: () => mocks.verifyIdentity.mockRejectedValueOnce(new Error('Offline')),
      key: 'common.error',
    },
  ])('updates $name without resubmitting or resetting the input', async ({ prepare, key }) => {
    prepare()
    const { wrapper, i18n } = await renderFailure()
    const error = wrapper.get('.field-error')
    const input = wrapper.get<HTMLInputElement>('input')
    expect(error.text()).toBe(i18n.global.t(key))

    i18n.global.locale.value = 'zh-CN'
    await flushPromises()

    expect(error.text()).toBe(i18n.global.t(key))
    expect(wrapper.get('.field-error').element).toBe(error.element)
    expect(wrapper.get('input').element).toBe(input.element)
    expect(input.element.value).toBe('fixture-value')
    expect(mocks.verifyIdentity).toHaveBeenCalledOnce()
    expect(mocks.resolveVerification).not.toHaveBeenCalled()
    expect(mocks.dismissVerification).not.toHaveBeenCalled()
    expect(mocks.clearAuthRuntimeSession).toHaveBeenCalledTimes(mocks.sessionExpired ? 1 : 0)
  })

  it('preserves an unrecognized API error message when language changes', async () => {
    mocks.verifyIdentity.mockRejectedValueOnce(new ApiError('Service unavailable', 503))
    const { wrapper, i18n } = await renderFailure()
    expect(wrapper.get('.field-error').text()).toBe('Service unavailable')

    i18n.global.locale.value = 'zh-CN'
    await flushPromises()

    expect(wrapper.get('.field-error').text()).toBe('Service unavailable')
    expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('fixture-value')
    expect(mocks.verifyIdentity).toHaveBeenCalledOnce()
    expect(mocks.resolveVerification).not.toHaveBeenCalled()
  })
})
