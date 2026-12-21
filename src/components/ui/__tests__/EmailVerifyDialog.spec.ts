import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authService } from '@/api'
import { useToastStore } from '@/stores'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import EmailVerifyDialog from '../EmailVerifyDialog.vue'

enableAutoUnmount(afterEach)
let pinia: Pinia

function verifyButton(wrapper: VueWrapper) {
  const button = wrapper.findAll('button').find((node) => node.text() === 'emailCode.verifyButton')
  if (!button) throw new Error('Missing verify button')
  return button
}

function mountDialog(props: Record<string, unknown> = {}) {
  return mount(EmailVerifyDialog, {
    props: { isOpen: false, action: 'change_email', email: 'fixture@example.com', ...props },
    global: {
      plugins: [
        createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false }),
      ],
      stubs: { Dialog: { template: '<div><slot /></div>' } },
    },
  })
}

async function openCodeEntry() {
  const wrapper = mountDialog()
  await wrapper.setProps({ isOpen: true })
  await wrapper.get('button').trigger('click')
  await flushPromises()
  const digits = wrapper.findAll('input')
  expect(digits).toHaveLength(6)
  for (const [index, digit] of digits.entries()) await digit.setValue(String(index + 1))
  await flushPromises()
  return wrapper
}

describe('EmailVerifyDialog', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    pinia = createPinia()
    setActivePinia(pinia)
    vi.spyOn(authService, 'sendEmailCode').mockResolvedValue({ message: 'sent' })
    vi.spyOn(authService, 'verifyEmailCode').mockRejectedValue(new Error('Try again'))
  })

  afterEach(() => {
    disposePinia(pinia)
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('announces verification errors and associates them with each digit until retrying', async () => {
    const wrapper = mountDialog({ isOpen: true, autoSend: true })
    await flushPromises()
    const digits = wrapper.findAll('input')
    expect(digits).toHaveLength(6)
    for (const digit of digits) {
      expect(digit.attributes('aria-describedby')).toBeUndefined()
    }
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)

    await digits[0]!.setValue('123456')
    await flushPromises()

    const error = wrapper.get('.verify-error')
    const errorId = error.attributes('id')
    expect(error.attributes('role')).toBe('alert')
    expect(errorId).toBeTruthy()
    expect(error.text()).toBe('emailCode.verifyFailed')
    for (const digit of digits) {
      expect(digit.attributes('aria-describedby')).toBe(errorId)
      expect(digit.attributes('aria-invalid')).toBe('true')
    }

    const pending = Promise.withResolvers<{ success: boolean; message: string }>()
    vi.mocked(authService.verifyEmailCode).mockReturnValueOnce(pending.promise)
    await verifyButton(wrapper).trigger('click')

    expect(wrapper.find('.verify-error').exists()).toBe(false)
    const retriedDigits = wrapper.findAll('input')
    expect(retriedDigits).toHaveLength(digits.length)
    for (const [index, digit] of retriedDigits.entries()) {
      expect(digit.element).toBe(digits[index]!.element)
      expect(digit.attributes('aria-describedby')).toBeUndefined()
      expect(digit.attributes('aria-invalid')).toBe('false')
    }
    expect(digits.map((digit) => digit.element.value).join('')).toBe('123456')
    expect(authService.sendEmailCode).toHaveBeenCalledOnce()
    expect(authService.verifyEmailCode).toHaveBeenCalledTimes(2)

    pending.resolve({ success: true, message: 'verified' })
    await flushPromises()
    expect(wrapper.emitted('verified')).toEqual([['verified']])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it.each(['', 'x'])('disables retry after replacing a digit with %j', async (replacement) => {
    const wrapper = await openCodeEntry()
    expect(authService.verifyEmailCode).toHaveBeenCalledTimes(1)
    expect(authService.verifyEmailCode).toHaveBeenCalledWith(
      expect.objectContaining({ verification_code: '123456' }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(verifyButton(wrapper).attributes('disabled')).toBeUndefined()

    await wrapper.get('input').setValue(replacement)

    expect(verifyButton(wrapper).attributes('disabled')).toBeDefined()
    await verifyButton(wrapper).trigger('click')
    expect(authService.verifyEmailCode).toHaveBeenCalledTimes(1)
  })

  it.each(['paste', 'autofill'] as const)(
    'disables retry after the error reset and verifies a code corrected by %s',
    async (method) => {
      const wrapper = await openCodeEntry()
      await vi.advanceTimersByTimeAsync(600)
      expect(wrapper.findAll('input').every((node) => node.element.value === '')).toBe(true)
      expect(verifyButton(wrapper).attributes('disabled')).toBeDefined()

      vi.mocked(authService.verifyEmailCode).mockResolvedValueOnce({ success: true, message: 'ok' })
      if (method === 'autofill') await wrapper.get('input').setValue('654321')
      else {
        await wrapper.get('input').trigger('paste', {
          clipboardData: { getData: () => '654321' },
        })
      }
      await flushPromises()

      expect(authService.verifyEmailCode).toHaveBeenCalledTimes(2)
      expect(authService.verifyEmailCode).toHaveBeenLastCalledWith(
        expect.objectContaining({ verification_code: '654321' }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(wrapper.emitted('verified')).toEqual([['ok']])
    }
  )

  it('keeps a corrected code visible while its verification outlives the previous error timer', async () => {
    const wrapper = await openCodeEntry()
    await vi.advanceTimersByTimeAsync(100)
    const pending = Promise.withResolvers<{ success: boolean; message: string }>()
    vi.mocked(authService.verifyEmailCode).mockReturnValueOnce(pending.promise)
    await wrapper.get('input').setValue('9')
    await vi.advanceTimersByTimeAsync(600)

    expect(
      wrapper
        .findAll('input')
        .map((node) => node.element.value)
        .join('')
    ).toBe('923456')
    expect(authService.verifyEmailCode).toHaveBeenLastCalledWith(
      expect.objectContaining({ verification_code: '923456' }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    pending.resolve({ success: true, message: 'ok' })
    await flushPromises()
    expect(wrapper.emitted('verified')).toEqual([['ok']])
  })

  it('does not verify the previous code while an input method is composing a correction', async () => {
    const wrapper = await openCodeEntry()
    vi.mocked(authService.verifyEmailCode).mockResolvedValueOnce({ success: true, message: 'ok' })
    const digit = wrapper.get('input')
    await digit.trigger('compositionstart')
    digit.element.value = '9'
    digit.element.dispatchEvent(
      new InputEvent('input', {
        data: '9',
        inputType: 'insertCompositionText',
        isComposing: true,
        bubbles: true,
      })
    )
    await flushPromises()

    expect(authService.verifyEmailCode).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('verified')).toBeUndefined()

    await digit.trigger('compositionend')
    await flushPromises()

    expect(authService.verifyEmailCode).toHaveBeenCalledTimes(2)
    expect(authService.verifyEmailCode).toHaveBeenLastCalledWith(
      expect.objectContaining({ verification_code: '923456' }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(wrapper.emitted('verified')).toEqual([['ok']])
  })

  it('automatically sends a code when first mounted open', async () => {
    const wrapper = mountDialog({ isOpen: true, autoSend: true })
    await flushPromises()

    expect(authService.sendEmailCode).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('input')).toHaveLength(6)
    expect(wrapper.get<HTMLButtonElement>('.resend-btn').element.disabled).toBe(true)
  })

  it('expires cooldown after a delayed timer callback and restarts it on resend', async () => {
    const wrapper = mountDialog({ isOpen: true, autoSend: true })
    await flushPromises()
    vi.setSystemTime(Date.now() + 120_000)
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.get('.resend-btn').attributes('disabled')).toBeUndefined()
    await wrapper.get('.resend-btn').trigger('click')
    await flushPromises()
    expect(authService.sendEmailCode).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.resend-btn').attributes('disabled')).toBeDefined()
    await vi.advanceTimersByTimeAsync(59_000)
    expect(wrapper.get('.resend-btn').attributes('disabled')).toBeDefined()
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.get('.resend-btn').attributes('disabled')).toBeUndefined()
  })

  it('keeps resend disabled during the final partial second after a delay', async () => {
    const wrapper = mountDialog({ isOpen: true, autoSend: true })
    await flushPromises()
    vi.setSystemTime(Date.now() + 58_500)
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.get('.resend-btn').attributes('disabled')).toBeDefined()
    expect(authService.sendEmailCode).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.get('.resend-btn').attributes('disabled')).toBeUndefined()
  })

  it.each(['resolve', 'reject'] as const)(
    'keeps resend disabled until a pending verification %s',
    async (outcome) => {
      const pending = Promise.withResolvers<{ success: boolean; message: string }>()
      vi.mocked(authService.verifyEmailCode).mockReturnValueOnce(pending.promise)
      const wrapper = await openCodeEntry()
      await vi.advanceTimersByTimeAsync(60_000)
      const resend = wrapper.get<HTMLButtonElement>('.resend-btn')

      expect(resend.text()).toBe('emailCode.resend')
      expect(resend.element.disabled).toBe(true)
      await resend.trigger('click')
      expect(authService.sendEmailCode).toHaveBeenCalledOnce()
      expect(authService.verifyEmailCode).toHaveBeenCalledOnce()

      if (outcome === 'resolve') pending.resolve({ success: true, message: 'verified' })
      else pending.reject(new Error('Verification failed'))
      await flushPromises()

      expect(resend.element.disabled).toBe(false)
      expect(wrapper.find('.verify-error').exists()).toBe(outcome === 'reject')
      expect(wrapper.emitted('verified')).toEqual(
        outcome === 'resolve' ? [['verified']] : undefined
      )
      await resend.trigger('click')
      await flushPromises()
      expect(authService.sendEmailCode).toHaveBeenCalledTimes(2)
    }
  )

  it.each(['resolve', 'reject'] as const)(
    'pauses code entry until a pending resend %s',
    async (outcome) => {
      const wrapper = mountDialog({ isOpen: true, autoSend: true })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(60_000)
      await wrapper.get('input').setValue('12345')
      const pending = Promise.withResolvers<{ message: string }>()
      vi.mocked(authService.sendEmailCode).mockReturnValueOnce(pending.promise)
      await wrapper.get('.resend-btn').trigger('click')

      expect(wrapper.findAll('input').every((node) => node.element.disabled)).toBe(true)
      expect(verifyButton(wrapper).element.disabled).toBe(true)
      expect(authService.verifyEmailCode).not.toHaveBeenCalled()
      expect(authService.sendEmailCode).toHaveBeenCalledTimes(2)

      if (outcome === 'resolve') pending.resolve({ message: 'sent' })
      else pending.reject(new Error('Resend failed'))
      await flushPromises()

      expect(wrapper.findAll('input').every((node) => !node.element.disabled)).toBe(true)
      expect(verifyButton(wrapper).element.disabled).toBe(true)
      expect(
        wrapper
          .findAll('input')
          .map((node) => node.element.value)
          .join('')
      ).toBe('12345')
      vi.mocked(authService.verifyEmailCode).mockResolvedValueOnce({ success: true, message: 'ok' })
      await wrapper.findAll('input')[5]!.setValue('6')
      await flushPromises()
      expect(authService.verifyEmailCode).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ verification_code: '123456' }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(wrapper.emitted('verified')).toEqual([['ok']])
    }
  )

  it.each(['resolve', 'reject'] as const)(
    'pauses retrying a completed code until a pending resend %s',
    async (outcome) => {
      const wrapper = mountDialog({ isOpen: true, autoSend: true })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(60_000)
      await wrapper.get('input').setValue('123456')
      await flushPromises()
      expect(verifyButton(wrapper).element.disabled).toBe(false)
      const pending = Promise.withResolvers<{ message: string }>()
      vi.mocked(authService.sendEmailCode).mockReturnValueOnce(pending.promise)
      await wrapper.get('.resend-btn').trigger('click')

      expect(verifyButton(wrapper).element.disabled).toBe(true)
      await verifyButton(wrapper).trigger('click')
      expect(authService.verifyEmailCode).toHaveBeenCalledOnce()

      if (outcome === 'resolve') pending.resolve({ message: 'sent' })
      else pending.reject(new Error('Resend failed'))
      await flushPromises()

      expect(verifyButton(wrapper).element.disabled).toBe(false)
      vi.mocked(authService.verifyEmailCode).mockResolvedValueOnce({ success: true, message: 'ok' })
      await verifyButton(wrapper).trigger('click')
      await flushPromises()
      expect(authService.verifyEmailCode).toHaveBeenCalledTimes(2)
      expect(wrapper.emitted('verified')).toEqual([['ok']])
    }
  )

  it('sends once with the final payload when multiple verification props change together', async () => {
    const wrapper = mountDialog({ autoSend: true })
    await wrapper.setProps({ isOpen: true })
    await flushPromises()
    vi.mocked(authService.sendEmailCode).mockClear()

    await wrapper.setProps({
      email: 'account@example.com',
      targetEmail: 'replacement@example.com',
      verificationToken: 'replacement-fixture',
    })
    await flushPromises()

    expect(authService.sendEmailCode).toHaveBeenCalledExactlyOnceWith(
      { action: 'change_email', verification_token: 'replacement-fixture' },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(wrapper.findAll('input')).toHaveLength(6)
  })

  it('cancels scheduled automatic sending when the session changes before it starts', async () => {
    const wrapper = mountDialog({ isOpen: true, autoSend: true })
    transitionAuthSessionScope('replacement-before-send')
    await flushPromises()

    expect(authService.sendEmailCode).not.toHaveBeenCalled()
    expect(wrapper.findAll('input')).toHaveLength(0)
  })

  it('ignores the previous send after closing and reopening while a replacement send is pending', async () => {
    const old = Promise.withResolvers<{ message: string }>()
    const current = Promise.withResolvers<{ message: string }>()
    vi.mocked(authService.sendEmailCode)
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise)
    const wrapper = mountDialog({ autoSend: true })
    await wrapper.setProps({ isOpen: true })
    await flushPromises()
    const oldSignal = vi.mocked(authService.sendEmailCode).mock.calls[0]?.[1]?.signal

    await wrapper.setProps({ isOpen: false })
    await wrapper.setProps({ isOpen: true })
    await flushPromises()
    old.resolve({ message: 'old' })
    await flushPromises()

    expect(oldSignal?.aborted).toBe(true)
    expect(authService.sendEmailCode).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('input')).toHaveLength(0)
    expect(wrapper.get('button').element.disabled).toBe(true)

    current.resolve({ message: 'current' })
    await flushPromises()
    expect(wrapper.findAll('input')).toHaveLength(6)
  })

  it('clears the displayed code and cooldown when the completed request context changes', async () => {
    const wrapper = await openCodeEntry()
    expect(wrapper.findAll('input')).toHaveLength(6)
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    await wrapper.setProps({ verificationToken: 'replacement-fixture' })

    expect(wrapper.findAll('input')).toHaveLength(0)
    expect(wrapper.find('.verify-error').exists()).toBe(false)
    expect(wrapper.get('button').element.disabled).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  describe.each([
    { label: 'target email', update: { targetEmail: 'replacement@example.com' } },
    { label: 'account email', update: { email: 'replacement@example.com' } },
    { label: 'verification token', update: { verificationToken: 'replacement-fixture' } },
  ])('when the $label changes', ({ update }) => {
    it.each(['resolve', 'reject'] as const)(
      'ignores an old send %s while the replacement is pending',
      async (outcome) => {
        const old = Promise.withResolvers<{ message: string }>()
        const current = Promise.withResolvers<{ message: string }>()
        vi.mocked(authService.sendEmailCode)
          .mockReturnValueOnce(old.promise)
          .mockReturnValueOnce(current.promise)
        const success = vi.spyOn(useToastStore(), 'success')
        const error = vi.spyOn(useToastStore(), 'error')
        const wrapper = mountDialog({ autoSend: true })
        await wrapper.setProps({ isOpen: true })
        await flushPromises()
        const oldSignal = vi.mocked(authService.sendEmailCode).mock.calls[0]?.[1]?.signal

        await wrapper.setProps(update)
        await flushPromises()
        expect(authService.sendEmailCode).toHaveBeenCalledTimes(2)
        expect(oldSignal?.aborted).toBe(true)

        if (outcome === 'resolve') old.resolve({ message: 'old' })
        else old.reject(new Error('Old request failed'))
        await flushPromises()

        expect(success).not.toHaveBeenCalled()
        expect(error).not.toHaveBeenCalled()
        expect(wrapper.findAll('input')).toHaveLength(0)
        expect(wrapper.get('button').element.disabled).toBe(true)

        current.resolve({ message: 'current' })
        await flushPromises()
        expect(wrapper.findAll('input')).toHaveLength(6)
        expect(success).toHaveBeenCalledExactlyOnceWith('emailCode.codeSent')
      }
    )
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores an old verification %s without ending the replacement verification',
    async (outcome) => {
      const old = Promise.withResolvers<{ success: boolean; message: string }>()
      const current = Promise.withResolvers<{ success: boolean; message: string }>()
      vi.mocked(authService.verifyEmailCode)
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(current.promise)
      const wrapper = await openCodeEntry()
      const oldSignal = vi.mocked(authService.verifyEmailCode).mock.calls[0]?.[1]?.signal

      await wrapper.setProps({ targetEmail: 'replacement@example.com' })
      expect(oldSignal?.aborted).toBe(true)
      expect(wrapper.findAll('input')).toHaveLength(0)
      await wrapper.get('button').trigger('click')
      await flushPromises()
      await wrapper.get('input').setValue('654321')

      if (outcome === 'resolve') old.resolve({ success: true, message: 'old' })
      else old.reject(new Error('Old request failed'))
      await flushPromises()

      expect(authService.verifyEmailCode).toHaveBeenCalledTimes(2)
      expect(wrapper.emitted('verified')).toBeUndefined()
      expect(wrapper.find('.verify-error').exists()).toBe(false)
      expect(verifyButton(wrapper).element.disabled).toBe(true)
      await verifyButton(wrapper).trigger('click')
      expect(authService.verifyEmailCode).toHaveBeenCalledTimes(2)

      current.resolve({ success: true, message: 'current' })
      await flushPromises()
      expect(wrapper.emitted('verified')).toEqual([['current']])
      expect(verifyButton(wrapper).element.disabled).toBe(false)
    }
  )

  describe.each(['unmount', 'session change'] as const)('after %s', (end) => {
    it.each(['resolve', 'reject'] as const)('ignores a late send %s', async (outcome) => {
      const pending = Promise.withResolvers<{ message: string }>()
      vi.mocked(authService.sendEmailCode).mockReturnValueOnce(pending.promise)
      const success = vi.spyOn(useToastStore(), 'success')
      const error = vi.spyOn(useToastStore(), 'error')
      const wrapper = mountDialog({ autoSend: true })
      await wrapper.setProps({ isOpen: true })
      await flushPromises()
      const signal = vi.mocked(authService.sendEmailCode).mock.calls[0]?.[1]?.signal

      if (end === 'unmount') wrapper.unmount()
      else transitionAuthSessionScope('replacement-fixture')
      if (outcome === 'resolve') pending.resolve({ message: 'old' })
      else pending.reject(new Error('Old request failed'))
      await flushPromises()

      expect(signal?.aborted).toBe(true)
      expect(success).not.toHaveBeenCalled()
      expect(error).not.toHaveBeenCalled()
    })

    it.each(['resolve', 'reject'] as const)('ignores a late verification %s', async (outcome) => {
      const pending = Promise.withResolvers<{ success: boolean; message: string }>()
      vi.mocked(authService.verifyEmailCode).mockReturnValueOnce(pending.promise)
      const wrapper = await openCodeEntry()
      const signal = vi.mocked(authService.verifyEmailCode).mock.calls[0]?.[1]?.signal

      if (end === 'unmount') wrapper.unmount()
      else transitionAuthSessionScope('replacement-fixture')
      if (outcome === 'resolve') pending.resolve({ success: true, message: 'old' })
      else pending.reject(new Error('Old request failed'))
      await flushPromises()

      expect(signal?.aborted).toBe(true)
      expect(wrapper.emitted('verified')).toBeUndefined()
    })
  })
})
