import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import VerificationDialog from '../VerificationDialog.vue'
import { closeVerificationDialog, openVerificationDialog } from '@/api/verificationState'
import { captureAuthSessionSnapshot } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

const mocks = vi.hoisted(() => ({
  verifyIdentity: vi.fn(),
  resolveVerification: vi.fn(),
  dismissVerification: vi.fn(),
  clearAuthRuntimeSession: vi.fn(),
}))

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  authService: { verifyIdentity: mocks.verifyIdentity },
}))
vi.mock('@/api/verificationBridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/verificationBridge')>()),
  resolveVerification: mocks.resolveVerification,
  dismissVerification: mocks.dismissVerification,
  isUnauthenticatedVerificationError: () => false,
}))
vi.mock('@/api/client/auth-runtime', () => ({
  clearAuthRuntimeSession: mocks.clearAuthRuntimeSession,
}))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key, te: () => true }),
}))

function renderVerification() {
  openVerificationDialog({ action: 'export_data' })
  return mount(VerificationDialog, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        Dialog: { template: '<section><slot /><slot name="footer" /></section>' },
      },
    },
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  closeVerificationDialog()
  mocks.verifyIdentity.mockResolvedValue({ verification_token: 'fixture-token', verified: true })
})

afterEach(closeVerificationDialog)

describe('VerificationDialog request lifecycle', () => {
  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'does not submit Enter handled by the input method (%j)',
    async (keyboard) => {
      const wrapper = renderVerification()
      await wrapper.get('[aria-pressed]').trigger('click')
      const input = wrapper.get('input')
      await input.setValue('fixture-value')
      await input.trigger('keydown', { key: 'Enter', ...keyboard })
      await input.trigger('keyup', { key: 'Enter', ...keyboard })
      await flushPromises()

      expect(mocks.verifyIdentity).not.toHaveBeenCalled()
      expect(mocks.resolveVerification).not.toHaveBeenCalled()
    }
  )

  it('keeps confirmed composition text until a separate Enter press submits it', async () => {
    const wrapper = renderVerification()
    await wrapper.get('[aria-pressed]').trigger('click')
    const input = wrapper.get<HTMLInputElement>('input')
    await input.trigger('compositionstart')
    input.element.value = 'queren'
    await input.trigger('input', { isComposing: true })
    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    input.element.value = '确认文本'
    await input.trigger('compositionend')
    await input.trigger('keyup', { key: 'Enter' })
    await flushPromises()

    expect(mocks.verifyIdentity).not.toHaveBeenCalled()
    expect(input.element.value).toBe('确认文本')

    await input.trigger('keydown', { key: 'Enter' })
    await input.trigger('keyup', { key: 'Enter' })
    await flushPromises()
    expect(mocks.verifyIdentity).toHaveBeenCalledExactlyOnceWith(
      '确认文本',
      'export_data',
      undefined,
      expect.objectContaining({ skipErrorToast: true })
    )
    expect(mocks.resolveVerification).toHaveBeenCalledOnce()
  })

  it('does not resubmit when Enter keydown repeats after a response', async () => {
    const wrapper = renderVerification()
    const input = wrapper.get('input')
    await input.setValue('fixture-value')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(mocks.verifyIdentity).toHaveBeenCalledOnce()

    await input.trigger('keydown', { key: 'Enter', repeat: true })
    await input.trigger('keyup', { key: 'Enter' })
    await flushPromises()
    expect(mocks.verifyIdentity).toHaveBeenCalledOnce()
  })

  it('still submits when the confirmation button is clicked', async () => {
    const wrapper = renderVerification()
    await wrapper.get('input').setValue('fixture-value')
    await wrapper.get('button.btn-default').trigger('click')
    await flushPromises()

    expect(mocks.verifyIdentity).toHaveBeenCalledExactlyOnceWith(
      'fixture-value',
      'export_data',
      undefined,
      expect.objectContaining({ skipErrorToast: true })
    )
    expect(mocks.resolveVerification).toHaveBeenCalledOnce()
  })

  it.each([
    { name: 'leading spaces', value: '  fixture-value' },
    { name: 'trailing spaces', value: 'fixture-value  ' },
    { name: 'surrounding spaces', value: '  fixture-value  ' },
    { name: 'Unicode whitespace', value: '\u3000fixture-value\u00a0' },
  ])('preserves $name in the submitted credential', async ({ value }) => {
    const wrapper = renderVerification()
    await wrapper.get('input').setValue(value)
    await wrapper.get('input').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(mocks.verifyIdentity).toHaveBeenCalledExactlyOnceWith(
      value,
      'export_data',
      undefined,
      expect.objectContaining({ skipErrorToast: true })
    )
    expect(mocks.resolveVerification).toHaveBeenCalledOnce()
  })

  it.each(['', '   ', '\u3000\u00a0'])('does not submit blank input %j', async (value) => {
    const wrapper = renderVerification()
    await wrapper.get('input').setValue(value)
    await wrapper.get('input').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(mocks.verifyIdentity).not.toHaveBeenCalled()
    expect(mocks.resolveVerification).not.toHaveBeenCalled()
  })

  it('submits the current action once and resolves the current result', async () => {
    const pending = Promise.withResolvers<{ verification_token: string; verified: boolean }>()
    mocks.verifyIdentity.mockReturnValueOnce(pending.promise)
    const wrapper = renderVerification()
    await wrapper.get('input').setValue('fixture-value')
    await wrapper.get('input').trigger('keydown', { key: 'Enter' })
    await wrapper.get('input').trigger('keydown', { key: 'Enter' })

    expect(mocks.verifyIdentity).toHaveBeenCalledExactlyOnceWith(
      'fixture-value',
      'export_data',
      undefined,
      expect.objectContaining({ skipErrorToast: true })
    )
    pending.resolve({ verification_token: 'fixture-token', verified: true })
    await flushPromises()
    expect(mocks.resolveVerification).toHaveBeenCalledExactlyOnceWith(
      {
        verificationToken: 'fixture-token',
        action: 'export_data',
      },
      captureAuthSessionSnapshot()
    )
  })

  it.each(['close', 'replace request', 'unmount'])(
    'cancels the pending verification on %s and ignores its late success',
    async (change) => {
      const pending = Promise.withResolvers<{ verification_token: string }>()
      mocks.verifyIdentity.mockReturnValueOnce(pending.promise)
      const wrapper = renderVerification()
      await wrapper.get('input').setValue('fixture-value')
      await wrapper.get('input').trigger('keydown', { key: 'Enter' })
      const config = mocks.verifyIdentity.mock.calls[0]![3] as { signal?: AbortSignal }

      if (change === 'close') closeVerificationDialog()
      else if (change === 'replace request') openVerificationDialog({ action: 'revoke_sessions' })
      else wrapper.unmount()
      await flushPromises()
      expect(config.signal?.aborted).toBe(true)

      pending.resolve({ verification_token: 'old-token' })
      await flushPromises()
      expect(mocks.resolveVerification).not.toHaveBeenCalled()
      expect(mocks.clearAuthRuntimeSession).not.toHaveBeenCalled()
    }
  )

  it('preserves a replacement form and its pending state when the old request settles', async () => {
    const first = Promise.withResolvers<{ verification_token: string }>()
    const second = Promise.withResolvers<{ verification_token: string }>()
    mocks.verifyIdentity.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const wrapper = renderVerification()
    await wrapper.get('input').setValue('first-value')
    await wrapper.get('input').trigger('keydown', { key: 'Enter' })
    openVerificationDialog({ action: 'revoke_sessions' })
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('')
    await wrapper.get('input').setValue('second-value')
    await wrapper.get('input').trigger('keydown', { key: 'Enter' })

    first.reject(new Error('old failure'))
    await flushPromises()
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('second-value')
    await wrapper.get('input').trigger('keydown', { key: 'Enter' })
    expect(mocks.verifyIdentity).toHaveBeenCalledTimes(2)

    second.resolve({ verification_token: 'current-token' })
    await flushPromises()
    expect(mocks.resolveVerification).toHaveBeenCalledExactlyOnceWith(
      {
        verificationToken: 'current-token',
        action: 'revoke_sessions',
      },
      captureAuthSessionSnapshot()
    )
  })

  it('keeps the current draft on failure and allows a retry', async () => {
    mocks.verifyIdentity.mockRejectedValueOnce(new Error('offline'))
    const wrapper = renderVerification()
    await wrapper.get('input').setValue('fixture-value')
    await wrapper.get('input').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.get('.field-error').text()).toBe('common.error')
    expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('fixture-value')

    await wrapper.get('input').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(mocks.verifyIdentity).toHaveBeenCalledTimes(2)
    expect(mocks.resolveVerification).toHaveBeenCalledOnce()
  })
})
