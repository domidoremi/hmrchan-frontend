import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ensureVerificationToken } from '@/api/verificationBridge'
import ProfileSecurityCredentialsSection from '../ProfileSecurityCredentialsSection.vue'

const testState = vi.hoisted(() => ({
  ensureVerificationToken: vi.fn<typeof ensureVerificationToken>(),
  fetchCurrentUser: vi.fn<() => Promise<void>>(),
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('@/api', () => ({
  ApiError: class ApiError extends Error {},
}))

vi.mock('@/api/verificationBridge', () => ({
  ensureVerificationToken: testState.ensureVerificationToken,
  isVerificationCancelledError: () => false,
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => ({ fetchCurrentUser: testState.fetchCurrentUser }),
  useToastStore: () => ({ success: testState.success, error: testState.error }),
}))

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span />' },
}))

enableAutoUnmount(afterEach)

function mountSection() {
  return mount(ProfileSecurityCredentialsSection, {
    props: {
      profile: {
        id: 'user-a',
        username: 'reader',
        email: 'reader@example.com',
        identity_provider: 'local',
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
      },
    },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        EmailVerifyDialog: {
          props: ['isOpen', 'action', 'verificationToken'],
          template: '<div v-if="isOpen" data-testid="verification-dialog" />',
        },
      },
    },
  })
}

describe.each(['change_password', 'change_email'] as const)(
  'Credential verification lifecycle (%s)',
  (action) => {
    beforeEach(() => {
      vi.resetAllMocks()
      testState.fetchCurrentUser.mockResolvedValue(undefined)
    })

    async function submit(wrapper: ReturnType<typeof mountSection>) {
      if (action === 'change_password') {
        await wrapper.get('#security-current-password').setValue('Current-example-1')
        await wrapper.get('#security-new-password').setValue('Next-example-2')
        await wrapper.get('#security-confirm-password').setValue('Next-example-2')
        await wrapper.get('.password-section form').trigger('submit')
      } else {
        await wrapper.get('#security-new-email').setValue('next@example.com')
        await wrapper.get('#security-email-password').setValue('Current-example-1')
        await wrapper.get('.email-section form').trigger('submit')
      }
      expect(testState.ensureVerificationToken).toHaveBeenCalledExactlyOnceWith(action, {
        password: 'Current-example-1',
      })
    }

    it('does not report a verification failure after the form is unmounted', async () => {
      const response = Promise.withResolvers<string>()
      testState.ensureVerificationToken.mockReturnValueOnce(response.promise)
      const wrapper = mountSection()
      await submit(wrapper)

      wrapper.unmount()
      response.reject(new Error('Verification temporarily unavailable'))
      await flushPromises()

      expect(testState.error).not.toHaveBeenCalled()
      expect(testState.success).not.toHaveBeenCalled()
      expect(testState.fetchCurrentUser).not.toHaveBeenCalled()
      expect(wrapper.emitted('refreshed')).toBeUndefined()
    })

    it('reports a current failure and allows the form to retry', async () => {
      const response = Promise.withResolvers<string>()
      testState.ensureVerificationToken.mockReturnValueOnce(response.promise)
      const wrapper = mountSection()
      await submit(wrapper)

      response.reject(new Error('Verification temporarily unavailable'))
      await flushPromises()
      expect(testState.error).toHaveBeenCalledExactlyOnceWith('common.error')
      expect(wrapper.find('[data-testid="verification-dialog"]').exists()).toBe(false)

      testState.ensureVerificationToken.mockResolvedValueOnce('verification-token')
      const form = wrapper.get(
        action === 'change_password' ? '.password-section form' : '.email-section form'
      )
      expect(form.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
      await form.trigger('submit')
      await flushPromises()

      expect(testState.ensureVerificationToken).toHaveBeenCalledTimes(2)
      expect(wrapper.find('[data-testid="verification-dialog"]').exists()).toBe(true)
      expect(testState.error).toHaveBeenCalledTimes(1)
    })
  }
)
