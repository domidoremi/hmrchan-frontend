import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const testState = vi.hoisted(() => ({
  ApiError: class ApiError extends Error {},
  messages: {} as Record<string, Record<string, string>>,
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
}))

const authSessionState = reactive({ user: { id: 'user-a' }, isLoggingOut: false })
const testLocale = ref('en')
function translate(key: string) {
  return testState.messages[testLocale.value]?.[key] ?? key
}

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: translate,
    locale: testLocale,
  }),
}))

vi.mock('@/api', () => ({
  twoFactorService: testState.twoFactorService,
  ApiError: testState.ApiError,
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => authSessionState,
  useToastStore: () => testState.toastStore,
}))

vi.mock('@/utils/webauthn', () => ({
  createWebAuthnCredential: vi.fn(),
  isWebAuthnSupported: vi.fn(() => true),
  serializePublicKeyCredential: vi.fn(),
}))

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: defineComponent({ name: 'AnimatedIcon', template: '<span data-testid="icon" />' }),
}))

import ProfileSecurityMfaSection from '../ProfileSecurityMfaSection.vue'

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
        $t: translate,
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

async function mountTotpSetup() {
  testState.twoFactorService.setup.mockResolvedValueOnce({
    secret: 'test-secret',
    otpauth_url: 'otpauth://test',
  })
  const wrapper = mountSection()
  await flushPromises()
  await wrapper.get('.two-factor-status-card button').trigger('click')
  await flushPromises()
  expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith(
    'profile.twoFactorSetupReady'
  )
  expect(testState.toastStore.error).not.toHaveBeenCalled()
  testState.toastStore.success.mockClear()
  return wrapper
}

describe('ProfileSecurityMfaSection', () => {
  const originalClipboard = navigator.clipboard
  const originalExecCommand = document.execCommand

  beforeEach(() => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
    testLocale.value = 'en'
    testState.messages = {}
    testState.twoFactorService.getStatus.mockResolvedValue(statusResponse())
    testState.twoFactorService.updateWebAuthnCredential.mockResolvedValue(passkeyCredential)
    testState.twoFactorService.deleteWebAuthnCredential.mockResolvedValue({ success: true })
    testState.toastStore.success.mockReset()
    testState.toastStore.error.mockReset()
    testState.toastStore.warning.mockReset()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })

  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    })
    document.execCommand = originalExecCommand
  })

  it.each([
    { api: 'missing', fallback: true, copied: true },
    { api: 'rejected', fallback: true, copied: true },
    { api: 'available', fallback: false, copied: true },
    { api: 'rejected', fallback: false, copied: false },
  ])(
    'reports copy results with clipboard=$api and fallback=$fallback',
    async ({ api, fallback, copied }) => {
      const writeText =
        api === 'rejected'
          ? vi.fn().mockRejectedValue(new Error('Clipboard unavailable'))
          : vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: api === 'missing' ? undefined : { writeText },
      })
      const copy = vi.fn(() => {
        expect(document.querySelector('textarea')?.value).toBe('test-secret')
        return fallback
      })
      document.execCommand = copy
      const wrapper = await mountTotpSetup()
      try {
        await wrapper.get('.two-factor-actions--stacked button').trigger('click')
        await flushPromises()

        expect(testState.toastStore.success.mock.calls).toEqual(
          copied ? [['profile.twoFactorCopied']] : []
        )
        expect(testState.toastStore.error.mock.calls).toEqual(copied ? [] : [['common.error']])
        expect(copy.mock.calls).toEqual(api === 'available' ? [] : [['copy']])
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each(['resolve', 'reject'])(
    'ignores a clipboard request that %ss after unmount',
    async (outcome) => {
      const writing = Promise.withResolvers<void>()
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: vi.fn().mockReturnValue(writing.promise) },
      })
      document.execCommand = vi.fn(() => true)
      const wrapper = await mountTotpSetup()
      await wrapper.get('.two-factor-actions--stacked button').trigger('click')
      wrapper.unmount()

      if (outcome === 'resolve') writing.resolve()
      else writing.reject(new Error('Clipboard unavailable'))
      await flushPromises()

      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
      expect(document.execCommand).not.toHaveBeenCalled()
    }
  )

  it('renders passkey metadata from 2FA status', async () => {
    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.text()).toContain('Laptop')
    expect(wrapper.text()).toContain('profile.passkeyDiscoverable')
    expect(wrapper.text()).toContain('common.yes')
    expect(wrapper.text()).toContain('profile.passkeyAttachmentPlatform')
    expect(wrapper.text()).toContain('internal, usb')
  })

  describe('status error language changes', () => {
    beforeEach(() => {
      testState.messages = {
        en: { 'common.error': 'Unable to load security status.' },
        zh: { 'common.error': '无法加载安全状态。' },
      }
    })

    afterEach(() => {
      testLocale.value = 'en'
    })

    it('updates a generic inline error without requesting status again', async () => {
      testState.twoFactorService.getStatus.mockRejectedValueOnce(new Error('Status unavailable'))
      const wrapper = mountSection()
      try {
        await flushPromises()
        expect(wrapper.get('.field-error').text()).toBe('Unable to load security status.')

        testLocale.value = 'zh'
        await nextTick()

        expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(1)
        expect(wrapper.get('.field-error').text()).toBe('无法加载安全状态。')
      } finally {
        wrapper.unmount()
      }
    })

    it('keeps an API error message verbatim without requesting status again', async () => {
      testState.twoFactorService.getStatus.mockRejectedValueOnce(
        new testState.ApiError('common.error')
      )
      const wrapper = mountSection()
      try {
        await flushPromises()
        expect(wrapper.get('.field-error').text()).toBe('common.error')

        testLocale.value = 'zh'
        await nextTick()

        expect(wrapper.get('.field-error').text()).toBe('common.error')
        expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(1)
      } finally {
        wrapper.unmount()
      }
    })

    it('preserves a passkey draft through a translated refresh error and clears the error on retry', async () => {
      const wrapper = mountSection()
      try {
        await flushPromises()
        const draftInput = wrapper.get<HTMLInputElement>('.passkey-rename-input')
        await draftInput.setValue('Work laptop draft')
        const refreshButton = wrapper.get('.two-factor-status-card button:last-child')
        testState.twoFactorService.getStatus.mockRejectedValueOnce(new Error('Status unavailable'))
        await refreshButton.trigger('click')
        await flushPromises()
        expect(wrapper.get('.field-error').text()).toBe('Unable to load security status.')

        testLocale.value = 'zh'
        await nextTick()

        expect(wrapper.get('.passkey-rename-input').element).toBe(draftInput.element)
        expect(draftInput.element.value).toBe('Work laptop draft')
        expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(2)
        expect.soft(wrapper.get('.field-error').text()).toBe('无法加载安全状态。')

        const retry = Promise.withResolvers<ReturnType<typeof statusResponse>>()
        testState.twoFactorService.getStatus.mockReturnValueOnce(retry.promise)
        await refreshButton.trigger('click')
        expect(wrapper.find('.field-error').exists()).toBe(false)
        retry.resolve(statusResponse())
        await flushPromises()
        testLocale.value = 'en'
        await nextTick()

        expect(wrapper.find('.field-error').exists()).toBe(false)
        expect(draftInput.element.value).toBe('Work laptop draft')
        expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(3)
      } finally {
        wrapper.unmount()
      }
    })
  })

  it('reloads status but keeps one-time results and drafts when the profile refreshes', async () => {
    const wrapper = mountSection()
    try {
      await flushPromises()
      const input = wrapper.get<HTMLInputElement>('.passkey-rename-input')
      await input.setValue('Work laptop draft')
      testState.twoFactorService.regenerateBackupCodes.mockResolvedValueOnce({
        backup_codes: ['synthetic result'],
      })
      await wrapper.get('#regenerate-code').setValue('test input')
      await wrapper.get('.two-factor-management-grid form').trigger('submit')
      await flushPromises()
      expect(wrapper.get('.two-factor-backup-code').text()).toBe('synthetic result')
      testState.twoFactorService.getStatus.mockClear()
      await wrapper.setProps({
        profile: {
          id: 'reader',
          username: 'reader',
          email: 'reader@example.com',
          created_at: '2026-04-01T00:00:00Z',
          updated_at: '2026-04-02T00:00:00Z',
        },
      })
      await flushPromises()
      expect(testState.twoFactorService.getStatus).toHaveBeenCalledOnce()
      expect(wrapper.get('.two-factor-backup-code').text()).toBe('synthetic result')
      expect(wrapper.get<HTMLInputElement>('.passkey-rename-input').element.value).toBe(
        'Work laptop draft'
      )
    } finally {
      wrapper.unmount()
    }
  })

  it('aborts a pending status request when the section unmounts', async () => {
    const pendingStatus = Promise.withResolvers<ReturnType<typeof statusResponse>>()
    testState.twoFactorService.getStatus.mockReturnValueOnce(pendingStatus.promise)

    const wrapper = mountSection()
    const requestConfig = testState.twoFactorService.getStatus.mock.calls[0]?.[0]
    const signal = requestConfig?.signal as AbortSignal | undefined

    expect(signal).toBeInstanceOf(AbortSignal)
    wrapper.unmount()
    expect(signal?.aborted).toBe(true)

    pendingStatus.resolve(statusResponse())
    await flushPromises()
  })

  it('does not refresh status when setup finishes after unmount', async () => {
    const pendingSetup = Promise.withResolvers<{ secret: string; otpauth_url: string }>()
    testState.twoFactorService.setup.mockReturnValueOnce(pendingSetup.promise)
    const wrapper = mountSection()
    try {
      await flushPromises()
      expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(1)

      await wrapper.get('.two-factor-status-card button').trigger('click')
      expect(testState.twoFactorService.setup).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
    }

    pendingSetup.resolve({ secret: 'test-secret', otpauth_url: 'otpauth://test' })
    await flushPromises()

    expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(1)
  })

  it('keeps the newer status when a refresh finishes before an older read', async () => {
    const olderStatus = Promise.withResolvers<ReturnType<typeof statusResponse>>()
    const newerStatus = Promise.withResolvers<ReturnType<typeof statusResponse>>()
    testState.twoFactorService.getStatus
      .mockReturnValueOnce(olderStatus.promise)
      .mockReturnValueOnce(newerStatus.promise)
    testState.twoFactorService.setup.mockResolvedValueOnce({
      secret: 'test-secret',
      otpauth_url: 'otpauth://test',
    })

    const wrapper = mountSection()
    const setupButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.twoFactorSetupAction'))

    expect(setupButton).toBeDefined()
    await setupButton!.trigger('click')
    await flushPromises()

    const olderSignal = testState.twoFactorService.getStatus.mock.calls[0]?.[0]?.signal as
      AbortSignal | undefined
    expect(olderSignal?.aborted).toBe(true)
    expect(testState.twoFactorService.getStatus).toHaveBeenCalledTimes(2)

    newerStatus.resolve(
      statusResponse({
        webauthn_credentials: [{ ...passkeyCredential, device_name: 'Current device' }],
      })
    )
    await flushPromises()
    olderStatus.resolve(
      statusResponse({
        webauthn_credentials: [{ ...passkeyCredential, device_name: 'Stale device' }],
      })
    )
    await flushPromises()

    expect(wrapper.text()).toContain('Current device')
    expect(wrapper.text()).not.toContain('Stale device')
    wrapper.unmount()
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
