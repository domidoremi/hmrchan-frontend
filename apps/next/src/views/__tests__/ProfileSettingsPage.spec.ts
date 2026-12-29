import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { ApiError } from '@/api'

const profileMocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  getProfile: vi.fn(),
  getDeletionStatus: vi.fn(),
  getDataSummary: vi.fn(),
  updateProfile: vi.fn(),
  exportData: vi.fn(),
  deleteAccount: vi.fn(),
  uploadAvatar: vi.fn(),
  ensureVerificationToken: vi.fn(),
  isVerificationCancelledError: vi.fn(() => false),
  refreshAvatarCache: vi.fn(),
  checkPasswordStrength: vi.fn(() => ({ level: 'good' })),
  buildDataSummaryItems: vi.fn((counts?: Record<string, number> | null) =>
    [
      { key: 'favorites', labelKey: 'profile.dataSummaryFavorites' },
      { key: 'comments', labelKey: 'profile.dataSummaryComments' },
    ].map((item) => ({
      ...item,
      value: counts?.[item.key] ?? 0,
    }))
  ),
  buildPasswordToggleLabel: vi.fn(() => 'toggle password'),
  buildRestoreAccountRouteQuery: vi.fn(() => ({ mode: 'restore', identifier: 'domi@example.com' })),
  formatOptionalDateTime: vi.fn((value?: string | null, fallback = '') =>
    value ? `formatted:${value}` : fallback
  ),
  getPasswordStrengthClass: vi.fn(() => 'strength-good'),
  getPasswordStrengthScore: vi.fn(() => 3),
  isEmailChangeAllowed: vi.fn(() => true),
  isPasswordChangeAllowed: vi.fn(() => true),
  passwordsMatch: vi.fn((next: string, confirm: string) => next === confirm),
  resolveAuthSourceSummaryKey: vi.fn((provider: string) =>
    provider === 'google'
      ? 'profile.authSourceGoogle'
      : provider === 'local'
        ? 'profile.authSourceEmail'
        : 'profile.authSourceThirdParty'
  ),
  resolveIdentityProvider: vi.fn(
    (options: { profileProvider?: string | null; authProvider?: string | null }) =>
      (options.profileProvider ?? options.authProvider)?.trim().toLowerCase() || 'local'
  ),
  resolveProfileDisplayName: vi.fn(
    (options: { fullName?: string | null; username?: string | null }) =>
      options.fullName?.trim() || options.username || ''
  ),
}))

const authStoreState = reactive({
  user: {
    id: 'user-a',
    identity_provider: 'local',
    avatar_url: '',
  },
  logout: vi.fn(),
  fetchCurrentUser: vi.fn(),
})

const toastStoreState = reactive({
  success: vi.fn(),
  error: vi.fn(),
})

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: profileMocks.push,
    replace: profileMocks.replace,
  }),
}))

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('@/api', () => {
  class MockApiError extends Error {
    status: number

    constructor(message: string, status: number) {
      super(message)
      this.status = status
    }
  }

  return {
    ApiError: MockApiError,
    normalizeAvatarUrl: (url: string) => url,
    userService: {
      getProfile: profileMocks.getProfile,
      getDeletionStatus: profileMocks.getDeletionStatus,
      getDataSummary: profileMocks.getDataSummary,
      updateProfile: profileMocks.updateProfile,
      exportData: profileMocks.exportData,
      deleteAccount: profileMocks.deleteAccount,
      uploadAvatar: profileMocks.uploadAvatar,
    },
  }
})

vi.mock('@/stores', () => ({
  useAuthStore: () => authStoreState,
  useToastStore: () => toastStoreState,
}))

vi.mock('@/composables/useUserAvatar', () => ({
  refreshAvatarCache: profileMocks.refreshAvatarCache,
}))

vi.mock('@/utils/crypto', () => ({
  checkPasswordStrength: profileMocks.checkPasswordStrength,
}))

vi.mock('@/api/verificationBridge', () => ({
  ensureVerificationToken: profileMocks.ensureVerificationToken,
  isVerificationCancelledError: profileMocks.isVerificationCancelledError,
}))

vi.mock('@/views/profile-settings/profileSettingsModel', () => ({
  buildDataSummaryItems: profileMocks.buildDataSummaryItems,
  buildPasswordToggleLabel: profileMocks.buildPasswordToggleLabel,
  buildRestoreAccountRouteQuery: profileMocks.buildRestoreAccountRouteQuery,
  formatOptionalDateTime: profileMocks.formatOptionalDateTime,
  getPasswordStrengthClass: profileMocks.getPasswordStrengthClass,
  getPasswordStrengthScore: profileMocks.getPasswordStrengthScore,
  isEmailChangeAllowed: profileMocks.isEmailChangeAllowed,
  isPasswordChangeAllowed: profileMocks.isPasswordChangeAllowed,
  passwordsMatch: profileMocks.passwordsMatch,
  resolveAuthSourceSummaryKey: profileMocks.resolveAuthSourceSummaryKey,
  resolveIdentityProvider: profileMocks.resolveIdentityProvider,
  resolveProfileDisplayName: profileMocks.resolveProfileDisplayName,
}))

vi.mock('@/components/ui/Button.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'MockButton',
      props: ['type', 'disabled', 'variant', 'size', 'loading'],
      emits: ['click'],
      template:
        '<button :type="type || \'button\'" :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>',
    }),
  }
})

vi.mock('@/components/ui/Input.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'MockInput',
      props: ['modelValue', 'type', 'placeholder', 'disabled', 'readonly', 'error'],
      emits: ['update:modelValue'],
      template:
        '<input :value="modelValue" :type="type || \'text\'" :placeholder="placeholder" :disabled="disabled" :readonly="readonly" @input="$emit(\'update:modelValue\', $event.target.value)" />',
    }),
  }
})

vi.mock('@/components/ui/Textarea.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'MockTextarea',
      props: ['modelValue', 'rows', 'maxlength', 'placeholder'],
      emits: ['update:modelValue'],
      template:
        '<textarea :value="modelValue" :rows="rows" :maxlength="maxlength" :placeholder="placeholder" @input="$emit(\'update:modelValue\', $event.target.value)" />',
    }),
  }
})

vi.mock('@/components/ui/StateIndicator.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'StateIndicator',
      props: ['variant', 'description'],
      emits: ['action'],
      template:
        '<div data-testid="state-indicator" :data-variant="variant" :data-description="description" />',
    }),
  }
})

vi.mock('@/components/ui/Skeleton.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'Skeleton',
      template: '<div data-testid="skeleton" />',
    }),
  }
})

vi.mock('@/components/animation/AnimatedIcon.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'AnimatedIcon',
      template: '<span data-stub="animated-icon" />',
    }),
  }
})

vi.mock('@/components/profile/ProfileSubPageHeader.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'ProfileSubPageHeader',
      props: ['title', 'subtitle', 'hint'],
      template:
        '<header><h1>{{ title }}</h1><p>{{ subtitle }}</p><p>{{ hint }}</p><slot name="actions" /></header>',
    }),
  }
})

vi.mock('@/components/profile/ProfileSecurityMfaSection.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'ProfileSecurityMfaSection',
      template: '<section data-testid="mfa-section" />',
    }),
  }
})

vi.mock('@/components/ui/Dialog.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'MockDialog',
      props: ['isOpen', 'title', 'description'],
      emits: ['update:isOpen'],
      template:
        '<div data-testid="dialog" :data-open="String(isOpen)"><slot /><slot name="footer" /></div>',
    }),
  }
})

vi.mock('@/components/layout/SettingsPanel.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'SettingsPanel',
      props: ['allowedCategories', 'compact', 'embedded', 'showHeader'],
      template:
        '<div data-testid="settings-panel" :data-categories="(allowedCategories || []).join(\',\')" />',
    }),
  }
})

vi.mock('@/components/ui/SketchDropUploader.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'SketchDropUploader',
      props: ['modelValue'],
      emits: ['update:modelValue', 'selected', 'error'],
      methods: { clear() {} },
      template: '<div data-testid="uploader" />',
    }),
  }
})

vi.mock('@/components/ui/ImageCropper.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    __esModule: true,
    default: defineComponent({
      name: 'ImageCropper',
      props: ['imageSrc'],
      emits: ['crop', 'cancel'],
      template: '<div data-testid="image-cropper" :data-image-src="imageSrc" />',
    }),
  }
})

import ProfileSettingsPage from '../ProfileSettingsPage.vue'

function createWrapper() {
  return mount(ProfileSettingsPage, {
    global: {
      stubs: {
        JournalDisplaySettings: {
          template: '<div class="journal-display-settings" />',
        },
        teleport: true,
        transition: false,
      },
      mocks: {
        $t: (key: string) => key,
      },
    },
  })
}

async function submitCroppedAvatar(wrapper: ReturnType<typeof createWrapper>) {
  await flushPromises()
  const file = new File(['avatar'], 'avatar.png', { type: 'image/png' })
  wrapper.getComponent({ name: 'SketchDropUploader' }).vm.$emit('selected', [{ file }])
  const cropper = { name: 'ImageCropper' }
  await vi.waitFor(() => expect(wrapper.findComponent(cropper).exists()).toBe(true))
  wrapper.getComponent(cropper).vm.$emit('crop', file)
  expect(profileMocks.uploadAvatar).toHaveBeenCalledTimes(1)
}

function accountButton(wrapper: ReturnType<typeof createWrapper>, text: string) {
  return wrapper.findAll('.account-actions button').find((button) => button.text().includes(text))!
}

async function openAccountDeletion(wrapper: ReturnType<typeof createWrapper>) {
  await flushPromises()
  await wrapper.get('#settings-tab-privacy').trigger('click')
  await accountButton(wrapper, 'profile.deleteAccountAction').trigger('click')
}

async function confirmAccountDeletion(wrapper: ReturnType<typeof createWrapper>) {
  await wrapper.get('[data-testid="dialog"] button:last-child').trigger('click')
}

enableAutoUnmount(afterEach)

const baseProfile = {
  id: 'user-a',
  username: 'domidoremi',
  full_name: 'Domi',
  bio: 'Hello world',
  email: 'domi@example.com',
  created_at: '2026-04-01T00:00:00.000Z',
  avatar_url: '',
  identity_provider: 'local',
}

describe('ProfileSettingsPage', () => {
  beforeEach(() => {
    authStoreState.user = { id: 'user-a', identity_provider: 'local', avatar_url: '' }
    transitionAuthSessionScope(authStoreState.user.id)
    profileMocks.push.mockReset()
    profileMocks.replace.mockReset()
    profileMocks.getProfile.mockReset()
    profileMocks.getDeletionStatus.mockReset()
    profileMocks.getDataSummary.mockReset()
    profileMocks.updateProfile.mockReset()
    profileMocks.exportData.mockReset()
    profileMocks.deleteAccount.mockReset()
    profileMocks.uploadAvatar.mockReset()
    profileMocks.ensureVerificationToken.mockReset()
    profileMocks.isVerificationCancelledError.mockReset()
    profileMocks.isVerificationCancelledError.mockReturnValue(false)
    profileMocks.refreshAvatarCache.mockReset()
    profileMocks.checkPasswordStrength.mockReset()
    profileMocks.checkPasswordStrength.mockReturnValue({ level: 'good' })
    profileMocks.buildDataSummaryItems.mockReset()
    profileMocks.buildDataSummaryItems.mockImplementation(
      (counts?: Record<string, number> | null) =>
        [
          { key: 'favorites', labelKey: 'profile.dataSummaryFavorites' },
          { key: 'comments', labelKey: 'profile.dataSummaryComments' },
        ].map((item) => ({
          ...item,
          value: counts?.[item.key] ?? 0,
        }))
    )
    profileMocks.buildPasswordToggleLabel.mockReset()
    profileMocks.buildPasswordToggleLabel.mockReturnValue('toggle password')
    profileMocks.buildRestoreAccountRouteQuery.mockReset()
    profileMocks.buildRestoreAccountRouteQuery.mockReturnValue({
      mode: 'restore',
      identifier: 'domi@example.com',
    })
    profileMocks.formatOptionalDateTime.mockReset()
    profileMocks.formatOptionalDateTime.mockImplementation(
      (value?: string | null, fallback = '') => (value ? `formatted:${value}` : fallback)
    )
    profileMocks.getPasswordStrengthClass.mockReset()
    profileMocks.getPasswordStrengthClass.mockReturnValue('strength-good')
    profileMocks.getPasswordStrengthScore.mockReset()
    profileMocks.getPasswordStrengthScore.mockReturnValue(3)
    profileMocks.isEmailChangeAllowed.mockReset()
    profileMocks.isEmailChangeAllowed.mockReturnValue(true)
    profileMocks.isPasswordChangeAllowed.mockReset()
    profileMocks.isPasswordChangeAllowed.mockReturnValue(true)
    profileMocks.passwordsMatch.mockReset()
    profileMocks.passwordsMatch.mockImplementation(
      (next: string, confirm: string) => next === confirm
    )
    profileMocks.resolveAuthSourceSummaryKey.mockReset()
    profileMocks.resolveAuthSourceSummaryKey.mockImplementation((provider: string) =>
      provider === 'google'
        ? 'profile.authSourceGoogle'
        : provider === 'local'
          ? 'profile.authSourceEmail'
          : 'profile.authSourceThirdParty'
    )
    profileMocks.resolveIdentityProvider.mockReset()
    profileMocks.resolveIdentityProvider.mockImplementation(
      (options: { profileProvider?: string | null; authProvider?: string | null }) =>
        (options.profileProvider ?? options.authProvider)?.trim().toLowerCase() || 'local'
    )
    profileMocks.resolveProfileDisplayName.mockReset()
    profileMocks.resolveProfileDisplayName.mockImplementation(
      (options: { fullName?: string | null; username?: string | null }) =>
        options.fullName?.trim() || options.username || ''
    )

    toastStoreState.success.mockReset()
    toastStoreState.error.mockReset()
    authStoreState.logout.mockReset()
    authStoreState.fetchCurrentUser.mockReset()

    profileMocks.getProfile.mockResolvedValue({ ...baseProfile })
    profileMocks.getDeletionStatus.mockResolvedValue({
      is_deleted: false,
      can_restore: false,
      days_remaining: null,
    })
    profileMocks.getDataSummary.mockResolvedValue({
      username: 'domidoremi',
      email: 'domi@example.com',
      created_at: '2026-04-01T00:00:00.000Z',
      data_counts: {
        favorites: 2,
        comments: 3,
      },
    })
    profileMocks.updateProfile.mockResolvedValue({
      ...baseProfile,
      full_name: 'Updated Domi',
      bio: 'Updated bio',
    })
    profileMocks.ensureVerificationToken.mockResolvedValue('verify-token')
  })

  afterEach(() => {
    transitionAuthSessionScope(null)
    document.body.innerHTML = ''
  })

  it('loads profile dashboard, refreshes data, and switches embedded settings groups', async () => {
    const wrapper = createWrapper()
    await flushPromises()

    expect(profileMocks.getProfile).toHaveBeenCalledTimes(1)
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(1)
    expect(profileMocks.getDataSummary).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('Domi')
    expect(wrapper.text()).toContain('domi@example.com')
    expect(wrapper.text()).toContain('profile.dataSummaryTitle')

    await wrapper
      .findAll('.settings-group-switcher__item')
      .find((item) => item.text().includes('settings.categoryAppearance'))!
      .trigger('click')

    expect(wrapper.get('.journal-display-settings').isVisible()).toBe(true)
    expect(wrapper.text()).not.toContain('settings.openStyleGallery')

    await wrapper
      .findAll('.settings-group-switcher__item')
      .find((item) => item.text().includes('settings.categoryPrivacy'))!
      .trigger('click')

    const panels = wrapper.findAll('[data-testid="settings-panel"]')
    expect(panels.at(-1)?.attributes('data-categories')).toBe('privacy')

    await wrapper.find('header button').trigger('click')
    await flushPromises()

    expect(profileMocks.getProfile).toHaveBeenCalledTimes(2)
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(2)
    expect(profileMocks.getDataSummary).toHaveBeenCalledTimes(2)
  })

  it('refreshes clean fields without losing edits made before the refresh or in another tab', async () => {
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#bio').setValue('Local draft')
    await wrapper.get('#settings-tab-appearance').trigger('click')
    profileMocks.getProfile.mockResolvedValueOnce({
      ...baseProfile,
      full_name: 'Server name',
      bio: 'Server bio',
    })
    await wrapper.get('header button').trigger('click')
    await flushPromises()

    expect(wrapper.get('#settings-tab-appearance').attributes('aria-selected')).toBe('true')
    await wrapper.get('#settings-tab-account').trigger('click')
    expect(wrapper.get<HTMLInputElement>('#full_name').element.value).toBe('Server name')
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('Local draft')
    expect(profileMocks.updateProfile).not.toHaveBeenCalled()
  })

  it('keeps the form editable after a failed refresh and retries without resetting cleared fields', async () => {
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#full_name').setValue('')
    profileMocks.getProfile.mockRejectedValueOnce(new Error('Unavailable'))
    await wrapper.get('header button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toContain('common.error')
    await wrapper.get('#bio').setValue('')
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(profileMocks.getProfile).toHaveBeenCalledTimes(3)
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('#full_name').element.value).toBe('')
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('')
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()
    expect(profileMocks.updateProfile.mock.calls[0]?.[0]).toMatchObject({ full_name: '', bio: '' })
  })

  it('resets existing drafts only on request and keeps typing during the reset', async () => {
    const wrapper = createWrapper()
    await flushPromises()
    const reset = Promise.withResolvers<typeof baseProfile>()
    profileMocks.getProfile.mockReturnValueOnce(reset.promise)
    await wrapper.get('#full_name').setValue('Discard me')
    await wrapper.get('#bio').setValue('First draft')
    const input = wrapper.get<HTMLTextAreaElement>('#bio')
    await wrapper.get('.form-actions button[type="button"]').trigger('click')
    expect(wrapper.get('#bio').element).toBe(input.element)
    await input.setValue('Typed later')
    reset.resolve({ ...baseProfile, full_name: 'Reset name', bio: 'Reset bio' })
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('#full_name').element.value).toBe('Reset name')
    expect(input.element.value).toBe('Typed later')
    expect(profileMocks.updateProfile).not.toHaveBeenCalled()
  })

  it('prioritizes a save over an older refresh and merges only unchanged fields from the receipt', async () => {
    const wrapper = createWrapper()
    await flushPromises()
    const refresh = Promise.withResolvers<typeof baseProfile>()
    const save = Promise.withResolvers<typeof baseProfile>()
    profileMocks.getProfile.mockReturnValueOnce(refresh.promise)
    profileMocks.updateProfile.mockReturnValueOnce(save.promise)
    await wrapper.get('#full_name').setValue(' Submitted ')
    await wrapper.get('header button').trigger('click')
    await wrapper.get('#bio').setValue('Submitted bio')
    await wrapper.get('form.settings-form').trigger('submit')
    expect(profileMocks.getProfile.mock.calls[1]?.[0].signal.aborted).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('header button').element.disabled).toBe(true)
    await wrapper.get('#bio').setValue('Still editing')
    await wrapper.get('form.settings-form').trigger('submit')
    save.resolve({ ...baseProfile, full_name: 'Submitted', bio: 'Submitted bio' })
    await flushPromises()
    refresh.resolve({ ...baseProfile, full_name: 'Outdated' })
    await flushPromises()

    expect(profileMocks.updateProfile).toHaveBeenCalledTimes(1)
    expect(wrapper.get('.settings-overview__title').text()).toBe('Submitted')
    expect(wrapper.get<HTMLInputElement>('#full_name').element.value).toBe('Submitted')
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('Still editing')
    expect(authStoreState.user).toMatchObject({ full_name: 'Submitted', bio: 'Submitted bio' })
    expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.updateSuccess')
  })

  it('discards old drafts on a session change and ignores late saves even for a new login with the same id', async () => {
    const wrapper = createWrapper()
    await flushPromises()
    const previous = Promise.withResolvers<typeof baseProfile>()
    const next = Promise.withResolvers<typeof baseProfile>()
    profileMocks.updateProfile
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(next.promise)
    await wrapper.get('#bio').setValue('Previous session')
    await wrapper.get('form.settings-form').trigger('submit')
    profileMocks.getProfile.mockResolvedValueOnce({ ...baseProfile, bio: 'New session' })
    transitionAuthSessionScope(null)
    transitionAuthSessionScope(authStoreState.user.id)
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('New session')
    await wrapper.get('#bio').setValue('New draft')
    await wrapper.get('form.settings-form').trigger('submit')
    previous.resolve({ ...baseProfile, bio: 'Previous session' })
    await flushPromises()
    expect(toastStoreState.success).not.toHaveBeenCalled()
    expect(
      wrapper.get<HTMLButtonElement>('.form-actions button[type="submit"]').element.disabled
    ).toBe(true)
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('New draft')
    next.resolve({ ...baseProfile, bio: 'New draft' })
    await flushPromises()
    expect(toastStoreState.success).toHaveBeenCalledOnce()
  })

  it('does not report a late save error after leaving the page', async () => {
    const wrapper = createWrapper()
    await flushPromises()
    const save = Promise.withResolvers<never>()
    profileMocks.updateProfile.mockReturnValueOnce(save.promise)
    await wrapper.get('#bio').setValue('Draft')
    await wrapper.get('form.settings-form').trigger('submit')
    wrapper.unmount()
    save.reject(new Error('Request failed'))
    await flushPromises()
    expect(toastStoreState.error).not.toHaveBeenCalled()
  })

  it('recovers from a failed initial read and keeps just the edited patch for a manual save retry', async () => {
    profileMocks.getProfile.mockRejectedValueOnce(new Error('Offline'))
    const wrapper = createWrapper()
    await flushPromises()
    expect(wrapper.find('form.settings-form').exists()).toBe(false)
    wrapper.getComponent({ name: 'StateIndicator' }).vm.$emit('action')
    await flushPromises()
    expect(
      wrapper.get<HTMLButtonElement>('.form-actions button[type="submit"]').element.disabled
    ).toBe(true)
    await wrapper.get('#bio').setValue('')
    profileMocks.updateProfile
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValueOnce({ ...baseProfile, bio: null })
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()
    expect(profileMocks.updateProfile).toHaveBeenCalledExactlyOnceWith(
      { bio: '' },
      { skipErrorToast: true }
    )
    expect(toastStoreState.error).toHaveBeenCalledExactlyOnceWith('common.error')
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('')
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()
    expect(profileMocks.updateProfile).toHaveBeenCalledTimes(2)
    expect(
      wrapper.get<HTMLButtonElement>('.form-actions button[type="submit"]').element.disabled
    ).toBe(true)
  })

  it('keeps drafts and delayed account details out of the next account', async () => {
    const summary = Promise.withResolvers<{ email: string }>()
    const deletion = Promise.withResolvers<{ is_deleted: boolean }>()
    profileMocks.getDataSummary.mockReturnValueOnce(summary.promise)
    profileMocks.getDeletionStatus.mockReturnValueOnce(deletion.promise)
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#bio').setValue('Draft for A')
    profileMocks.getProfile.mockResolvedValueOnce({
      ...baseProfile,
      id: 'user-b',
      email: 'b@example.com',
      bio: 'Bio for B',
    })
    profileMocks.getDataSummary.mockResolvedValueOnce({ email: 'b@example.com' })
    transitionAuthSessionScope('user-b')
    authStoreState.user = { id: 'user-b', identity_provider: 'local', avatar_url: '' }
    await flushPromises()
    summary.resolve({ email: 'a@example.com' })
    deletion.resolve({ is_deleted: true })
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('Bio for B')
    expect(wrapper.text()).toContain('b@example.com')
    expect(wrapper.text()).not.toContain('a@example.com')
    expect(wrapper.text()).not.toContain('profile.accountDeletionPending')
    expect(profileMocks.updateProfile).not.toHaveBeenCalled()
  })

  it('saves profile updates without keeping security workflows on the settings page', async () => {
    const wrapper = createWrapper()
    await flushPromises()

    await wrapper.get('#full_name').setValue('Updated Domi')
    await wrapper.find('textarea').setValue('Updated bio')
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()

    expect(profileMocks.updateProfile).toHaveBeenCalledWith(
      { full_name: 'Updated Domi', bio: 'Updated bio' },
      { skipErrorToast: true }
    )
    expect(toastStoreState.success).toHaveBeenCalledWith('profile.updateSuccess')
    expect(wrapper.text()).not.toContain('email.changeEmailTitle')
    expect(wrapper.text()).not.toContain('profile.changePassword')
    expect(profileMocks.ensureVerificationToken).not.toHaveBeenCalled()
  })

  it('keeps a newer avatar when the pending profile save returns the old URL', async () => {
    const save = Promise.withResolvers<typeof baseProfile>()
    profileMocks.updateProfile.mockReturnValueOnce(save.promise)
    profileMocks.uploadAvatar.mockResolvedValueOnce({ url: '/users/new.png' })
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#bio').setValue('Edited bio')
    await wrapper.get('form.settings-form').trigger('submit')
    expect(profileMocks.updateProfile).toHaveBeenCalledOnce()
    await submitCroppedAvatar(wrapper)
    await flushPromises()
    save.resolve({ ...baseProfile, bio: 'Edited bio' })
    await flushPromises()
    expect(wrapper.get('img.avatar-preview').attributes('src')).toBe('/users/new.png')
    expect(authStoreState.user).toMatchObject({ avatar_url: '/users/new.png', bio: 'Edited bio' })
  })

  it('does not apply the previous account avatar after leaving settings and signing in again', async () => {
    const upload = Promise.withResolvers<{ url: string }>()
    profileMocks.uploadAvatar.mockReturnValueOnce(upload.promise)
    const wrapper = createWrapper()
    await submitCroppedAvatar(wrapper)
    const signal = profileMocks.uploadAvatar.mock.calls[0]?.[1]?.signal as AbortSignal
    expect(signal.aborted).toBe(false)
    wrapper.unmount()
    transitionAuthSessionScope(null)
    authStoreState.user = { id: 'user-b', identity_provider: 'local', avatar_url: '/users/b.png' }
    transitionAuthSessionScope(authStoreState.user.id)
    expect(signal.aborted).toBe(true)

    upload.resolve({ url: '/users/a.png' })
    await flushPromises()

    expect(authStoreState.user.avatar_url).toBe('/users/b.png')
    expect(profileMocks.refreshAvatarCache).not.toHaveBeenCalled()
    expect(authStoreState.fetchCurrentUser).not.toHaveBeenCalled()
    expect(toastStoreState.success).not.toHaveBeenCalled()
    expect(toastStoreState.error).not.toHaveBeenCalled()
  })

  it('does not report success after current-user refresh if the same account has signed in again', async () => {
    const refresh = Promise.withResolvers<void>()
    profileMocks.uploadAvatar.mockResolvedValueOnce({ url: '/users/a.png' })
    authStoreState.fetchCurrentUser.mockReturnValueOnce(refresh.promise)
    const wrapper = createWrapper()
    try {
      await submitCroppedAvatar(wrapper)
      await flushPromises()
      expect(authStoreState.user.avatar_url).toBe('/users/a.png')
      expect(profileMocks.refreshAvatarCache).toHaveBeenCalledOnce()
      expect(authStoreState.fetchCurrentUser).toHaveBeenCalledOnce()
      transitionAuthSessionScope(null)
      transitionAuthSessionScope(authStoreState.user.id)

      refresh.resolve()
      await flushPromises()

      expect(toastStoreState.success).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('refreshes the current account and confirms its avatar update', async () => {
    profileMocks.uploadAvatar.mockResolvedValueOnce({ url: '/users/a.png' })
    const wrapper = createWrapper()
    try {
      await submitCroppedAvatar(wrapper)
      await flushPromises()

      expect(wrapper.get<HTMLImageElement>('img.avatar-preview').attributes('src')).toBe(
        '/users/a.png'
      )
      expect(authStoreState.user.avatar_url).toBe('/users/a.png')
      expect(profileMocks.refreshAvatarCache).toHaveBeenCalledOnce()
      expect(authStoreState.fetchCurrentUser).toHaveBeenCalledOnce()
      expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.avatarUpdated')
    } finally {
      wrapper.unmount()
    }
  })

  it('hides deletion until a valid status is known and retries just that status', async () => {
    const first = Promise.withResolvers<never>()
    profileMocks.getDeletionStatus.mockReturnValueOnce(first.promise).mockResolvedValueOnce({
      is_deleted: 'false',
      can_restore: true,
    })
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#settings-tab-privacy').trigger('click')
    const card = wrapper.get('.account-status-card')
    expect(card.text()).toContain('common.loading')
    expect(card.text()).not.toContain('profile.deleteAccountAction')
    first.reject(new Error('unavailable'))
    await flushPromises()

    for (let i = 0; i < 2; i++) {
      expect(wrapper.get('.settings-overview').text()).toContain('profile.accountStatusUnavailable')
      expect(card.text()).not.toContain('profile.accountActive')
      expect(card.text()).not.toContain('profile.deleteAccountAction')
      expect(card.text()).not.toContain('profile.restoreAccountAction')
      await accountButton(wrapper, 'common.retry').trigger('click')
      await flushPromises()
    }
    expect(card.text()).toContain('profile.deleteAccountAction')
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(3)
    expect(profileMocks.getProfile).toHaveBeenCalledTimes(1)
    expect(profileMocks.getDataSummary).toHaveBeenCalledTimes(1)
    expect(profileMocks.deleteAccount).not.toHaveBeenCalled()
  })

  it('only offers recovery when allowed and does not invent a deadline', async () => {
    profileMocks.getDeletionStatus
      .mockResolvedValueOnce({ is_deleted: true, can_restore: false, days_remaining: 3 })
      .mockResolvedValueOnce({ is_deleted: true, can_restore: true })
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#settings-tab-privacy').trigger('click')
    const card = wrapper.get('.account-status-card')
    expect(card.text()).toContain('profile.accountRestoreUnavailableHint')
    expect(card.text()).not.toContain('profile.deleteAccountAction')
    expect(card.text()).not.toContain('profile.restoreAccountAction')
    expect(authStoreState.logout).not.toHaveBeenCalled()
    await wrapper.get('header button').trigger('click')
    await flushPromises()
    expect(card.text()).toContain('profile.accountRestoreAvailableHint')
    expect(card.text()).not.toContain('profile.accountDeletionPendingHint')
    await accountButton(wrapper, 'profile.restoreAccountAction').trigger('click')
    await flushPromises()
    expect(authStoreState.logout).toHaveBeenCalledExactlyOnceWith({
      name: 'login',
      query: { mode: 'restore', identifier: 'domi@example.com' },
      replace: true,
    })
    expect(profileMocks.replace).not.toHaveBeenCalled()
  })

  it('keeps the newest status and summary when the initial reads finish late', async () => {
    const earlier = Promise.withResolvers<{ is_deleted: boolean; can_restore: boolean }>()
    const summary = Promise.withResolvers<{ email: string }>()
    profileMocks.getDeletionStatus
      .mockReturnValueOnce(earlier.promise)
      .mockResolvedValueOnce({ is_deleted: true, can_restore: true, days_remaining: 2 })
    profileMocks.getDataSummary.mockReturnValueOnce(summary.promise)
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('header button').trigger('click')
    await flushPromises()
    earlier.resolve({ is_deleted: false, can_restore: false })
    summary.resolve({ email: 'outdated@example.com' })
    await flushPromises()
    expect(wrapper.get('.account-status-card').text()).toContain(
      'profile.accountDeletionPendingHint'
    )
    expect(wrapper.text()).not.toContain('outdated@example.com')
    expect(profileMocks.getDeletionStatus.mock.calls[0]?.[0].signal.aborted).toBe(true)
    expect(profileMocks.getDataSummary.mock.calls[0]?.[0].signal.aborted).toBe(true)
  })

  it('keeps the submission receipt through a failed or lagging read without another delete', async () => {
    const pending = Promise.withResolvers<void>()
    profileMocks.deleteAccount.mockReturnValueOnce(pending.promise)
    const wrapper = createWrapper()
    await openAccountDeletion(wrapper)
    profileMocks.getDeletionStatus.mockRejectedValueOnce(new Error('offline'))
    await confirmAccountDeletion(wrapper)
    await confirmAccountDeletion(wrapper)
    pending.resolve()
    await flushPromises()
    const card = wrapper.get('.account-status-card')
    expect(card.text()).toContain('profile.deleteAccountSuccess')
    expect(card.text()).not.toContain('profile.deleteAccountAction')
    expect(card.text()).not.toContain('profile.accountActive')
    await accountButton(wrapper, 'common.retry').trigger('click')
    await flushPromises()
    expect(card.text()).not.toContain('profile.deleteAccountAction')
    profileMocks.getDeletionStatus.mockResolvedValueOnce({ is_deleted: true, can_restore: true })
    await accountButton(wrapper, 'common.retry').trigger('click')
    await flushPromises()
    expect(card.text()).toContain('profile.restoreAccountAction')
    expect(profileMocks.deleteAccount).toHaveBeenCalledTimes(1)
    expect(toastStoreState.error).not.toHaveBeenCalled()
  })

  it('checks a lost deletion receipt without replay and requires a manual status refresh', async () => {
    profileMocks.deleteAccount.mockRejectedValueOnce(new Error('connection lost'))
    const wrapper = createWrapper()
    await openAccountDeletion(wrapper)
    await confirmAccountDeletion(wrapper)
    await flushPromises()
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="dialog"]').attributes('data-open')).toBe('false')
    const card = wrapper.get('.account-status-card')
    expect(card.text()).toContain('profile.accountDeletionUnconfirmedHint')
    expect(card.text()).not.toContain('profile.deleteAccountAction')
    expect(toastStoreState.success).not.toHaveBeenCalled()
    await accountButton(wrapper, 'common.retry').trigger('click')
    await flushPromises()
    expect(card.text()).toContain('profile.deleteAccountAction')
    expect(profileMocks.deleteAccount).toHaveBeenCalledTimes(1)
  })

  it('keeps the dialog and reason after verification is cancelled without submitting again', async () => {
    profileMocks.isVerificationCancelledError.mockReturnValueOnce(true)
    profileMocks.deleteAccount.mockRejectedValueOnce(new Error('cancelled'))
    const wrapper = createWrapper()
    await openAccountDeletion(wrapper)
    await wrapper.get('#delete_account_reason').setValue('a reason')
    await confirmAccountDeletion(wrapper)
    await flushPromises()
    expect(wrapper.get('[data-testid="dialog"]').attributes('data-open')).toBe('true')
    expect(wrapper.get<HTMLTextAreaElement>('#delete_account_reason').element.value).toBe(
      'a reason'
    )
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(1)
    expect(toastStoreState.error).not.toHaveBeenCalled()
    expect(toastStoreState.success).not.toHaveBeenCalled()
  })

  it('keeps the reason available for correction after an explicit rejection', async () => {
    profileMocks.deleteAccount.mockRejectedValueOnce(new ApiError('invalid reason', 422))
    const wrapper = createWrapper()
    await openAccountDeletion(wrapper)
    await wrapper.get('#delete_account_reason').setValue('original reason')
    await confirmAccountDeletion(wrapper)
    await flushPromises()
    expect(wrapper.get('[data-testid="dialog"]').attributes('data-open')).toBe('true')
    expect(wrapper.get<HTMLTextAreaElement>('#delete_account_reason').element.value).toBe(
      'original reason'
    )
    expect(toastStoreState.error).toHaveBeenCalledExactlyOnceWith('invalid reason')
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledOnce()
    await wrapper.get('[data-testid="dialog"] button:first-of-type').trigger('click')
    await confirmAccountDeletion(wrapper)
    expect(profileMocks.deleteAccount).toHaveBeenCalledOnce()
  })

  it('ignores dismissal during submission and releases the request on unmount', async () => {
    const pending = Promise.withResolvers<void>()
    profileMocks.deleteAccount.mockReturnValueOnce(pending.promise)
    const wrapper = createWrapper()
    await openAccountDeletion(wrapper)
    await confirmAccountDeletion(wrapper)
    wrapper.getComponent({ name: 'MockDialog' }).vm.$emit('update:isOpen', false)
    await flushPromises()
    expect(wrapper.get('[data-testid="dialog"]').attributes('data-open')).toBe('true')
    wrapper.unmount()
    expect(profileMocks.deleteAccount.mock.calls[0]?.[1].signal.aborted).toBe(true)
    pending.resolve()
    await flushPromises()
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledOnce()
    expect(toastStoreState.success).not.toHaveBeenCalled()
  })

  it('does not repeat logout or redirect a new session to recovery', async () => {
    profileMocks.getDeletionStatus.mockResolvedValueOnce({ is_deleted: true, can_restore: true })
    const logout = Promise.withResolvers<void>()
    authStoreState.logout.mockReturnValueOnce(logout.promise)
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#settings-tab-privacy').trigger('click')
    const restore = accountButton(wrapper, 'profile.restoreAccountAction')
    await restore.trigger('click')
    await restore.trigger('click')
    expect(authStoreState.logout).toHaveBeenCalledOnce()
    transitionAuthSessionScope(null)
    transitionAuthSessionScope(authStoreState.user.id)
    logout.resolve()
    await flushPromises()
    expect(profileMocks.replace).not.toHaveBeenCalled()
  })

  it('cancels outstanding deletion work when the same account signs in again', async () => {
    const pending = Promise.withResolvers<void>()
    profileMocks.deleteAccount.mockReturnValueOnce(pending.promise)
    const wrapper = createWrapper()
    await openAccountDeletion(wrapper)
    await confirmAccountDeletion(wrapper)
    transitionAuthSessionScope(null)
    transitionAuthSessionScope(authStoreState.user.id)
    await flushPromises()
    pending.resolve()
    await flushPromises()
    expect(profileMocks.deleteAccount.mock.calls[0]?.[1].signal.aborted).toBe(true)
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.account-status-card').text()).toContain('profile.accountActive')
    expect(toastStoreState.success).not.toHaveBeenCalled()
  })

  it('cancels an outstanding export as soon as the settings page unmounts', async () => {
    const pending = Promise.withResolvers<void>()
    profileMocks.exportData.mockReturnValueOnce(pending.promise)
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#settings-tab-privacy').trigger('click')
    await accountButton(wrapper, 'profile.exportDataAction').trigger('click')
    const options = profileMocks.exportData.mock.calls[0]?.[0]
    expect(options).toEqual({ signal: expect.any(AbortSignal), skipErrorToast: true })
    expect(options.signal.aborted).toBe(false)
    wrapper.unmount()
    expect(options.signal.aborted).toBe(true)
    pending.reject(new Error('late failure'))
    await flushPromises()
    expect(toastStoreState.error).not.toHaveBeenCalled()
    expect(toastStoreState.success).not.toHaveBeenCalled()
  })

  it('keeps a new export busy when a previous login for the same account finishes late', async () => {
    const old = Promise.withResolvers<void>()
    const current = Promise.withResolvers<void>()
    profileMocks.exportData.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#settings-tab-privacy').trigger('click')
    await accountButton(wrapper, 'profile.exportDataAction').trigger('click')
    transitionAuthSessionScope(null)
    expect(profileMocks.exportData.mock.calls[0]?.[0]?.signal.aborted).toBe(true)
    transitionAuthSessionScope(authStoreState.user.id)
    await flushPromises()
    const button = accountButton(wrapper, 'profile.exportDataAction')
    await button.trigger('click')
    old.resolve()
    await flushPromises()
    expect(toastStoreState.success).not.toHaveBeenCalled()
    await button.trigger('click')
    expect(profileMocks.exportData).toHaveBeenCalledTimes(2)
    expect(profileMocks.exportData.mock.calls[1]?.[0].signal.aborted).toBe(false)
    current.resolve()
    await flushPromises()
    expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.exportDataSuccess')
  })

  it('silently releases a cancelled export and reports the next failure once', async () => {
    profileMocks.exportData
      .mockRejectedValueOnce(new Error('cancelled'))
      .mockRejectedValueOnce(new ApiError('export unavailable', 503))
    profileMocks.isVerificationCancelledError.mockReturnValueOnce(true)
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#settings-tab-privacy').trigger('click')
    const button = accountButton(wrapper, 'profile.exportDataAction')
    await button.trigger('click')
    await flushPromises()
    expect(toastStoreState.error).not.toHaveBeenCalled()
    await button.trigger('click')
    await flushPromises()
    expect(profileMocks.exportData).toHaveBeenLastCalledWith({
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(toastStoreState.error).toHaveBeenCalledExactlyOnceWith('export unavailable')
    expect(toastStoreState.success).not.toHaveBeenCalled()
  })

  it('chooses the account recovery route before clearing the profile on logout', async () => {
    profileMocks.getDeletionStatus.mockResolvedValueOnce({
      is_deleted: true,
      can_restore: true,
      days_remaining: 7,
    })
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper
      .findAll('.settings-group-switcher__item')
      .find((item) => item.text().includes('settings.categoryPrivacy'))!
      .trigger('click')
    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.restoreAccountAction'))!
      .trigger('click')
    await flushPromises()

    expect(authStoreState.logout).toHaveBeenCalledExactlyOnceWith({
      name: 'login',
      query: { mode: 'restore', identifier: baseProfile.email },
      replace: true,
    })
    expect(profileMocks.replace).not.toHaveBeenCalled()
  })

  it('treats export and delete as accepted async account operations', async () => {
    profileMocks.exportData.mockResolvedValue(undefined)
    profileMocks.deleteAccount.mockResolvedValue(undefined)

    const wrapper = createWrapper()
    await flushPromises()

    await wrapper
      .findAll('.settings-group-switcher__item')
      .find((item) => item.text().includes('settings.categoryPrivacy'))!
      .trigger('click')
    await flushPromises()

    const exportButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.exportDataAction'))
    await exportButton!.trigger('click')
    await flushPromises()

    expect(profileMocks.exportData).toHaveBeenCalledTimes(1)
    expect(toastStoreState.success).toHaveBeenCalledWith('profile.exportDataSuccess')
    expect(authStoreState.logout).not.toHaveBeenCalled()

    const deleteActionButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.deleteAccountAction'))
    await deleteActionButton!.trigger('click')
    await flushPromises()

    const dialogTextareas = wrapper.findAll('textarea')
    await dialogTextareas.at(-1)!.setValue('cleanup')

    const dialogButtons = wrapper
      .findAll('button')
      .filter((button) => button.text().includes('profile.deleteAccountAction'))
    await dialogButtons.at(-1)!.trigger('click')
    await flushPromises()

    expect(profileMocks.deleteAccount).toHaveBeenCalledWith('cleanup', {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(authStoreState.logout).not.toHaveBeenCalled()
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(2)
    expect(profileMocks.getDataSummary).toHaveBeenCalledTimes(2)
    expect(profileMocks.replace).not.toHaveBeenCalled()
  })
})
