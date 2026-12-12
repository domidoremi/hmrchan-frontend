import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import EmailVerifyDialog from '../EmailVerifyDialog.vue'
import EmailCodeInput from '../EmailCodeInput.vue'

const mocks = vi.hoisted(() => ({
  sendEmailCode: vi.fn(),
  verifyEmailCode: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('@/api', () => ({
  authService: mocks,
  ApiError: class extends Error {},
}))
vi.mock('@/stores', () => ({ useToastStore: () => mocks }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

let wrapper: VueWrapper | undefined

async function renderCodeStep() {
  wrapper = mount(EmailVerifyDialog, {
    props: {
      isOpen: false,
      action: 'change_email',
      email: 'reader@example.test',
      verificationToken: 'fixture-token',
    },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: { Dialog: { template: '<section><slot /></section>' } },
    },
  })
  await wrapper.setProps({ isOpen: true })
  await wrapper.get('.verify-content button').trigger('click')
  await flushPromises()
  return wrapper
}

async function fillCode(dialog: VueWrapper, code: string) {
  const digits = dialog.findAll('.code-digit')
  for (let i = 0; i < code.length; i++) await digits[i]!.setValue(code[i])
  await flushPromises()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  mocks.sendEmailCode.mockResolvedValue({ message: 'sent' })
  mocks.verifyEmailCode.mockResolvedValue({ message: 'verified' })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.useRealTimers()
})

describe('EmailVerifyDialog code state', () => {
  it.each(['typing', 'autofill'])(
    'automatically verifies the completed model value from %s',
    async (method) => {
      const dialog = await renderCodeStep()
      if (method === 'typing') {
        await fillCode(dialog, '123456')
      } else {
        await dialog.get('.code-digit').setValue('123456')
        await flushPromises()
      }

      expect(mocks.verifyEmailCode).toHaveBeenCalledExactlyOnceWith(
        {
          action: 'change_email',
          verification_code: '123456',
          verification_token: 'fixture-token',
        },
        { signal: expect.any(AbortSignal) }
      )
      expect(dialog.emitted('verified')).toEqual([['verified']])
    }
  )

  it('disables retry after an invalid edit or an error reset empties the code', async () => {
    mocks.verifyEmailCode.mockRejectedValue(new Error('Verification failed'))
    const dialog = await renderCodeStep()
    await fillCode(dialog, '123456')
    expect(mocks.verifyEmailCode).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(600)
    expect(dialog.get('.verify-content > button').attributes('disabled')).toBeDefined()
    await fillCode(dialog, '654321')
    expect(mocks.verifyEmailCode).toHaveBeenCalledTimes(2)
    await dialog.get('.code-digit').setValue('x')
    expect(dialog.get('.verify-content > button').attributes('disabled')).toBeDefined()
    await dialog.get('.verify-content > button').trigger('click')
    expect(mocks.verifyEmailCode).toHaveBeenCalledTimes(2)
  })

  it('blocks resending while a verification request is pending even after the cooldown', async () => {
    const pending = Promise.withResolvers<{ message: string }>()
    mocks.verifyEmailCode.mockReturnValue(pending.promise)
    const dialog = await renderCodeStep()
    await fillCode(dialog, '123456')
    await vi.advanceTimersByTimeAsync(60_000)

    const resend = dialog.get<HTMLButtonElement>('.resend-btn')
    expect(resend.element.disabled).toBe(true)
    resend.element.click()
    await flushPromises()
    expect(mocks.sendEmailCode).toHaveBeenCalledOnce()

    pending.reject(new Error('Verification failed'))
    await flushPromises()
    expect(resend.element.disabled).toBe(false)
  })

  it('locks verification during a resend and clears the old code when sending succeeds', async () => {
    const dialog = await renderCodeStep()
    await dialog.get('.code-digit').setValue('123')
    await vi.advanceTimersByTimeAsync(60_000)
    const pending = Promise.withResolvers<{ message: string }>()
    mocks.sendEmailCode.mockReturnValue(pending.promise)
    const resend = dialog.get<HTMLButtonElement>('.resend-btn')
    resend.element.click()
    resend.element.click()
    await flushPromises()

    expect(mocks.sendEmailCode).toHaveBeenCalledTimes(2)
    expect(
      dialog.findAll<HTMLInputElement>('.code-digit').every((input) => input.element.disabled)
    ).toBe(true)
    const codeInput = dialog.getComponent(EmailCodeInput)
    codeInput.vm.$emit('update:modelValue', '123456')
    codeInput.vm.$emit('complete', '123456')
    await flushPromises()
    expect(mocks.verifyEmailCode).not.toHaveBeenCalled()
    expect(dialog.get<HTMLButtonElement>('.verify-content > button').element.disabled).toBe(true)

    pending.resolve({ message: 'sent' })
    await flushPromises()
    expect(
      dialog.findAll<HTMLInputElement>('.code-digit').map((input) => input.element.value)
    ).toEqual(['', '', '', '', '', ''])
    expect(dialog.get<HTMLInputElement>('.code-digit').element.disabled).toBe(false)
    expect(resend.element.disabled).toBe(true)
  })

  it('preserves the entered code and unlocks the controls when resending fails', async () => {
    const dialog = await renderCodeStep()
    await dialog.get('.code-digit').setValue('123')
    await vi.advanceTimersByTimeAsync(60_000)
    mocks.sendEmailCode.mockRejectedValue(new Error('offline'))
    await dialog.get('.resend-btn').trigger('click')
    await flushPromises()

    expect(
      dialog.findAll<HTMLInputElement>('.code-digit').map((input) => input.element.value)
    ).toEqual(['1', '2', '3', '', '', ''])
    expect(dialog.get<HTMLInputElement>('.code-digit').element.disabled).toBe(false)
    expect(dialog.get<HTMLButtonElement>('.resend-btn').element.disabled).toBe(false)
    expect(mocks.error).toHaveBeenCalledWith('emailCode.sendFailed')
  })
})
