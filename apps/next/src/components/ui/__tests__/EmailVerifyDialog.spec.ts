import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import EmailVerifyDialog from '../EmailVerifyDialog.vue'
import EmailCodeInput from '../EmailCodeInput.vue'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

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

function renderDialog(props: Partial<InstanceType<typeof EmailVerifyDialog>['$props']> = {}) {
  wrapper = mount(EmailVerifyDialog, {
    props: {
      isOpen: false,
      action: 'change_email',
      email: 'reader@example.test',
      verificationToken: 'fixture-token',
      ...props,
    },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: { Dialog: { template: '<section><slot /></section>' } },
    },
  })
  return wrapper
}

async function renderCodeStep() {
  const dialog = renderDialog()
  await dialog.setProps({ isOpen: true })
  await dialog.get('.verify-content button').trigger('click')
  await flushPromises()
  return dialog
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
  it('automatically sends once when initially mounted open with autoSend enabled', async () => {
    const dialog = renderDialog({ isOpen: true, autoSend: true })
    await flushPromises()

    expect(mocks.sendEmailCode).toHaveBeenCalledExactlyOnceWith(
      { action: 'change_email', verification_token: 'fixture-token' },
      { signal: expect.any(AbortSignal) }
    )
    expect(dialog.findComponent(EmailCodeInput).exists()).toBe(true)
  })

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

  it('announces the verification error and links every digit until the next attempt', async () => {
    const retry = Promise.withResolvers<{ message: string }>()
    mocks.verifyEmailCode
      .mockRejectedValueOnce(new Error('Verification failed'))
      .mockReturnValueOnce(retry.promise)
    const dialog = await renderCodeStep()
    await fillCode(dialog, '123456')

    const alert = dialog.get('[role="alert"]')
    const errorId = alert.attributes('id')
    expect(errorId).toBeTruthy()
    expect(alert.text()).toBe('emailCode.verifyFailed')
    expect(
      dialog.findAll('.code-digit').map((digit) => digit.attributes('aria-describedby'))
    ).toEqual(Array(6).fill(errorId))
    expect(dialog.findAll('.code-digit').map((digit) => digit.attributes('aria-invalid'))).toEqual(
      Array(6).fill('true')
    )

    await dialog.get('.verify-content > button').trigger('click')
    expect(dialog.find('[role="alert"]').exists()).toBe(false)
    expect(
      dialog.findAll('.code-digit').map((digit) => digit.attributes('aria-describedby'))
    ).toEqual(Array(6).fill(undefined))
    retry.resolve({ message: 'verified' })
    await flushPromises()
  })

  it('starts a fresh cooldown after resending from a previously suspended tab', async () => {
    const dialog = await renderCodeStep()
    const resend = dialog.get<HTMLButtonElement>('.resend-btn')
    vi.setSystemTime(Date.now() + 90_000)
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(resend.element.disabled).toBe(false)
    await resend.trigger('click')
    await flushPromises()
    expect(mocks.sendEmailCode).toHaveBeenCalledTimes(2)
    expect(resend.element.disabled).toBe(true)
    await dialog.setProps({ isOpen: false })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('allows resending after sixty elapsed seconds when the system clock rolls back', async () => {
    const dialog = await renderCodeStep()
    const resend = dialog.get<HTMLButtonElement>('.resend-btn')
    await vi.advanceTimersByTimeAsync(10_000)
    vi.setSystemTime(Date.now() - 3_600_000)

    await vi.advanceTimersByTimeAsync(49_000)
    expect(resend.element.disabled).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(resend.element.disabled).toBe(false)
    // Native clicks avoid VTU's synthetic timestamp from the rolled-back clock.
    resend.element.click()
    await flushPromises()
    expect(mocks.sendEmailCode).toHaveBeenCalledTimes(2)
    expect(resend.element.disabled).toBe(true)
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

  it.each([
    { action: 'change_password' as const },
    { email: 'updated@example.test' },
    { targetEmail: 'target@example.test' },
    { verificationToken: 'replacement-token' },
    { password: 'replacement-credential' },
    { newPassword: 'replacement-new-credential' },
  ])('cancels the old send request when verification context changes to %o', async (props) => {
    const pending = Promise.withResolvers<{ message: string }>()
    mocks.sendEmailCode.mockReturnValueOnce(pending.promise)
    const dialog = renderDialog({ isOpen: true })
    await dialog.get('.verify-content button').trigger('click')
    const signal = mocks.sendEmailCode.mock.calls[0]?.[1]?.signal as AbortSignal

    await dialog.setProps(props)
    expect(signal.aborted).toBe(true)
    pending.resolve({ message: 'sent' })
    await flushPromises()

    expect(mocks.success).not.toHaveBeenCalled()
    expect(dialog.findComponent(EmailCodeInput).exists()).toBe(false)
    expect(dialog.get<HTMLButtonElement>('.verify-content button').element.disabled).toBe(false)
  })

  it.each(['success', 'failure'] as const)(
    'ignores the old verification %s after the action changes',
    async (outcome) => {
      const previous = Promise.withResolvers<{ message: string }>()
      const current = Promise.withResolvers<{ message: string }>()
      mocks.verifyEmailCode
        .mockReturnValueOnce(previous.promise)
        .mockReturnValueOnce(current.promise)
      const dialog = await renderCodeStep()
      await fillCode(dialog, '123456')
      const signal = mocks.verifyEmailCode.mock.calls[0]?.[1]?.signal as AbortSignal

      await dialog.setProps({ action: 'change_password', verificationToken: 'new-token' })
      expect(signal.aborted).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
      await dialog.get('.verify-content button').trigger('click')
      await flushPromises()
      await fillCode(dialog, '654321')
      expect(mocks.verifyEmailCode).toHaveBeenCalledTimes(2)
      if (outcome === 'success') previous.resolve({ message: 'stale' })
      else previous.reject(new Error('stale failure'))
      await flushPromises()

      expect(dialog.emitted('verified')).toBeUndefined()
      expect(dialog.find('.verify-error').exists()).toBe(false)
      expect(dialog.get<HTMLButtonElement>('.verify-content > button').element.disabled).toBe(true)
      expect(mocks.verifyEmailCode).toHaveBeenLastCalledWith(
        {
          action: 'change_password',
          verification_code: '654321',
          verification_token: 'new-token',
        },
        { signal: expect.any(AbortSignal) }
      )
      current.resolve({ message: 'current' })
      await flushPromises()
      expect(dialog.emitted('verified')).toEqual([['current']])
    }
  )

  it('cancels an in-flight send when the dialog closes and keeps a reopened send pending', async () => {
    const previous = Promise.withResolvers<{ message: string }>()
    const current = Promise.withResolvers<{ message: string }>()
    mocks.sendEmailCode.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
    const dialog = renderDialog({ isOpen: true })
    await dialog.get('.verify-content button').trigger('click')
    const signal = mocks.sendEmailCode.mock.calls[0]?.[1]?.signal as AbortSignal
    await dialog.setProps({ isOpen: false })
    expect(signal.aborted).toBe(true)
    await dialog.setProps({ isOpen: true })
    await dialog.get('.verify-content button').trigger('click')

    previous.reject(new Error('stale failure'))
    await flushPromises()
    expect(mocks.error).not.toHaveBeenCalled()
    expect(dialog.get<HTMLButtonElement>('.verify-content button').element.disabled).toBe(true)
    current.resolve({ message: 'sent' })
    await flushPromises()
    expect(dialog.findComponent(EmailCodeInput).exists()).toBe(true)
  })

  it('cancels verification and does not auto-send when the authenticated session changes', async () => {
    const pending = Promise.withResolvers<{ message: string }>()
    mocks.verifyEmailCode.mockReturnValueOnce(pending.promise)
    const dialog = renderDialog({ isOpen: true, autoSend: true })
    await flushPromises()
    await fillCode(dialog, '123456')
    const signal = mocks.verifyEmailCode.mock.calls[0]?.[1]?.signal as AbortSignal

    transitionAuthSessionScope('another-reader')
    expect(signal.aborted).toBe(true)
    pending.resolve({ message: 'stale' })
    await flushPromises()
    expect(dialog.emitted('verified')).toBeUndefined()
    expect(dialog.findComponent(EmailCodeInput).exists()).toBe(false)
    expect(mocks.sendEmailCode).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})
