import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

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
    identity_provider: 'local',
    avatar_url: '',
  } as { identity_provider: string; avatar_url: string } | null,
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
      props: ['modelValue', 'disabled', 'selectLabel'],
      emits: ['update:modelValue', 'selected', 'error'],
      methods: { clear: vi.fn() },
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

const baseProfile = {
  username: 'domidoremi',
  full_name: 'Domi',
  bio: 'Hello world',
  email: 'domi@example.com',
  created_at: '2026-04-01T00:00:00.000Z',
  avatar_url: '',
  identity_provider: 'local',
}

async function selectAvatar(wrapper: ReturnType<typeof createWrapper>) {
  const readFile = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (
    this: FileReader
  ) {
    this.onload?.({
      target: { result: 'data:image/png;base64,AA==' },
    } as ProgressEvent<FileReader>)
  })
  wrapper
    .getComponent({ name: 'SketchDropUploader' })
    .vm.$emit('selected', [{ file: new File(['avatar'], 'photo.png', { type: 'image/png' }) }])
  await flushPromises()
  readFile.mockRestore()
  return wrapper.getComponent({ name: 'ImageCropper' })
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
    authStoreState.logout.mockReset()
    authStoreState.fetchCurrentUser.mockReset()
    authStoreState.user = { identity_provider: 'local', avatar_url: '' }
    transitionAuthSessionScope('profile-owner')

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
    profileMocks.validateUsername.mockReturnValue({ valid: true })
    profileMocks.updateProfile.mockResolvedValue({
      ...baseProfile,
      full_name: 'Updated Domi',
      bio: 'Updated bio',
    })
    profileMocks.ensureVerificationToken.mockResolvedValue('verify-token')
  })

  afterEach(() => {
    vi.restoreAllMocks()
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

  it.each([
    { label: 'display name', full_name: '', bio: baseProfile.bio },
    { label: 'bio', full_name: baseProfile.full_name, bio: '' },
    { label: 'display name and bio', full_name: '', bio: '' },
  ])('sends an explicit empty value when clearing $label', async ({ full_name, bio }) => {
    profileMocks.updateProfile.mockResolvedValueOnce({ ...baseProfile, full_name, bio })
    const wrapper = createWrapper()
    await flushPromises()

    await wrapper.get('#full_name').setValue(full_name)
    await wrapper.find('textarea').setValue(bio)
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()

    expect(profileMocks.updateProfile).toHaveBeenCalledExactlyOnceWith({
      username: undefined,
      full_name,
      bio,
    })
    expect(toastStoreState.success).toHaveBeenCalledWith('profile.updateSuccess')
    expect((wrapper.get('#full_name').element as HTMLInputElement).value).toBe(full_name)
    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe(bio)
  })

  it('preserves cleared fields after a failed save and retries them without duplicate requests', async () => {
    const pendingSave = Promise.withResolvers<typeof baseProfile>()
    profileMocks.updateProfile
      .mockReturnValueOnce(pendingSave.promise)
      .mockResolvedValueOnce({ ...baseProfile, full_name: '', bio: '' })
    const wrapper = createWrapper()
    await flushPromises()

    await wrapper.get('#full_name').setValue('')
    await wrapper.find('textarea').setValue('')
    await wrapper.get('form.settings-form').trigger('submit')
    await wrapper.get('form.settings-form').trigger('submit')
    expect(profileMocks.updateProfile).toHaveBeenCalledTimes(1)
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()

    pendingSave.reject(new Error('temporarily unavailable'))
    await flushPromises()
    expect(toastStoreState.success).not.toHaveBeenCalled()
    expect(toastStoreState.error).toHaveBeenCalledWith('common.error')
    expect((wrapper.get('#full_name').element as HTMLInputElement).value).toBe('')
    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe('')
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()

    expect(profileMocks.updateProfile).toHaveBeenCalledTimes(2)
    expect(profileMocks.updateProfile).toHaveBeenLastCalledWith({
      username: undefined,
      full_name: '',
      bio: '',
    })
    expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.updateSuccess')
  })

  it('uploads a cropped avatar once and blocks another selection until it finishes', async () => {
    const pendingUpload = Promise.withResolvers<{ url: string }>()
    profileMocks.uploadAvatar.mockReturnValueOnce(pendingUpload.promise)
    const wrapper = createWrapper()
    await flushPromises()
    const cropper = await selectAvatar(wrapper)
    const croppedImage = new Blob(['cropped'], { type: 'image/png' })

    cropper.vm.$emit('crop', croppedImage)
    cropper.vm.$emit('crop', croppedImage)
    await flushPromises()

    expect(profileMocks.uploadAvatar).toHaveBeenCalledTimes(1)
    expect(profileMocks.uploadAvatar.mock.calls[0]?.[0]).toMatchObject({
      name: 'avatar.png',
      type: 'image/png',
      size: croppedImage.size,
    })
    expect(wrapper.getComponent({ name: 'SketchDropUploader' }).props('disabled')).toBe(true)
    expect(wrapper.get('[data-testid="uploader"]').attributes('aria-busy')).toBe('true')
    expect(wrapper.get('#avatar-section [role="status"]').text()).toBe('uploader.status.uploading')
    expect(wrapper.find('[data-testid="image-cropper"]').exists()).toBe(false)

    wrapper
      .getComponent({ name: 'SketchDropUploader' })
      .vm.$emit('selected', [
        { file: new File(['another avatar'], 'other.png', { type: 'image/png' }) },
      ])
    await flushPromises()
    expect(wrapper.find('[data-testid="image-cropper"]').exists()).toBe(false)
    expect(toastStoreState.success).not.toHaveBeenCalled()

    pendingUpload.resolve({ url: '/avatars/new.png' })
    await flushPromises()

    expect(wrapper.get('.avatar-preview').attributes('src')).toBe('/avatars/new.png')
    expect(authStoreState.user?.avatar_url).toBe('/avatars/new.png')
    expect(profileMocks.refreshAvatarCache).toHaveBeenCalledTimes(1)
    expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.avatarUpdated')
    expect(toastStoreState.error).not.toHaveBeenCalled()
    expect(wrapper.getComponent({ name: 'SketchDropUploader' }).props('disabled')).toBe(false)
    expect(wrapper.get('[data-testid="uploader"]').attributes('aria-busy')).toBe('false')
    expect(wrapper.find('#avatar-section [role="status"]').exists()).toBe(false)
  })

  it('keeps the previous avatar after an upload failure and allows a fresh attempt', async () => {
    profileMocks.getProfile.mockResolvedValueOnce({
      ...baseProfile,
      avatar_url: '/avatars/old.png',
    })
    authStoreState.user!.avatar_url = '/avatars/old.png'
    profileMocks.uploadAvatar
      .mockRejectedValueOnce(new Error('upload unavailable'))
      .mockResolvedValueOnce({ url: '/avatars/retried.png' })
    const wrapper = createWrapper()
    await flushPromises()
    const cropper = await selectAvatar(wrapper)
    cropper.vm.$emit('crop', new Blob(['cropped'], { type: 'image/png' }))
    await flushPromises()

    expect(wrapper.get('.avatar-preview').attributes('src')).toBe('/avatars/old.png')
    expect(authStoreState.user?.avatar_url).toBe('/avatars/old.png')
    expect(profileMocks.refreshAvatarCache).not.toHaveBeenCalled()
    expect(toastStoreState.error).toHaveBeenCalledExactlyOnceWith('common.error')
    expect(toastStoreState.success).not.toHaveBeenCalled()
    expect(wrapper.getComponent({ name: 'SketchDropUploader' }).props('disabled')).toBe(false)

    const retryCropper = await selectAvatar(wrapper)
    retryCropper.vm.$emit('crop', new Blob(['retry'], { type: 'image/png' }))
    await flushPromises()

    expect(profileMocks.uploadAvatar).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.avatar-preview').attributes('src')).toBe('/avatars/retried.png')
    expect(authStoreState.user?.avatar_url).toBe('/avatars/retried.png')
    expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.avatarUpdated')
  })

  it('confirms the returned avatar without a redundant session read that can fail', async () => {
    profileMocks.uploadAvatar.mockResolvedValueOnce({ url: '/avatars/confirmed.png' })
    authStoreState.fetchCurrentUser.mockRejectedValueOnce(new Error('session read unavailable'))
    const wrapper = createWrapper()
    await flushPromises()
    const cropper = await selectAvatar(wrapper)

    cropper.vm.$emit('crop', new Blob(['cropped'], { type: 'image/png' }))
    await flushPromises()

    expect(wrapper.get('.avatar-preview').attributes('src')).toBe('/avatars/confirmed.png')
    expect(authStoreState.user?.avatar_url).toBe('/avatars/confirmed.png')
    expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.avatarUpdated')
    expect(toastStoreState.error).not.toHaveBeenCalled()
    expect(authStoreState.fetchCurrentUser).not.toHaveBeenCalled()
  })

  it.each(
    [
      { label: 'sign-out', principalId: null },
      { label: 'account replacement', principalId: 'another-user' },
      { label: 'a new session for the same account', principalId: 'profile-owner' },
    ].flatMap((session) =>
      (['success', 'failure'] as const).map((outcome) => ({ ...session, outcome }))
    )
  )('ignores a late avatar upload $outcome after $label', async ({ principalId, outcome }) => {
    const pendingUpload = Promise.withResolvers<{ url: string }>()
    profileMocks.uploadAvatar.mockReturnValueOnce(pendingUpload.promise)
    const wrapper = createWrapper()
    await flushPromises()
    const cropper = await selectAvatar(wrapper)
    cropper.vm.$emit('crop', new Blob(['cropped'], { type: 'image/png' }))
    await flushPromises()

    transitionAuthSessionScope(principalId)
    const currentUser = principalId
      ? { identity_provider: 'google', avatar_url: '/avatars/current-session.png' }
      : null
    authStoreState.user = currentUser
    if (outcome === 'success') {
      pendingUpload.resolve({ url: '/avatars/previous-session.png' })
    } else {
      pendingUpload.reject(new Error('previous session upload failed'))
    }
    await flushPromises()

    expect(authStoreState.user).toEqual(
      principalId
        ? { identity_provider: 'google', avatar_url: '/avatars/current-session.png' }
        : null
    )
    expect(wrapper.find('img.avatar-preview').exists()).toBe(false)
    expect(profileMocks.refreshAvatarCache).not.toHaveBeenCalled()
    expect(toastStoreState.success).not.toHaveBeenCalled()
    expect(toastStoreState.error).not.toHaveBeenCalled()
    expect(wrapper.getComponent({ name: 'SketchDropUploader' }).props('disabled')).toBe(false)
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
