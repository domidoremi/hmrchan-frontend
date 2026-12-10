import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

const testState = vi.hoisted(() => ({
  twoFactorService: {
    getStatus: vi.fn(),
    updateWebAuthnCredential: vi.fn(),
    deleteWebAuthnCredential: vi.fn(),
    setup: vi.fn(),
    verify: vi.fn(),
    disable: vi.fn(),
    regenerateBackupCodes: vi.fn(),
    beginWebAuthnRegistration: vi.fn(),
    finishWebAuthnRegistration: vi.fn(),
  },
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
  createWebAuthnCredential: vi.fn(),
  serializePublicKeyCredential: vi.fn(),
}))

const authSessionState = reactive({
  user: { id: 'user-a' },
  isLoggingOut: false,
})

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: { value: 'en' },
  }),
}))

vi.mock('@/api', () => ({
  twoFactorService: testState.twoFactorService,
  ApiError: class ApiError extends Error {},
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => authSessionState,
  useToastStore: () => testState.toastStore,
}))

vi.mock('@/utils/webauthn', () => ({
  createWebAuthnCredential: testState.createWebAuthnCredential,
  isWebAuthnSupported: vi.fn(() => true),
  serializePublicKeyCredential: testState.serializePublicKeyCredential,
}))

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: defineComponent({ name: 'AnimatedIcon', template: '<span data-testid="icon" />' }),
}))

import ProfileSecurityMfaSection from '../ProfileSecurityMfaSection.vue'

enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllGlobals())

const passkeyCredential = {
  id: 'credential-1',
  device_name: 'Laptop',
  created_at: '2026-04-20T00:00:00.000Z',
  last_used_at: '2026-04-20T01:00:00.000Z',
  transports: ['internal', 'usb'],
  discoverable: true,
  backup_eligible: true,
  backup_state: false,
  authenticator_attachment: 'platform',
}

function statusResponse(overrides: Record<string, unknown> = {}) {
  return {
    enabled: true,
    totp_enabled: false,
    totp_pending_setup: false,
    has_backup_codes: false,
    methods: ['webauthn'],
    webauthn_credentials: [passkeyCredential],
    ...overrides,
  }
}

function mountSection() {
  return mount(ProfileSecurityMfaSection, {
    props: {
      profile: null,
      authUser: null,
    },
    global: {
      mocks: {
        $t: (key: string) => key,
      },
      stubs: {
        Button: defineComponent({
          name: 'UiButtonStub',
          props: ['disabled', 'loading', 'size', 'type', 'variant'],
          emits: ['click'],
          template:
            '<button :disabled="disabled || loading" type="button" @click="$emit(\'click\')"><slot /></button>',
        }),
        Input: defineComponent({
          name: 'UiInputStub',
          props: ['modelValue', 'value', 'type', 'placeholder', 'ariaLabel'],
          emits: ['update:modelValue', 'input'],
          template:
            '<input :value="modelValue ?? value" @input="$emit(\'update:modelValue\', $event.target.value); $emit(\'input\', $event)" />',
        }),
      },
    },
  })
}

describe('ProfileSecurityMfaSection', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
    authSessionState.user.id = 'user-a'
    authSessionState.isLoggingOut = false
    transitionAuthSessionScope('user-a')
    vi.stubGlobal('PublicKeyCredential', class MockPublicKeyCredential {})
    testState.twoFactorService.beginWebAuthnRegistration.mockResolvedValue({
      ceremony_id: 'ceremony',
      options: { challenge: 'registration-challenge' },
    })
    testState.twoFactorService.finishWebAuthnRegistration.mockResolvedValue(passkeyCredential)
    testState.createWebAuthnCredential.mockResolvedValue(new PublicKeyCredential())
    testState.serializePublicKeyCredential.mockReturnValue({ id: 'created-credential' })
    testState.twoFactorService.getStatus.mockResolvedValue(statusResponse())
    testState.twoFactorService.updateWebAuthnCredential.mockResolvedValue(passkeyCredential)
    testState.twoFactorService.deleteWebAuthnCredential.mockResolvedValue({ success: true })
    testState.toastStore.success.mockReset()
    testState.toastStore.error.mockReset()
    testState.toastStore.warning.mockReset()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })

  async function startRegistration(wrapper: ReturnType<typeof mountSection>) {
    const button = wrapper
      .findAll('button')
      .find((item) => item.text().includes('profile.passkeyAddAction'))
    expect(button).toBeDefined()
    await button!.trigger('click')
    await flushPromises()
    return button!
  }

  it('registers a passkey with one cancellation signal through every step', async () => {
    const wrapper = mountSection()
    await flushPromises()
    await wrapper.get('.passkey-device-input').setValue('Work laptop')

    await startRegistration(wrapper)

    const signal = testState.twoFactorService.beginWebAuthnRegistration.mock.calls[0]?.[1]?.signal
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal.aborted).toBe(false)
    expect(testState.twoFactorService.beginWebAuthnRegistration).toHaveBeenCalledWith(
      'Work laptop',
      { signal }
    )
    expect(testState.createWebAuthnCredential).toHaveBeenCalledExactlyOnceWith(
      { challenge: 'registration-challenge' },
      { signal }
    )
    expect(testState.twoFactorService.finishWebAuthnRegistration).toHaveBeenCalledExactlyOnceWith(
      'ceremony',
      { id: 'created-credential' },
      'Work laptop',
      { signal }
    )
    expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith(
      'profile.passkeyAddSuccess'
    )
    expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.passkey-device-input').element).toHaveProperty('value', '')
  })

  const registrationStages = ['options', 'credential', 'completion'] as const
  it.each(
    registrationStages.flatMap((stage) => [false, true].map((reject) => ({ stage, reject })))
  )('stops a late $stage result after unmount (reject: $reject)', async ({ stage, reject }) => {
    const pending = Promise.withResolvers<unknown>()
    const request = {
      options: testState.twoFactorService.beginWebAuthnRegistration,
      credential: testState.createWebAuthnCredential,
      completion: testState.twoFactorService.finishWebAuthnRegistration,
    }[stage]
    request.mockReturnValueOnce(pending.promise)
    const wrapper = mountSection()
    await flushPromises()
    await startRegistration(wrapper)
    const signal = testState.twoFactorService.beginWebAuthnRegistration.mock.calls[0]?.[1]?.signal

    wrapper.unmount()
    expect(signal.aborted).toBe(true)
    if (reject) pending.reject(new Error('Registration failed after unmount'))
    else if (stage === 'credential') pending.resolve(new PublicKeyCredential())
    else if (stage === 'completion') pending.resolve(passkeyCredential)
    else pending.resolve({ ceremony_id: 'late-ceremony', options: {} })
    await flushPromises()

    const credentialCallCount = testState.createWebAuthnCredential.mock.calls.length
    const completionCallCount =
      testState.twoFactorService.finishWebAuthnRegistration.mock.calls.length
    expect(credentialCallCount).toBe(stage === 'options' ? 0 : 1)
    expect(completionCallCount).toBe(stage === 'completion' ? 1 : 0)
    expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(1)
    expect(testState.toastStore.success).not.toHaveBeenCalled()
    expect(testState.toastStore.error).not.toHaveBeenCalled()
  })

  it.each(registrationStages)(
    'reports a current %s failure and allows another attempt',
    async (stage) => {
      const request = {
        options: testState.twoFactorService.beginWebAuthnRegistration,
        credential: testState.createWebAuthnCredential,
        completion: testState.twoFactorService.finishWebAuthnRegistration,
      }[stage]
      request.mockRejectedValueOnce(new Error('Registration failed'))
      const wrapper = mountSection()
      await flushPromises()

      const registrationButton = await startRegistration(wrapper)

      expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith(
        'auth.error.webauthnRegistrationFailed'
      )
      expect(registrationButton.attributes('disabled')).toBeUndefined()
      expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(1)
      await startRegistration(wrapper)
      expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith(
        'profile.passkeyAddSuccess'
      )
    }
  )

  it.each(['account switch', 'logout', 'session transition'] as const)(
    'cancels credential creation on %s and ignores its late result',
    async (change) => {
      const pendingCredential = Promise.withResolvers<Credential | null>()
      testState.createWebAuthnCredential.mockReturnValueOnce(pendingCredential.promise)
      const wrapper = mountSection()
      await flushPromises()
      await startRegistration(wrapper)
      const signal = testState.createWebAuthnCredential.mock.calls[0]?.[1]?.signal

      if (change === 'account switch') authSessionState.user.id = 'user-b'
      else if (change === 'logout') authSessionState.isLoggingOut = true
      else transitionAuthSessionScope('user-a')

      expect(signal.aborted).toBe(true)
      pendingCredential.resolve(new PublicKeyCredential())
      await flushPromises()

      expect(testState.twoFactorService.finishWebAuthnRegistration).not.toHaveBeenCalled()
      expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(1)
      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('does not clear a newer registration when an older attempt settles', async () => {
    const oldCredential = Promise.withResolvers<Credential | null>()
    const newCredential = Promise.withResolvers<Credential | null>()
    testState.createWebAuthnCredential
      .mockReturnValueOnce(oldCredential.promise)
      .mockReturnValueOnce(newCredential.promise)
    const wrapper = mountSection()
    await flushPromises()
    await startRegistration(wrapper)
    authSessionState.user.id = 'user-b'
    await flushPromises()
    const registrationButton = await startRegistration(wrapper)

    oldCredential.reject(new Error('Old registration rejected'))
    await flushPromises()
    expect(registrationButton.attributes('disabled')).toBeDefined()
    expect(testState.toastStore.error).not.toHaveBeenCalled()

    newCredential.resolve(new PublicKeyCredential())
    await flushPromises()
    expect(testState.twoFactorService.finishWebAuthnRegistration).toHaveBeenCalledTimes(1)
    expect(registrationButton.attributes('disabled')).toBeUndefined()
  })

  it('does not start registration while logout is pending', async () => {
    const wrapper = mountSection()
    await flushPromises()
    authSessionState.isLoggingOut = true

    await startRegistration(wrapper)

    expect(testState.twoFactorService.beginWebAuthnRegistration).not.toHaveBeenCalled()
    expect(testState.createWebAuthnCredential).not.toHaveBeenCalled()
    expect(testState.toastStore.error).not.toHaveBeenCalled()
  })

  it('renders passkey metadata from 2FA status', async () => {
    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.text()).toContain('Laptop')
    expect(wrapper.text()).toContain('profile.passkeyDiscoverable')
    expect(wrapper.text()).toContain('common.yes')
    expect(wrapper.text()).toContain('profile.passkeyAttachmentPlatform')
    expect(wrapper.text()).toContain('internal, usb')
  })

  it('renames and deletes passkeys then refreshes status', async () => {
    const wrapper = mountSection()
    await flushPromises()

    const renameInput = wrapper.find('.passkey-rename-input')
    expect(renameInput.exists()).toBe(true)
    await renameInput.setValue('Work laptop')

    const saveButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('common.save'))
    expect(saveButton).toBeDefined()
    await saveButton!.trigger('click')
    await flushPromises()

    expect(testState.twoFactorService.updateWebAuthnCredential).toHaveBeenCalledWith(
      'credential-1',
      'Work laptop'
    )

    const deleteButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('common.delete'))
    expect(deleteButton).toBeDefined()
    await deleteButton!.trigger('click')
    await flushPromises()

    expect(testState.twoFactorService.deleteWebAuthnCredential).toHaveBeenCalledWith('credential-1')
    expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(3)
  })
})
