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
    testState.twoFactorService.setup.mockReset().mockResolvedValue({
      secret: 'totp-secret',
      otpauth_url: 'otpauth://test',
    })
    testState.twoFactorService.verify.mockReset().mockResolvedValue({
      enabled: true,
      methods: ['totp'],
      backup_codes: ['backup-code'],
    })
    testState.twoFactorService.updateWebAuthnCredential.mockResolvedValue(passkeyCredential)
    testState.twoFactorService.deleteWebAuthnCredential.mockResolvedValue({ success: true })
    testState.twoFactorService.regenerateBackupCodes.mockReset().mockResolvedValue({
      backup_codes: ['new-backup-code'],
    })
    testState.twoFactorService.disable
      .mockReset()
      .mockResolvedValue({ enabled: false, methods: [] })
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

  function actionButton(wrapper: ReturnType<typeof mountSection>, label: string) {
    const button = wrapper.findAll('button').find((item) => item.text().includes(label))
    expect(button).toBeDefined()
    return button!
  }

  async function prepareRecoveryForms(wrapper: ReturnType<typeof mountSection>) {
    const forms = {
      regenerate: wrapper.get('.two-factor-management-grid form:nth-child(1)'),
      disable: wrapper.get('.two-factor-management-grid form:nth-child(2)'),
    }
    await forms.regenerate.get('input').setValue(' 123456 ')
    await forms.disable.get('input').setValue(' 654321 ')
    return forms
  }

  it('clears MFA secrets and recovery codes when the account changes', async () => {
    const nextAccountStatus = Promise.withResolvers<ReturnType<typeof statusResponse>>()
    const wrapper = mountSection()
    await flushPromises()

    await actionButton(wrapper, 'profile.twoFactorSetupAction').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('totp-secret')
    await wrapper.get('.two-factor-setup input').setValue('123456')
    await wrapper.get('.two-factor-setup form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('backup-code')

    testState.twoFactorService.getStatus.mockReturnValueOnce(nextAccountStatus.promise)
    authSessionState.user.id = 'user-b'
    await flushPromises()

    expect(wrapper.text()).not.toContain('totp-secret')
    expect(wrapper.text()).not.toContain('otpauth://test')
    expect(wrapper.text()).not.toContain('backup-code')
    expect(wrapper.find('.two-factor-setup').exists()).toBe(false)
    expect(wrapper.find('.two-factor-backup-box').exists()).toBe(false)
    expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(4)
    expect(wrapper.find('.passkey-item__name').exists()).toBe(false)

    nextAccountStatus.resolve(
      statusResponse({
        webauthn_credentials: [{ ...passkeyCredential, device_name: 'New user key' }],
      })
    )
    await flushPromises()
    expect(wrapper.get('.passkey-item__name').text()).toBe('New user key')
  })

  it.each(['regenerate', 'disable'] as const)(
    'blocks recovery changes during %s and its status refresh',
    async (action) => {
      const pendingMutation = Promise.withResolvers<unknown>()
      const pendingStatus = Promise.withResolvers<ReturnType<typeof statusResponse>>()
      const mutations = {
        regenerate: testState.twoFactorService.regenerateBackupCodes,
        disable: testState.twoFactorService.disable,
      }
      const otherAction = action === 'regenerate' ? 'disable' : 'regenerate'
      mutations[action].mockReturnValueOnce(pendingMutation.promise)
      const wrapper = mountSection()
      await flushPromises()
      const forms = await prepareRecoveryForms(wrapper)
      testState.twoFactorService.getStatus.mockReturnValueOnce(pendingStatus.promise)

      await forms[action].trigger('submit')
      expect(forms.regenerate.get('button').attributes('disabled')).toBeDefined()
      expect(forms.disable.get('button').attributes('disabled')).toBeDefined()
      await forms[otherAction].get('button').trigger('click')
      await forms[otherAction].trigger('submit')
      await forms[action].trigger('submit')
      expect(mutations[action]).toHaveBeenCalledExactlyOnceWith(
        action === 'regenerate' ? '123456' : '654321',
        undefined
      )
      expect(mutations[otherAction]).not.toHaveBeenCalled()

      pendingMutation.resolve(
        action === 'regenerate'
          ? { backup_codes: ['new-backup-code'] }
          : { enabled: false, methods: [] }
      )
      await flushPromises()
      expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(2)
      expect(forms.regenerate.get('button').attributes('disabled')).toBeDefined()
      expect(forms.disable.get('button').attributes('disabled')).toBeDefined()
      await forms[otherAction].trigger('submit')
      expect(mutations[otherAction]).not.toHaveBeenCalled()

      pendingStatus.resolve(
        action === 'regenerate'
          ? statusResponse({ has_backup_codes: true })
          : statusResponse({ enabled: false, methods: [], webauthn_credentials: [] })
      )
      await flushPromises()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
      expect(testState.toastStore.warning).not.toHaveBeenCalled()
      expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith(
        action === 'regenerate'
          ? 'profile.twoFactorBackupCodesRegenerated'
          : 'profile.twoFactorDisabledSuccess'
      )
      expect(wrapper.find('.two-factor-management-grid').exists()).toBe(action === 'regenerate')
      expect(wrapper.find('.two-factor-backup-box').exists()).toBe(action === 'regenerate')
    }
  )

  it.each(['regenerate', 'disable'] as const)(
    'ignores a late %s completion after an account switch',
    async (action) => {
      const pendingMutation = Promise.withResolvers<unknown>()
      const mutations = {
        regenerate: testState.twoFactorService.regenerateBackupCodes,
        disable: testState.twoFactorService.disable,
      }
      mutations[action].mockReturnValueOnce(pendingMutation.promise)
      const wrapper = mountSection()
      await flushPromises()
      const forms = await prepareRecoveryForms(wrapper)

      await forms[action].trigger('submit')
      authSessionState.user.id = 'user-b'
      await flushPromises()
      expect(
        wrapper
          .get(`.two-factor-management-grid form:nth-child(${action === 'regenerate' ? 1 : 2})`)
          .get('button')
          .attributes('disabled')
      ).toBeDefined()

      pendingMutation.resolve(
        action === 'regenerate'
          ? { backup_codes: ['late-backup-code'] }
          : { enabled: false, methods: [] }
      )
      await flushPromises()

      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
      expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(2)
      expect(wrapper.text()).not.toContain('late-backup-code')
      expect(wrapper.find('.two-factor-backup-box').exists()).toBe(false)
    }
  )

  it.each(['regenerate', 'disable'] as const)(
    'allows the other recovery change after %s fails',
    async (action) => {
      const pendingMutation = Promise.withResolvers<unknown>()
      const mutations = {
        regenerate: testState.twoFactorService.regenerateBackupCodes,
        disable: testState.twoFactorService.disable,
      }
      const otherAction = action === 'regenerate' ? 'disable' : 'regenerate'
      mutations[action].mockReturnValueOnce(pendingMutation.promise)
      const wrapper = mountSection()
      await flushPromises()
      const forms = await prepareRecoveryForms(wrapper)
      await forms[action].trigger('submit')
      await forms[otherAction].trigger('submit')
      expect(mutations[otherAction]).not.toHaveBeenCalled()

      pendingMutation.reject(new Error('Recovery change failed'))
      await flushPromises()
      expect(forms.regenerate.get('button').attributes('disabled')).toBeUndefined()
      expect(forms.disable.get('button').attributes('disabled')).toBeUndefined()
      expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
      expect(testState.toastStore.warning).not.toHaveBeenCalled()
      await forms[otherAction].trigger('submit')
      await flushPromises()

      expect(mutations[otherAction]).toHaveBeenCalledExactlyOnceWith(
        otherAction === 'regenerate' ? '123456' : '654321',
        undefined
      )
      expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith(
        otherAction === 'regenerate'
          ? 'profile.twoFactorBackupCodesRegenerated'
          : 'profile.twoFactorDisabledSuccess'
      )
    }
  )

  it('ignores a late passkey rename completion after an account switch', async () => {
    const pendingRename = Promise.withResolvers<typeof passkeyCredential>()
    testState.twoFactorService.updateWebAuthnCredential.mockReturnValueOnce(pendingRename.promise)
    const wrapper = mountSection()
    await flushPromises()

    await wrapper.get('.passkey-rename-input').setValue('Work laptop')
    await actionButton(wrapper, 'common.save').trigger('click')
    authSessionState.user.id = 'user-b'
    await flushPromises()
    expect(actionButton(wrapper, 'common.save').attributes('disabled')).toBeDefined()

    pendingRename.resolve(passkeyCredential)
    await flushPromises()

    expect(testState.toastStore.success).not.toHaveBeenCalled()
    expect(testState.toastStore.error).not.toHaveBeenCalled()
    expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(2)
  })

  it('does not restore a deleted passkey when an older status refresh completes', async () => {
    const oldRefresh = Promise.withResolvers<ReturnType<typeof statusResponse>>()
    const newRefresh = Promise.withResolvers<ReturnType<typeof statusResponse>>()
    const wrapper = mountSection()
    await flushPromises()
    testState.twoFactorService.getStatus
      .mockReturnValueOnce(oldRefresh.promise)
      .mockReturnValueOnce(newRefresh.promise)

    await actionButton(wrapper, 'common.refresh').trigger('click')
    const oldSignal = testState.twoFactorService.getStatus.mock.calls[1]?.[0]?.signal
    await actionButton(wrapper, 'common.delete').trigger('click')
    await flushPromises()
    const newSignal = testState.twoFactorService.getStatus.mock.calls[2]?.[0]?.signal
    expect(oldSignal.aborted).toBe(true)
    expect(newSignal.aborted).toBe(false)

    newRefresh.resolve(statusResponse({ webauthn_credentials: [] }))
    await flushPromises()
    expect(wrapper.find('.passkey-item').exists()).toBe(false)

    oldRefresh.resolve(statusResponse())
    await flushPromises()
    expect(wrapper.find('.passkey-item').exists()).toBe(false)
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(testState.twoFactorService.getStatus).toHaveBeenNthCalledWith(3, {
      signal: newSignal,
      skipErrorToast: true,
    })
  })

  it.each([false, true])(
    'ignores an older status result while a newer refresh is pending (reject: %s)',
    async (reject) => {
      const oldRefresh = Promise.withResolvers<ReturnType<typeof statusResponse>>()
      const newRefresh = Promise.withResolvers<ReturnType<typeof statusResponse>>()
      const wrapper = mountSection()
      await flushPromises()
      testState.twoFactorService.getStatus
        .mockReturnValueOnce(oldRefresh.promise)
        .mockReturnValueOnce(newRefresh.promise)
      const refreshButton = actionButton(wrapper, 'common.refresh')

      await refreshButton.trigger('click')
      await actionButton(wrapper, 'common.delete').trigger('click')
      await flushPromises()
      if (reject) oldRefresh.reject(new Error('Old status failed'))
      else oldRefresh.resolve(statusResponse({ webauthn_credentials: [] }))
      await flushPromises()

      expect(refreshButton.attributes('disabled')).toBeDefined()
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(wrapper.get('.passkey-item__name').text()).toBe('Laptop')

      newRefresh.reject(new Error('Current status failed'))
      await flushPromises()
      expect(refreshButton.attributes('disabled')).toBeUndefined()
      expect(wrapper.get('.field-error').text()).toBe('common.error')
      await refreshButton.trigger('click')
      await flushPromises()
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(4)
    }
  )

  it.each(
    (['account switch', 'logout', 'session transition'] as const).flatMap((change) =>
      [false, true].map((reject) => ({ change, reject }))
    )
  )('cancels a pending status read on $change (reject: $reject)', async ({ change, reject }) => {
    const pendingStatus = Promise.withResolvers<ReturnType<typeof statusResponse>>()
    const wrapper = mountSection()
    await flushPromises()
    testState.twoFactorService.getStatus.mockReturnValueOnce(pendingStatus.promise)
    const refreshButton = actionButton(wrapper, 'common.refresh')
    await refreshButton.trigger('click')
    const signal = testState.twoFactorService.getStatus.mock.calls[1]?.[0]?.signal

    if (change === 'account switch') authSessionState.user.id = 'user-b'
    else if (change === 'logout') authSessionState.isLoggingOut = true
    else transitionAuthSessionScope('user-a')
    expect(signal.aborted).toBe(true)
    if (reject) pendingStatus.reject(new Error('Status failed after session change'))
    else pendingStatus.resolve(statusResponse({ webauthn_credentials: [] }))
    await flushPromises()

    const passkeyName = wrapper.find('.passkey-item__name')
    expect(passkeyName.exists()).toBe(change !== 'logout')
    expect(passkeyName.exists() ? passkeyName.text() : '').toBe(change === 'logout' ? '' : 'Laptop')
    expect(wrapper.find('.field-error').exists()).toBe(false)
    const currentRefreshButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('common.refresh'))
    expect(Boolean(currentRefreshButton)).toBe(change !== 'logout')
    expect(currentRefreshButton?.attributes('disabled')).toBeUndefined()
  })

  it.each([false, true])(
    'cancels the initial status read on unmount (reject: %s)',
    async (reject) => {
      const pendingStatus = Promise.withResolvers<ReturnType<typeof statusResponse>>()
      testState.twoFactorService.getStatus.mockReturnValueOnce(pendingStatus.promise)
      const wrapper = mountSection()
      const signal = testState.twoFactorService.getStatus.mock.calls[0]?.[0]?.signal

      wrapper.unmount()
      expect(signal.aborted).toBe(true)
      if (reject) pendingStatus.reject(new Error('Status failed after unmount'))
      else pendingStatus.resolve(statusResponse())
      await flushPromises()

      expect(testState.toastStore.error).not.toHaveBeenCalled()
      expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(1)
    }
  )

  it('does not start a status refresh from a late write completion after unmount', async () => {
    const pendingDelete = Promise.withResolvers<{ success: boolean }>()
    testState.twoFactorService.deleteWebAuthnCredential.mockReturnValueOnce(pendingDelete.promise)
    const wrapper = mountSection()
    await flushPromises()
    await actionButton(wrapper, 'common.delete').trigger('click')

    wrapper.unmount()
    pendingDelete.resolve({ success: true })
    await flushPromises()

    expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['unmount', false],
    ['unmount', true],
    ['account switch', true],
    ['session transition', false],
  ] as const)('ignores a late TOTP setup result after %s (reject: %s)', async (change, reject) => {
    const pendingSetup = Promise.withResolvers<{ secret: string; otpauth_url: string }>()
    testState.twoFactorService.setup.mockReturnValueOnce(pendingSetup.promise)
    const wrapper = mountSection()
    await flushPromises()

    await actionButton(wrapper, 'profile.twoFactorSetupAction').trigger('click')
    const signal = testState.twoFactorService.setup.mock.calls[0]?.[0]?.signal
    expect(signal).toBeInstanceOf(AbortSignal)

    if (change === 'unmount') wrapper.unmount()
    else if (change === 'account switch') authSessionState.user.id = 'user-b'
    else transitionAuthSessionScope('user-a')

    expect(signal.aborted).toBe(true)
    if (reject) pendingSetup.reject(new Error('Setup failed after cancellation'))
    else pendingSetup.resolve({ secret: 'late-secret', otpauth_url: 'otpauth://late' })
    await flushPromises()

    expect(testState.toastStore.success).not.toHaveBeenCalled()
    expect(testState.toastStore.error).not.toHaveBeenCalled()
    expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(
      change === 'account switch' ? 2 : 1
    )
  })

  it.each([
    ['unmount', false],
    ['unmount', true],
    ['account switch', true],
    ['session transition', false],
  ] as const)(
    'ignores a late TOTP setup verification result after %s (reject: %s)',
    async (change, reject) => {
      const wrapper = mountSection()
      await flushPromises()
      await actionButton(wrapper, 'profile.twoFactorSetupAction').trigger('click')
      await flushPromises()
      expect(wrapper.find('.two-factor-setup').exists()).toBe(true)
      testState.toastStore.success.mockClear()

      await wrapper.get('.two-factor-setup input').setValue('123456')
      const pendingVerification = Promise.withResolvers<{
        enabled: boolean
        methods: string[]
        backup_codes: string[]
      }>()
      testState.twoFactorService.verify.mockReturnValueOnce(pendingVerification.promise)
      await wrapper.get('.two-factor-setup form').trigger('submit')
      const signal = testState.twoFactorService.verify.mock.calls[0]?.[1]?.signal
      expect(signal).toBeInstanceOf(AbortSignal)

      if (change === 'unmount') wrapper.unmount()
      else if (change === 'account switch') authSessionState.user.id = 'user-b'
      else transitionAuthSessionScope('user-a')

      expect(signal.aborted).toBe(true)
      if (reject) pendingVerification.reject(new Error('Verification failed after cancellation'))
      else {
        pendingVerification.resolve({
          enabled: true,
          methods: ['totp'],
          backup_codes: ['late-code'],
        })
      }
      await flushPromises()

      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
      expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(
        change === 'account switch' ? 3 : 2
      )
    }
  )

  it('does not load status while logout is pending', async () => {
    authSessionState.isLoggingOut = true
    mountSection()
    await flushPromises()

    expect(testState.twoFactorService.getStatus).not.toHaveBeenCalled()
  })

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
      expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(
        change === 'account switch' ? 2 : 1
      )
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

  it.each(['rename', 'delete'] as const)(
    'keeps each passkey busy while concurrent %s requests finish independently',
    async (action) => {
      const first = Promise.withResolvers<unknown>()
      const second = Promise.withResolvers<unknown>()
      const otherCredential = { ...passkeyCredential, id: 'credential-2', device_name: 'Phone' }
      testState.twoFactorService.getStatus.mockResolvedValue(
        statusResponse({ webauthn_credentials: [passkeyCredential, otherCredential] })
      )
      const request =
        action === 'rename'
          ? testState.twoFactorService.updateWebAuthnCredential
          : testState.twoFactorService.deleteWebAuthnCredential
      request.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      const wrapper = mountSection()
      await flushPromises()
      const cards = wrapper.findAll('.passkey-item')
      await cards[0]!.get('input').setValue('Work laptop')
      await cards[1]!.get('input').setValue('Work phone')
      const controls = cards.map((card) => card.findAll<HTMLButtonElement>('button'))
      const actionIndex = action === 'rename' ? 0 : 1

      await controls[0]![actionIndex]!.trigger('click')
      expect(controls[0]!.every((button) => button.element.disabled)).toBe(true)
      expect(controls[1]!.every((button) => !button.element.disabled)).toBe(true)
      await controls[1]![actionIndex]!.trigger('click')

      expect(controls[0]!.every((button) => button.element.disabled)).toBe(true)
      expect(controls[1]!.every((button) => button.element.disabled)).toBe(true)
      await controls[0]![actionIndex]!.trigger('click')
      expect(request).toHaveBeenCalledTimes(2)

      second.resolve(action === 'rename' ? otherCredential : { success: true })
      await flushPromises()
      expect(controls[0]!.every((button) => button.element.disabled)).toBe(true)
      expect(controls[1]![actionIndex]!.element.disabled).toBe(false)

      first.resolve(action === 'rename' ? passkeyCredential : { success: true })
      await flushPromises()
      expect(controls.every((buttons) => !buttons[actionIndex]!.element.disabled)).toBe(true)
    }
  )

  it.each(['rename', 'delete'] as const)(
    'starts only one %s request for repeated clicks before the next render',
    async (action) => {
      const pending = Promise.withResolvers<unknown>()
      const request =
        action === 'rename'
          ? testState.twoFactorService.updateWebAuthnCredential
          : testState.twoFactorService.deleteWebAuthnCredential
      request.mockReturnValueOnce(pending.promise)
      const wrapper = mountSection()
      await flushPromises()
      await wrapper.get('.passkey-rename-input').setValue('Work laptop')
      const controls = wrapper.get('.passkey-item__actions').findAll('button')
      const button = controls[action === 'rename' ? 0 : 1]!
      const otherButton = controls[action === 'rename' ? 1 : 0]!

      await Promise.all([
        button.trigger('click'),
        button.trigger('click'),
        otherButton.trigger('click'),
      ])

      expect(request).toHaveBeenCalledTimes(1)
      const otherRequest =
        action === 'rename'
          ? testState.twoFactorService.deleteWebAuthnCredential
          : testState.twoFactorService.updateWebAuthnCredential
      expect(otherRequest).not.toHaveBeenCalled()
      pending.resolve(action === 'rename' ? passkeyCredential : { success: true })
      await flushPromises()
    }
  )

  it.each(['rename', 'delete'] as const)(
    'unlocks a passkey after a failed %s request and permits retry',
    async (action) => {
      const pending = Promise.withResolvers<unknown>()
      const request =
        action === 'rename'
          ? testState.twoFactorService.updateWebAuthnCredential
          : testState.twoFactorService.deleteWebAuthnCredential
      request.mockReturnValueOnce(pending.promise)
      const wrapper = mountSection()
      await flushPromises()
      await wrapper.get('.passkey-rename-input').setValue('Work laptop')
      const controls = wrapper.get('.passkey-item__actions').findAll<HTMLButtonElement>('button')
      const button = controls[action === 'rename' ? 0 : 1]!

      await button.trigger('click')
      expect(controls.every((control) => control.element.disabled)).toBe(true)
      pending.reject(new Error('The credential update failed'))
      await flushPromises()

      expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
      expect(controls.every((control) => !control.element.disabled)).toBe(true)
      await button.trigger('click')
      await flushPromises()
      expect(request).toHaveBeenCalledTimes(2)
    }
  )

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
