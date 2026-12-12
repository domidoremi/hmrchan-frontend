import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authService } from '@/api'
import EmailVerifyDialog from '../EmailVerifyDialog.vue'

enableAutoUnmount(afterEach)
let pinia: Pinia

function verifyButton(wrapper: VueWrapper) {
  const button = wrapper.findAll('button').find((node) => node.text() === 'emailCode.verifyButton')
  if (!button) throw new Error('Missing verify button')
  return button
}

async function openCodeEntry() {
  const wrapper = mount(EmailVerifyDialog, {
    props: { isOpen: false, action: 'change_email', email: 'fixture@example.com' },
    global: {
      plugins: [
        createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false }),
      ],
      stubs: { Dialog: { template: '<div><slot /></div>' } },
    },
  })
  await wrapper.setProps({ isOpen: true })
  await wrapper.get('button').trigger('click')
  await flushPromises()
  const digits = wrapper.findAll('input')
  expect(digits).toHaveLength(6)
  for (const [index, digit] of digits.entries()) await digit.setValue(String(index + 1))
  await flushPromises()
  return wrapper
}

describe('EmailVerifyDialog code edits', () => {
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
})
