import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import VerificationDialog from '../VerificationDialog.vue'
import { ApiError } from '@/api'
import type { authService, VerificationTokenResponse } from '@/api/authService'
import { closeVerificationDialog, openVerificationDialog } from '@/api/verificationState'
import { captureAuthSessionSnapshot, transitionAuthSessionScope } from '@/services/authSessionScope'

const mocks = vi.hoisted(() => ({
  verify: vi.fn<typeof authService.verifyIdentity>(),
  resolve: vi.fn(),
  dismiss: vi.fn(),
  unauthenticated: vi.fn<(error: ApiError) => boolean>(),
  clearSession: vi.fn(),
}))

vi.mock('@/api', async () => {
  const { ApiError } = await import('@/api/client/error-mapping')
  return { ApiError, authService: { verifyIdentity: mocks.verify } }
})
vi.mock('@/api/verificationBridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/verificationBridge')>()),
  resolveVerification: mocks.resolve,
  dismissVerification: mocks.dismiss,
  isUnauthenticatedVerificationError: mocks.unauthenticated,
}))
vi.mock('@/api/client/auth-runtime', () => ({
  clearAuthRuntimeSession: mocks.clearSession,
}))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key, te: () => true }),
}))

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.resetAllMocks()
  closeVerificationDialog()
  transitionAuthSessionScope('verification-fixture')
  mocks.verify.mockResolvedValue({ verification_token: 'fixture-token' })
})

afterEach(closeVerificationDialog)

function mountDialog() {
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

function confirmButton(wrapper: VueWrapper) {
  return wrapper.get<HTMLButtonElement>('button.btn-default')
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

describe('VerificationDialog response and session lifecycle', () => {
  it('resolves the current verification with normalized response metadata', async () => {
    mocks.verify.mockResolvedValue({
      verified: true,
      verification_token: ' fixture-token ',
      expires_in: 120,
      step_up_required: true,
      current_device_trusted: false,
    })
    const wrapper = mountDialog()
    await submit(wrapper)
    await flushPromises()

    expect(mocks.resolve).toHaveBeenCalledExactlyOnceWith(
      {
        verificationToken: 'fixture-token',
        action: 'export_data',
        expiresIn: 120,
        stepUpRequired: true,
        currentDeviceTrusted: false,
      },
      captureAuthSessionSnapshot()
    )
    expect(confirmButton(wrapper).element.disabled).toBe(false)
  })

  it('associates the current server error with the password input until retrying', async () => {
    mocks.verify.mockRejectedValueOnce(new ApiError('Try again', 503))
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
    expect(mocks.resolve).not.toHaveBeenCalled()
    expect(mocks.clearSession).not.toHaveBeenCalled()

    await confirmButton(wrapper).trigger('click')
    await flushPromises()
    expect(mocks.resolve).toHaveBeenCalledOnce()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('input').attributes('aria-describedby')).toBeUndefined()
  })

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'leaves native composing Enter events and input text intact (%j)',
    async (composition) => {
      const wrapper = mountDialog()
      const input = wrapper.get<HTMLInputElement>('input')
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

      expect(mocks.verify).not.toHaveBeenCalled()
      expect(events.every((event) => !event.defaultPrevented)).toBe(true)
      expect(input.element.value).toBe('fixture value')
    }
  )

  describe.each([
    { name: 'closing and reopening', close: true },
    { name: 'replacing the open request', close: false },
  ])('$name', ({ close }) => {
    it.each(['resolve', 'reject'] as const)(
      'ignores an old %s without releasing the replacement submission',
      async (outcome) => {
        const old = Promise.withResolvers<VerificationTokenResponse>()
        const current = Promise.withResolvers<VerificationTokenResponse>()
        mocks.verify.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
        mocks.unauthenticated.mockReturnValue(true)
        const wrapper = mountDialog()
        await submit(wrapper)
        const oldSignal = mocks.verify.mock.calls[0]?.[3]?.signal

        if (close) closeVerificationDialog()
        openVerificationDialog({ action: 'change_email', resourceId: 'fixture-resource' })
        await nextTick()
        expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('')
        await submit(wrapper)

        settle(old, outcome)
        await flushPromises()
        expect(oldSignal?.aborted).toBe(true)
        expect(mocks.resolve).not.toHaveBeenCalled()
        expect(mocks.clearSession).not.toHaveBeenCalled()
        expect(wrapper.find('.field-error').exists()).toBe(false)
        expect(confirmButton(wrapper).element.disabled).toBe(true)
        await confirmButton(wrapper).trigger('click')
        expect(mocks.verify).toHaveBeenCalledTimes(2)

        current.resolve({ verification_token: 'current-fixture-token' })
        await flushPromises()
        expect(mocks.resolve).toHaveBeenCalledExactlyOnceWith(
          {
            verificationToken: 'current-fixture-token',
            action: 'change_email',
            resourceId: 'fixture-resource',
          },
          captureAuthSessionSnapshot()
        )
        expect(confirmButton(wrapper).element.disabled).toBe(false)
      }
    )
  })

  it.each(['resolve', 'reject'] as const)(
    'releases busy immediately on a session change and ignores its late %s',
    async (outcome) => {
      const pending = Promise.withResolvers<VerificationTokenResponse>()
      mocks.verify.mockReturnValueOnce(pending.promise)
      mocks.unauthenticated.mockReturnValue(true)
      const wrapper = mountDialog()
      await submit(wrapper)
      const signal = mocks.verify.mock.calls[0]?.[3]?.signal
      expect(confirmButton(wrapper).element.disabled).toBe(true)

      transitionAuthSessionScope('replacement-fixture')
      await nextTick()
      expect(signal?.aborted).toBe(true)
      expect(confirmButton(wrapper).element.disabled).toBe(false)

      settle(pending, outcome)
      await flushPromises()
      expect(mocks.resolve).not.toHaveBeenCalled()
      expect(mocks.clearSession).not.toHaveBeenCalled()
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(confirmButton(wrapper).element.disabled).toBe(false)
    }
  )

  it('does not clear the session after an unmounted verification rejects', async () => {
    const pending = Promise.withResolvers<VerificationTokenResponse>()
    mocks.verify.mockReturnValueOnce(pending.promise)
    mocks.unauthenticated.mockReturnValue(true)
    const wrapper = mountDialog()
    await submit(wrapper)
    const signal = mocks.verify.mock.calls[0]?.[3]?.signal
    wrapper.unmount()

    settle(pending, 'reject')
    await flushPromises()
    expect(signal?.aborted).toBe(true)
    expect(mocks.resolve).not.toHaveBeenCalled()
    expect(mocks.clearSession).not.toHaveBeenCalled()
  })
})
