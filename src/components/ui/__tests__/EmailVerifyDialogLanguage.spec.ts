import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import en from '@/i18n/locales/en.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import EmailVerifyDialog from '../EmailVerifyDialog.vue'

enableAutoUnmount(afterEach)

const mocks = vi.hoisted(() => ({
  sendEmailCode: vi.fn(),
  verifyEmailCode: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('@/api', () => ({
  authService: mocks,
  ApiError: class extends Error {
    constructor(
      message: string,
      public status: number,
      public code?: string
    ) {
      super(message)
    }
  },
}))
vi.mock('@/stores', () => ({ useToastStore: () => mocks }))

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  mocks.sendEmailCode.mockResolvedValue({ message: 'sent' })
})

afterEach(() => vi.useRealTimers())

async function renderFailure(error: Error) {
  mocks.verifyEmailCode.mockRejectedValueOnce(error)
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en, 'zh-CN': zhCN },
  })
  const wrapper = mount(EmailVerifyDialog, {
    props: {
      isOpen: true,
      autoSend: true,
      action: 'change_email',
      email: 'reader@example.test',
      verificationToken: 'fixture-token',
    },
    global: {
      plugins: [i18n],
      stubs: { Dialog: { template: '<section><slot /></section>' } },
    },
  })
  await flushPromises()
  await wrapper.get('.code-digit').setValue('123456')
  await flushPromises()
  return { wrapper, i18n }
}

describe('EmailVerifyDialog error language', () => {
  it.each([
    { name: 'invalid status', error: () => new ApiError('Invalid', 400), key: 'invalidCode' },
    {
      name: 'invalid code',
      error: () => new ApiError('Invalid', 422, 'INVALID_CODE'),
      key: 'invalidCode',
    },
    { name: 'expired status', error: () => new ApiError('Expired', 410), key: 'codeExpired' },
    {
      name: 'expired code',
      error: () => new ApiError('Expired', 422, 'CODE_EXPIRED'),
      key: 'codeExpired',
    },
    { name: 'rate limit', error: () => new ApiError('Wait', 429), key: 'tooManyAttempts' },
    { name: 'network failure', error: () => new Error('Offline'), key: 'verifyFailed' },
  ])(
    'updates $name without sending another request or resetting the input',
    async ({ error, key }) => {
      const { wrapper, i18n } = await renderFailure(error())
      const alert = wrapper.get('[role="alert"]')
      const digits = wrapper.findAll<HTMLInputElement>('.code-digit')
      expect(alert.text()).toBe(i18n.global.t(`emailCode.${key}`))

      i18n.global.locale.value = 'zh-CN'
      await flushPromises()

      expect(alert.text()).toBe(i18n.global.t(`emailCode.${key}`))
      expect(wrapper.get('[role="alert"]').element).toBe(alert.element)
      expect(wrapper.get('.code-digit').element).toBe(digits[0]!.element)
      expect(digits.map((digit) => digit.element.value)).toEqual(['1', '2', '3', '4', '5', '6'])
      expect(digits.map((digit) => digit.attributes('aria-describedby'))).toEqual(
        Array(6).fill(alert.attributes('id'))
      )
      expect(mocks.sendEmailCode).toHaveBeenCalledOnce()
      expect(mocks.verifyEmailCode).toHaveBeenCalledOnce()
      expect(wrapper.emitted('verified')).toBeUndefined()
    }
  )

  it('preserves an unrecognized API error message when language changes', async () => {
    const { wrapper, i18n } = await renderFailure(new ApiError('Service unavailable', 503))
    expect(wrapper.get('[role="alert"]').text()).toBe('Service unavailable')

    i18n.global.locale.value = 'zh-CN'
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toBe('Service unavailable')
    expect(mocks.sendEmailCode).toHaveBeenCalledOnce()
    expect(mocks.verifyEmailCode).toHaveBeenCalledOnce()
  })
})
