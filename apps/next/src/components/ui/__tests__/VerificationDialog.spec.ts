import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { authService, ApiError } from '@/api'
import { userService } from '@/api/userService'
import {
  clearVerificationToken,
  dismissVerification,
  getCachedVerificationToken,
  requestVerification,
  verificationDialogState,
} from '@/api/verificationBridge'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import VerificationDialog from '../VerificationDialog.vue'

const mocks = vi.hoisted(() => ({ verify: vi.fn(), clearAuth: vi.fn(), post: vi.fn() }))
vi.mock('@/api/client', () => ({ apiClient: { post: mocks.post } }))
vi.mock('@/api/authService', () => ({
  authService: { verifyIdentity: mocks.verify },
  ApiError: class ApiError extends Error {
    constructor(
      message: string,
      public status: number,
      public code?: string
    ) {
      super(message)
    }
  },
}))
vi.mock('@/api', () => import('@/api/authService'))
vi.mock('@/api/client/auth-runtime', () => ({ clearAuthRuntimeSession: mocks.clearAuth }))
vi.mock('@/utils/clientReporter', () => ({
  reportClientEvent: vi.fn(),
  reportClientError: vi.fn(),
}))
vi.mock('@/i18n', () => ({ default: { global: { t: (key: string) => key } } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key, te: () => true }) }))

function createDialog() {
  return mount(VerificationDialog, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        Dialog: { template: '<div><slot /><footer><slot name="footer" /></footer></div>' },
      },
    },
  })
}

enableAutoUnmount(afterEach)
afterEach(() => {
  dismissVerification()
  clearVerificationToken()
  vi.clearAllMocks()
})

describe('VerificationDialog', () => {
  it.each(['success', 'expired'])(
    'isolates a replacement dialog from a late %s response',
    async (outcome) => {
      const previous = Promise.withResolvers<{ verification_token: string }>()
      const current = Promise.withResolvers<{ verification_token: string }>()
      mocks.verify.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
      const first = requestVerification({ action: 'export_data' })
      const wrapper = createDialog()
      await wrapper.get('input').setValue('first input')
      await wrapper.get('footer button:last-child').trigger('click')
      const oldSignal = vi.mocked(authService.verifyIdentity).mock.calls[0]?.[3]?.signal
      transitionAuthSessionScope('next')
      const second = requestVerification({ action: 'export_data' })
      await nextTick()
      expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('')
      expect(oldSignal?.aborted).toBe(true)
      await expect(first).resolves.toBeNull()
      await wrapper.get('input').setValue('new input')
      await wrapper.get('footer button:last-child').trigger('click')
      if (outcome === 'success') previous.resolve({ verification_token: 'previous' })
      else previous.reject(new ApiError('Expired', 401, 'UNAUTHENTICATED'))
      await flushPromises()
      expect(mocks.clearAuth).not.toHaveBeenCalled()
      expect(getCachedVerificationToken('export_data')).toBeNull()
      expect(verificationDialogState.isOpen.value).toBe(true)
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(wrapper.get('footer button:last-child').attributes('disabled')).toBeDefined()
      current.resolve({ verification_token: 'current' })
      await expect(second).resolves.toMatchObject({ verificationToken: 'current' })
      expect(getCachedVerificationToken('export_data')).toBe('current')
    }
  )

  it.each(['export_data', 'delete_account'])(
    'stops %s before sending when its owner leaves during confirmation',
    async (action) => {
      const owner = new AbortController()
      const response = Promise.withResolvers<{ verification_token: string }>()
      mocks.verify.mockReturnValueOnce(response.promise)
      const result =
        action === 'export_data'
          ? userService.exportData({ signal: owner.signal })
          : userService.deleteAccount(undefined, { signal: owner.signal })
      const wrapper = createDialog()
      expect(verificationDialogState.currentRequest.value?.action).toBe(action)
      await wrapper.get('input').setValue('sample input')
      await wrapper.get('footer button:last-child').trigger('click')
      owner.abort()
      await expect(result).rejects.toBe(owner.signal.reason)
      expect(verificationDialogState.isOpen.value).toBe(false)
      expect(vi.mocked(authService.verifyIdentity).mock.calls[0]?.[3]?.signal?.aborted).toBe(true)
      response.resolve({ verification_token: 'late' })
      await flushPromises()
      expect(mocks.post).not.toHaveBeenCalled()
      expect(getCachedVerificationToken(action)).toBeNull()
    }
  )

  it('lets the user cancel a slow check without accepting its late response', async () => {
    const pending = Promise.withResolvers<{ verification_token: string }>()
    mocks.verify.mockReturnValueOnce(pending.promise)
    const result = requestVerification({ action: 'export_data' })
    const wrapper = createDialog()
    await wrapper.get('input').setValue('sample input')
    await wrapper.get('footer button:last-child').trigger('click')
    await wrapper.get('footer button:first-child').trigger('click')
    expect(verificationDialogState.isOpen.value).toBe(false)
    pending.resolve({ verification_token: 'late' })
    await flushPromises()
    await expect(result).resolves.toBeNull()
    expect(getCachedVerificationToken('export_data')).toBeNull()
  })

  it('keeps an unsuccessful confirmation open and permits exactly one retry', async () => {
    mocks.verify
      .mockResolvedValueOnce({ verified: false })
      .mockResolvedValueOnce({ verification_token: 'ok' })
    const result = requestVerification({ action: 'export_data' })
    const wrapper = createDialog()
    await wrapper.get('input').setValue('first input')
    await wrapper.get('footer button:last-child').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('auth.stepUp.invalidPassword')
    expect(getCachedVerificationToken('export_data')).toBeNull()
    await wrapper.get('input').setValue('second input')
    await wrapper.get('footer button:last-child').trigger('click')
    await expect(result).resolves.toMatchObject({ verificationToken: 'ok' })
    expect(mocks.verify).toHaveBeenCalledTimes(2)
  })
})
