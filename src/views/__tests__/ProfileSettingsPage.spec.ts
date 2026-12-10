import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const profileMocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  getProfile: vi.fn(),
  getDeletionStatus: vi.fn(),
  getDataSummary: vi.fn(),
  validateUsername: vi.fn(),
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
  isLoggingOut: false,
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

    constructor(status: number, message: string) {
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
      validateUsername: profileMocks.validateUsername,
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
        '<button :type="type || \'button\'" :disabled="disabled" :data-loading="loading" @click="$emit(\'click\', $event)"><slot /></button>',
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
      template: '<div data-testid="uploader" />',
    }),
  }
})

vi.mock('@/components/ui/ImageCropper.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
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
        AsyncComponentWrapper: {
          props: ['isOpen', 'action', 'targetEmail', 'verificationToken', 'imageSrc'],
          template:
            '<div data-testid="async-component-wrapper" :data-open="String(isOpen)" :data-action="action" :data-target-email="targetEmail" :data-token="verificationToken" :data-image-src="imageSrc" />',
        },
      },
      mocks: {
        $t: (key: string) => key,
      },
    },
  })
}

const baseProfile = {
  username: 'domidoremi',
  full_name: 'Domi',
  bio: 'Hello world',
  email: 'domi@example.com',
  created_at: '2026-04-01T00:00:00.000Z',
  avatar_url: '',
  identity_provider: 'local',
}

const baseDeletionStatus = {
  is_deleted: false,
  can_restore: false,
  days_remaining: null,
}

const baseDataSummary = {
  username: 'domidoremi',
  email: 'domi@example.com',
  created_at: '2026-04-01T00:00:00.000Z',
  data_counts: {
    favorites: 2,
    comments: 3,
  },
}

describe('ProfileSettingsPage', () => {
  beforeEach(() => {
    profileMocks.push.mockReset()
    profileMocks.replace.mockReset()
    profileMocks.getProfile.mockReset()
    profileMocks.getDeletionStatus.mockReset()
    profileMocks.getDataSummary.mockReset()
    profileMocks.validateUsername.mockReset()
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
    authStoreState.user = {
      id: 'user-a',
      identity_provider: 'local',
      avatar_url: '',
    }
    authStoreState.isLoggingOut = false
    authStoreState.logout.mockReset()
    authStoreState.fetchCurrentUser.mockReset()

    profileMocks.getProfile.mockResolvedValue({ ...baseProfile })
    profileMocks.getDeletionStatus.mockResolvedValue({ ...baseDeletionStatus })
    profileMocks.getDataSummary.mockResolvedValue({ ...baseDataSummary })
    profileMocks.validateUsername.mockReturnValue({ valid: true })
    profileMocks.updateProfile.mockResolvedValue({
      ...baseProfile,
      full_name: 'Updated Domi',
      bio: 'Updated bio',
    })
    profileMocks.ensureVerificationToken.mockResolvedValue('verify-token')
  })

  afterEach(() => {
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
    wrapper.unmount()
  })

  it('keeps the latest deletion status and summary when older requests resolve later', async () => {
    const staleDeletionRequest = Promise.withResolvers<typeof baseDeletionStatus>()
    const currentDeletionRequest = Promise.withResolvers<typeof baseDeletionStatus>()
    const staleSummaryRequest = Promise.withResolvers<typeof baseDataSummary>()
    const currentSummaryRequest = Promise.withResolvers<typeof baseDataSummary>()
    profileMocks.getDeletionStatus
      .mockReturnValueOnce(staleDeletionRequest.promise)
      .mockReturnValueOnce(currentDeletionRequest.promise)
    profileMocks.getDataSummary
      .mockReturnValueOnce(staleSummaryRequest.promise)
      .mockReturnValueOnce(currentSummaryRequest.promise)

    const wrapper = createWrapper()
    await flushPromises()
    const staleDeletionSignal = profileMocks.getDeletionStatus.mock.calls[0]?.[0]?.signal
    const staleSummarySignal = profileMocks.getDataSummary.mock.calls[0]?.[0]?.signal

    await wrapper.get('header button').trigger('click')
    await flushPromises()

    expect(staleDeletionSignal?.aborted).toBe(true)
    expect(staleSummarySignal?.aborted).toBe(true)

    currentDeletionRequest.resolve({
      ...baseDeletionStatus,
      is_deleted: true,
      can_restore: true,
    })
    currentSummaryRequest.resolve({
      ...baseDataSummary,
      username: 'latest-user',
      data_counts: { favorites: 8, comments: 13 },
    })
    await flushPromises()

    staleDeletionRequest.resolve({ ...baseDeletionStatus })
    staleSummaryRequest.resolve({ ...baseDataSummary, username: 'stale-user' })
    await flushPromises()

    expect(wrapper.get('.settings-overview__meta').text()).toContain(
      'profile.accountDeletionPending'
    )
    expect(wrapper.get('.account-summary-card').text()).toContain('@latest-user')
    expect(wrapper.get('.account-summary-card').text()).not.toContain('@stale-user')
    expect(wrapper.findAll('.account-count-value').map((item) => item.text())).toEqual(['8', '13'])
    wrapper.unmount()
  })

  it('keeps current requests loading and ignores feedback from superseded failures', async () => {
    const staleDeletionRequest = Promise.withResolvers<typeof baseDeletionStatus>()
    const currentDeletionRequest = Promise.withResolvers<typeof baseDeletionStatus>()
    const staleSummaryRequest = Promise.withResolvers<typeof baseDataSummary>()
    const currentSummaryRequest = Promise.withResolvers<typeof baseDataSummary>()
    profileMocks.getDeletionStatus
      .mockReturnValueOnce(staleDeletionRequest.promise)
      .mockReturnValueOnce(currentDeletionRequest.promise)
    profileMocks.getDataSummary
      .mockResolvedValueOnce({ ...baseDataSummary })
      .mockReturnValueOnce(staleSummaryRequest.promise)
      .mockReturnValueOnce(currentSummaryRequest.promise)

    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('.account-summary-card__header button').trigger('click')
    await flushPromises()
    await wrapper.get('header button').trigger('click')
    await flushPromises()

    staleDeletionRequest.reject(new Error('stale deletion status failed'))
    staleSummaryRequest.reject(new Error('stale data summary failed'))
    await flushPromises()

    expect(wrapper.findAll('.settings-overview__meta-value').at(-1)?.text()).toBe('common.loading')
    expect(wrapper.get('.account-summary-card__header button').attributes('data-loading')).toBe(
      'true'
    )
    expect(wrapper.get('.account-summary-card').text()).toContain('@domidoremi')
    expect(toastStoreState.error).not.toHaveBeenCalled()

    currentDeletionRequest.resolve({ ...baseDeletionStatus })
    currentSummaryRequest.resolve({ ...baseDataSummary, username: 'latest-user' })
    await flushPromises()

    expect(wrapper.findAll('.settings-overview__meta-value').at(-1)?.text()).toBe(
      'profile.accountActive'
    )
    expect(wrapper.get('.account-summary-card__header button').attributes('data-loading')).toBe(
      'false'
    )
    expect(wrapper.get('.account-summary-card').text()).toContain('@latest-user')
    wrapper.unmount()
  })

  it('clears the previous account and ignores late responses after an account switch', async () => {
    const staleProfileRequest = Promise.withResolvers<typeof baseProfile>()
    const currentProfileRequest = Promise.withResolvers<typeof baseProfile>()
    const staleSummaryRequest = Promise.withResolvers<typeof baseDataSummary>()
    const currentSummaryRequest = Promise.withResolvers<typeof baseDataSummary>()
    profileMocks.getProfile
      .mockReturnValueOnce(staleProfileRequest.promise)
      .mockReturnValueOnce(currentProfileRequest.promise)
    profileMocks.getDataSummary
      .mockReturnValueOnce(staleSummaryRequest.promise)
      .mockReturnValueOnce(currentSummaryRequest.promise)

    const wrapper = createWrapper()
    await flushPromises()

    authStoreState.user.id = 'user-b'
    await flushPromises()

    expect(wrapper.text()).not.toContain('domi@example.com')
    expect(wrapper.text()).not.toContain('domidoremi')

    const currentProfile = {
      ...baseProfile,
      username: 'user-b',
      full_name: 'User B',
      email: 'user-b@example.com',
    }
    currentProfileRequest.resolve(currentProfile)
    currentSummaryRequest.resolve({
      ...baseDataSummary,
      username: 'user-b',
      email: 'user-b@example.com',
    })
    await flushPromises()

    expect(wrapper.text()).toContain('user-b@example.com')
    expect(wrapper.text()).toContain('User B')

    staleProfileRequest.resolve({ ...baseProfile })
    staleSummaryRequest.resolve({ ...baseDataSummary })
    await flushPromises()

    expect(wrapper.text()).toContain('user-b@example.com')
    expect(wrapper.text()).not.toContain('domi@example.com')
    expect(wrapper.text()).not.toContain('@domidoremi')
    wrapper.unmount()
  })

  it('does not start account operations while logout is pending', async () => {
    const wrapper = createWrapper()
    await flushPromises()

    authStoreState.isLoggingOut = true
    await wrapper.get('#full_name').setValue('Changed during logout')
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()

    expect(profileMocks.updateProfile).not.toHaveBeenCalled()
    expect(toastStoreState.success).not.toHaveBeenCalledWith('profile.updateSuccess')
    wrapper.unmount()
  })

  it('cancels pending deletion status and summary requests when unmounted', async () => {
    const deletionRequest = Promise.withResolvers<typeof baseDeletionStatus>()
    const summaryRequest = Promise.withResolvers<typeof baseDataSummary>()
    profileMocks.getDeletionStatus.mockReturnValueOnce(deletionRequest.promise)
    profileMocks.getDataSummary.mockReturnValueOnce(summaryRequest.promise)

    const wrapper = createWrapper()
    await flushPromises()
    const deletionSignal = profileMocks.getDeletionStatus.mock.calls[0]?.[0]?.signal
    const summarySignal = profileMocks.getDataSummary.mock.calls[0]?.[0]?.signal
    wrapper.unmount()

    expect(deletionSignal?.aborted).toBe(true)
    expect(summarySignal?.aborted).toBe(true)

    deletionRequest.resolve({ ...baseDeletionStatus })
    summaryRequest.resolve({ ...baseDataSummary, username: 'late-user' })
    await flushPromises()

    expect(toastStoreState.error).not.toHaveBeenCalled()
  })

  it('saves profile updates without keeping security workflows on the settings page', async () => {
    const wrapper = createWrapper()
    await flushPromises()

    await wrapper.get('#full_name').setValue('Updated Domi')
    await wrapper.find('textarea').setValue('Updated bio')
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()

    expect(profileMocks.updateProfile).toHaveBeenCalledWith({
      username: undefined,
      full_name: 'Updated Domi',
      bio: 'Updated bio',
    })
    expect(toastStoreState.success).toHaveBeenCalledWith('profile.updateSuccess')
    expect(wrapper.text()).not.toContain('email.changeEmailTitle')
    expect(wrapper.text()).not.toContain('profile.changePassword')
    expect(profileMocks.ensureVerificationToken).not.toHaveBeenCalled()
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

    expect(profileMocks.deleteAccount).toHaveBeenCalledWith('cleanup')
    expect(authStoreState.logout).not.toHaveBeenCalled()
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(2)
    expect(profileMocks.getDataSummary).toHaveBeenCalledTimes(2)
    expect(profileMocks.replace).not.toHaveBeenCalled()
  })
})
