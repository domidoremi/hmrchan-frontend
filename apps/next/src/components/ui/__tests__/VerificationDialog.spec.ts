import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import type { authService, VerificationTokenResponse } from '@/api/authService'
import { closeVerificationDialog, openVerificationDialog } from '@/api/verificationState'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import VerificationDialog from '../VerificationDialog.vue'

const verificationMocks = vi.hoisted(() => ({
  verify: vi.fn<typeof authService.verifyIdentity>(),
  resolve: vi.fn(),
  dismiss: vi.fn(),
  unauthenticated: vi.fn<(error: ApiError) => boolean>(),
  clearSession: vi.fn(),
}))

vi.mock('@/api', async () => {
  const { ApiError } = await import('@/api/client/error-mapping')
  return { ApiError, authService: { verifyIdentity: verificationMocks.verify } }
})
vi.mock('@/api/verificationBridge', () => ({
  resolveVerification: verificationMocks.resolve,
  dismissVerification: verificationMocks.dismiss,
  isUnauthenticatedVerificationError: verificationMocks.unauthenticated,
}))
vi.mock('@/api/client/auth-runtime', () => ({
  clearAuthRuntimeSession: verificationMocks.clearSession,
}))

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.resetAllMocks()
  closeVerificationDialog()
  transitionAuthSessionScope('verification-fixture')
})

afterEach(() => {
  closeVerificationDialog()
})

function mountDialog() {
  openVerificationDialog({ action: 'export_data' })
  return mount(VerificationDialog, {
    global: {
      plugins: [
        createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false }),
      ],
      stubs: {
        Dialog: {
          props: ['isOpen'],
          template: '<div v-if="isOpen"><slot /><slot name="footer" /></div>',
        },
      },
    },
  })
}

function confirmButton(wrapper: VueWrapper) {
  const button = wrapper.findAll('button').find((node) => node.text() === 'common.confirm')
  if (!button) throw new Error('Missing verification confirmation button')
  return button
}

async function submit(wrapper: VueWrapper) {
  await wrapper.get('input').setValue('fixture value')
  await confirmButton(wrapper).trigger('click')
}

function settle(
  pending: ReturnType<typeof Promise.withResolvers<VerificationTokenResponse>>,
  outcome: 'resolve' | 'reject'
) {
  if (outcome === 'resolve') pending.resolve({ verification_token: 'old-fixture-token' })
  else pending.reject(new ApiError('Old request expired', 401, 'UNAUTHENTICATED'))
}

describe('VerificationDialog request lifecycle', () => {
  it.each([' fixture-password', 'fixture-password ', ' fixture-password '])(
    'preserves the exact password %j when verifying identity',
    async (password) => {
      verificationMocks.verify.mockResolvedValue({ verification_token: 'fixture-token' })
      const wrapper = mountDialog()
      await wrapper.get('input').setValue(password)
      await confirmButton(wrapper).trigger('click')
      await flushPromises()

      expect(verificationMocks.verify).toHaveBeenCalledExactlyOnceWith(
        password,
        'export_data',
        undefined,
        { skipErrorToast: true, signal: expect.any(AbortSignal) }
      )
      expect(verificationMocks.resolve).toHaveBeenCalledTimes(1)
    }
  )

  it.each(['', '   '])('does not submit an empty password %j via Enter', async (password) => {
    const wrapper = mountDialog()
    await wrapper.get('input').setValue(password)
    await wrapper.get('input').trigger('keydown', { key: 'Enter' })
    await wrapper.get('input').trigger('keyup', { key: 'Enter' })
    await flushPromises()

    expect(confirmButton(wrapper).element.disabled).toBe(true)
    expect(verificationMocks.verify).not.toHaveBeenCalled()
    expect(verificationMocks.resolve).not.toHaveBeenCalled()
  })

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'does not submit a composing Enter with %j',
    async (composition) => {
      verificationMocks.verify.mockResolvedValue({ verification_token: 'fixture-token' })
      const wrapper = mountDialog()
      await wrapper.get('.password-toggle').trigger('click')
      const input = wrapper.get('input')
      expect(input.attributes('type')).toBe('text')
      await input.setValue('fixture value')
      const events = ['keydown', 'keyup'].map(
        (type) =>
          new KeyboardEvent(type, {
            key: 'Enter',
            bubbles: true,
            cancelable: true,
            ...composition,
          })
      )
      for (const event of events) input.element.dispatchEvent(event)
      await flushPromises()

      expect(verificationMocks.verify).not.toHaveBeenCalled()
      expect(verificationMocks.resolve).not.toHaveBeenCalled()
      expect(events.every((event) => !event.defaultPrevented)).toBe(true)
      expect(input.element.value).toBe('fixture value')

      await input.trigger('keydown', { key: 'Enter' })
      await input.trigger('keyup', { key: 'Enter' })
      await flushPromises()
      expect(verificationMocks.verify).toHaveBeenCalledExactlyOnceWith(
        'fixture value',
        'export_data',
        undefined,
        { skipErrorToast: true, signal: expect.any(AbortSignal) }
      )
      expect(verificationMocks.resolve).toHaveBeenCalledTimes(1)
    }
  )

  it('does not submit when releasing Enter after composition ends', async () => {
    verificationMocks.verify.mockResolvedValue({ verification_token: 'fixture-token' })
    const wrapper = mountDialog()
    await wrapper.get('.password-toggle').trigger('click')
    const input = wrapper.get('input')
    await input.setValue('fixture value')
    await input.trigger('compositionstart')
    input.element.value = 'composed fixture value'
    await input.trigger('input')
    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    await input.trigger('compositionend')
    await input.trigger('keyup', { key: 'Enter', isComposing: false })
    await flushPromises()

    expect(verificationMocks.verify).not.toHaveBeenCalled()
    expect(verificationMocks.resolve).not.toHaveBeenCalled()
    expect(input.element.value).toBe('composed fixture value')

    await input.trigger('keydown', { key: 'Enter' })
    await input.trigger('keyup', { key: 'Enter' })
    await flushPromises()
    expect(verificationMocks.verify).toHaveBeenCalledExactlyOnceWith(
      'composed fixture value',
      'export_data',
      undefined,
      { skipErrorToast: true, signal: expect.any(AbortSignal) }
    )
    expect(verificationMocks.resolve).toHaveBeenCalledTimes(1)

    await input.trigger('keydown', { key: 'Enter', repeat: true })
    await input.trigger('keyup', { key: 'Enter' })
    await flushPromises()
    expect(verificationMocks.verify).toHaveBeenCalledTimes(1)
  })

  it('resolves the current verification with its response metadata', async () => {
    verificationMocks.verify.mockResolvedValue({
      verified: true,
      verification_token: ' fixture-token ',
      expires_in: 120,
      step_up_required: true,
      current_device_trusted: false,
    })
    const wrapper = mountDialog()
    await submit(wrapper)
    await flushPromises()

    expect(verificationMocks.resolve.mock.calls[0]?.[0]).toEqual({
      verificationToken: 'fixture-token',
      action: 'export_data',
      expiresIn: 120,
      stepUpRequired: true,
      currentDeviceTrusted: false,
    })
    expect(verificationMocks.resolve).toHaveBeenCalledTimes(1)
    expect(confirmButton(wrapper).element.disabled).toBe(false)
  })

  it('shows a current request error and permits retrying', async () => {
    verificationMocks.verify.mockRejectedValueOnce(new ApiError('Try again', 503))
    const wrapper = mountDialog()
    expect(wrapper.get('input').attributes('aria-describedby')).toBeUndefined()
    await submit(wrapper)
    await flushPromises()

    const error = wrapper.get('[role="alert"]')
    expect(error.text()).toBe('Try again')
    expect(error.attributes('id')).toBeTruthy()
    expect(wrapper.get('input').attributes('aria-describedby')?.split(' ')).toContain(
      error.attributes('id')
    )
    expect(confirmButton(wrapper).element.disabled).toBe(false)
    expect(verificationMocks.resolve).not.toHaveBeenCalled()
    expect(verificationMocks.clearSession).not.toHaveBeenCalled()

    verificationMocks.verify.mockResolvedValueOnce({ verification_token: 'retry-fixture-token' })
    await confirmButton(wrapper).trigger('click')
    await flushPromises()
    expect(verificationMocks.resolve).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('input').attributes('aria-describedby')).toBeUndefined()
  })

  describe.each([
    { name: 'closing and reopening', close: true },
    { name: 'replacing the open request', close: false },
  ])('$name', ({ close }) => {
    it.each(['resolve', 'reject'] as const)(
      'ignores an old %s without ending the replacement submission',
      async (outcome) => {
        const old = Promise.withResolvers<VerificationTokenResponse>()
        const current = Promise.withResolvers<VerificationTokenResponse>()
        verificationMocks.verify
          .mockReturnValueOnce(old.promise)
          .mockReturnValueOnce(current.promise)
        verificationMocks.unauthenticated.mockReturnValue(true)
        const wrapper = mountDialog()
        await submit(wrapper)
        const oldSignal = verificationMocks.verify.mock.calls[0]?.[3]?.signal

        if (close) closeVerificationDialog()
        openVerificationDialog({ action: 'change_email', resourceId: 'fixture-resource' })
        await nextTick()
        expect(wrapper.get('input').element.value).toBe('')
        await submit(wrapper)
        expect(verificationMocks.verify).toHaveBeenCalledTimes(2)

        settle(old, outcome)
        await flushPromises()

        expect(oldSignal?.aborted).toBe(true)
        expect(verificationMocks.resolve).not.toHaveBeenCalled()
        expect(verificationMocks.clearSession).not.toHaveBeenCalled()
        expect(wrapper.find('.field-error').exists()).toBe(false)
        expect(confirmButton(wrapper).element.disabled).toBe(true)
        await confirmButton(wrapper).trigger('click')
        expect(verificationMocks.verify).toHaveBeenCalledTimes(2)

        current.resolve({ verification_token: 'current-fixture-token' })
        await flushPromises()
        expect(verificationMocks.resolve.mock.calls[0]?.[0]).toEqual({
          verificationToken: 'current-fixture-token',
          action: 'change_email',
          resourceId: 'fixture-resource',
        })
        expect(verificationMocks.resolve).toHaveBeenCalledTimes(1)
        expect(confirmButton(wrapper).element.disabled).toBe(false)
      }
    )
  })

  describe.each(['unmount', 'session change'] as const)('after %s', (end) => {
    it.each(['resolve', 'reject'] as const)('ignores a late %s', async (outcome) => {
      const pending = Promise.withResolvers<VerificationTokenResponse>()
      verificationMocks.verify.mockReturnValue(pending.promise)
      verificationMocks.unauthenticated.mockReturnValue(true)
      const wrapper = mountDialog()
      await submit(wrapper)
      const signal = verificationMocks.verify.mock.calls[0]?.[3]?.signal

      if (end === 'unmount') wrapper.unmount()
      else transitionAuthSessionScope('replacement-fixture')
      settle(pending, outcome)
      await flushPromises()

      expect(verificationMocks.resolve).not.toHaveBeenCalled()
      expect(verificationMocks.clearSession).not.toHaveBeenCalled()
      expect(signal?.aborted).toBe(true)
    })
  })

  it('releases the pending state when the session changes before the old response settles', async () => {
    const pending = Promise.withResolvers<VerificationTokenResponse>()
    verificationMocks.verify.mockReturnValue(pending.promise)
    const wrapper = mountDialog()
    await submit(wrapper)
    expect(confirmButton(wrapper).element.disabled).toBe(true)

    transitionAuthSessionScope('replacement-fixture')
    await nextTick()
    expect(confirmButton(wrapper).element.disabled).toBe(false)

    pending.reject(new ApiError('Old request failed', 503))
    await flushPromises()
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(confirmButton(wrapper).element.disabled).toBe(false)
  })
})
