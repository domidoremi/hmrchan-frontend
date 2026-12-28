import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import { createMemoryHistory, createRouter, routerKey, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { refreshAvatarCache } from '@/composables/useUserAvatar'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import {
  getActiveUpdateBlockerIds,
  resetUpdateBlockersForTest,
} from '@/utils/app-update/updateBlockers'

enableAutoUnmount(afterEach)

const i18nLocale = ref<'keys' | 'en' | 'ja'>('keys')
const i18nMessages: Record<string, Record<string, string>> = {
  en: { 'common.error': 'Unable to load profile' },
  ja: { 'common.error': 'プロフィールを読み込めませんでした' },
}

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
    full_name: '',
    bio: '',
  },
  logout: vi.fn(),
  fetchCurrentUser: vi.fn(),
})

const toastStoreState = reactive({
  success: vi.fn(),
  error: vi.fn(),
})

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({
    t: (key: string) => i18nMessages[i18nLocale.value]?.[key] ?? key,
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

vi.mock('@/composables/useUserAvatar', { spy: true })

vi.mock('@/utils/crypto', () => ({
  checkPasswordStrength: profileMocks.checkPasswordStrength,
}))

vi.mock('@/api/verificationBridge', () => ({
  ensureVerificationToken: profileMocks.ensureVerificationToken,
  isVerificationCancelledError: profileMocks.isVerificationCancelledError,
}))

vi.mock('@/views/profile-settings/profileSettingsModel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/views/profile-settings/profileSettingsModel')>()),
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

import ProfileSettingsPage from '../ProfileSettingsPage.vue'
import { ApiError } from '@/api'

function createPageOptions() {
  return {
    stubs: {
      JournalDisplaySettings: {
        template: '<div class="journal-display-settings" />',
      },
      teleport: true,
      transition: false,
      ImageCropper: {
        name: 'ImageCropper',
        props: ['imageSrc'],
        emits: ['crop', 'cancel'],
        template: '<div data-testid="image-cropper" :data-image-src="imageSrc" />',
      },
    },
    mocks: {
      $t: (key: string) => key,
    },
  }
}

function createWrapper() {
  const global = createPageOptions()
  return mount(ProfileSettingsPage, {
    global: {
      ...global,
      stubs: { ...global.stubs, ProfileDraftLeaveGuard: true },
      provide: { [routerKey]: { push: profileMocks.push, replace: profileMocks.replace } },
    },
  })
}

async function mountSettingsRoute() {
  const target = { template: '<div />' }
  const history = createMemoryHistory()
  const router = createRouter({
    history,
    routes: [
      { path: '/profile/settings', name: 'profile-settings', component: ProfileSettingsPage },
      { path: '/profile', component: target },
      { path: '/', component: target },
      { path: '/login', name: 'login', component: target },
      { path: '/session-unavailable', name: 'session-unavailable', component: target },
    ],
  })
  await router.push('/')
  await router.push('/profile')
  await router.push('/profile/settings')
  const wrapper = mount(RouterView, {
    attachTo: document.body,
    global: { ...createPageOptions(), plugins: [router] },
  })
  await flushPromises()
  return { wrapper, router, history }
}

async function selectAvatar(wrapper: VueWrapper) {
  const input = wrapper.get('input[type="file"]')
  Object.defineProperty(input.element, 'files', {
    configurable: true,
    value: [new File(['image'], 'avatar.jpg', { type: 'image/jpeg' })],
  })
  await input.trigger('change')
  return vi.waitFor(() => wrapper.getComponent({ name: 'ImageCropper' }))
}

const cropped = new Blob(['cropped'], { type: 'image/png' })

const baseProfile = {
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
    i18nLocale.value = 'keys'
    resetUpdateBlockersForTest()
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = vi.fn(() => 'blob:preview')
        static override revokeObjectURL = vi.fn()
      }
    )
    authStoreState.user.avatar_url = ''
    authStoreState.user.full_name = baseProfile.full_name
    authStoreState.user.bio = baseProfile.bio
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
    vi.mocked(refreshAvatarCache).mockClear()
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
    profileMocks.validateUsername.mockReturnValue({ valid: true })
    profileMocks.updateProfile.mockResolvedValue({
      ...baseProfile,
      full_name: 'Updated Domi',
      bio: 'Updated bio',
    })
    profileMocks.ensureVerificationToken.mockResolvedValue('verify-token')
  })

  afterEach(() => {
    resetUpdateBlockersForTest()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it.each(['generic', 'API'] as const)(
    'keeps the %s load error visible when the language changes without refetching',
    async (kind) => {
      i18nLocale.value = 'en'
      const apiMessage = 'Profile is temporarily unavailable'
      profileMocks.getProfile.mockRejectedValueOnce(
        kind === 'API' ? new ApiError(500, apiMessage) : new Error('Request failed')
      )
      const wrapper = createWrapper()
      await flushPromises()

      expect(profileMocks.getProfile).toHaveBeenCalledOnce()
      expect(wrapper.get('[data-testid="state-indicator"]').attributes()).toMatchObject({
        'data-variant': 'error',
        'data-description': kind === 'API' ? apiMessage : 'Unable to load profile',
      })
      const requests = [
        profileMocks.getProfile,
        profileMocks.getDeletionStatus,
        profileMocks.getDataSummary,
      ]
      const requestCounts = requests.map((request) => request.mock.calls.length)

      i18nLocale.value = 'ja'
      await flushPromises()

      expect(wrapper.get('[data-testid="state-indicator"]').attributes()).toMatchObject({
        'data-variant': 'error',
        'data-description': kind === 'API' ? apiMessage : 'プロフィールを読み込めませんでした',
      })
      expect(requests.map((request) => request.mock.calls.length)).toEqual(requestCounts)
    }
  )

  it('loads profile dashboard, refreshes data, and switches embedded settings groups', async () => {
    const wrapper = createWrapper()
    expect(getActiveUpdateBlockerIds()).toEqual([])
    await flushPromises()
    expect(getActiveUpdateBlockerIds()).toEqual([])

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
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it.each(['full_name', 'bio'] as const)(
    'blocks updates for unsaved %s changes and clears the blocker on revert or unmount',
    async (field) => {
      const wrapper = createWrapper()
      await flushPromises()
      const input = wrapper.get(`#${field}`)

      await input.setValue('Unsaved edit')
      expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
      await input.setValue(baseProfile[field])
      expect(getActiveUpdateBlockerIds()).toEqual([])

      await input.setValue('')
      expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
      await input.setValue(baseProfile[field])
      expect(getActiveUpdateBlockerIds()).toEqual([])

      await input.setValue('Unsaved before leaving')
      expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
      wrapper.unmount()
      expect(getActiveUpdateBlockerIds()).toEqual([])
    }
  )

  it('preserves changed fields on dashboard refresh and resets them on explicit form reset', async () => {
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#bio').setValue('')
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
    profileMocks.getProfile.mockResolvedValueOnce({
      ...baseProfile,
      full_name: 'Updated on server',
      bio: 'Saved bio',
    })

    await wrapper.get('header button').trigger('click')
    await flushPromises()

    expect((wrapper.get('#full_name').element as HTMLInputElement).value).toBe('Updated on server')
    expect((wrapper.get('#bio').element as HTMLTextAreaElement).value).toBe('')
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()
    expect(profileMocks.updateProfile).toHaveBeenCalledExactlyOnceWith(
      { bio: '' },
      expect.anything()
    )

    await wrapper.get('#bio').setValue('Unsaved edit')
    profileMocks.getProfile.mockResolvedValueOnce({
      ...baseProfile,
      full_name: 'Latest server name',
      bio: 'Latest server bio',
    })
    await wrapper.get('.form-actions button:last-child').trigger('click')
    await flushPromises()

    expect((wrapper.get('#full_name').element as HTMLInputElement).value).toBe('Latest server name')
    expect((wrapper.get('#bio').element as HTMLTextAreaElement).value).toBe('Latest server bio')
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it.each(['refresh', 'reset'])(
    'keeps the form open and preserves edits made during %s',
    async (action) => {
      const wrapper = createWrapper()
      await flushPromises()
      const draft = wrapper.get<HTMLTextAreaElement>('#bio')
      await draft.setValue('Previous draft')
      const pending = Promise.withResolvers<typeof baseProfile>()
      profileMocks.getProfile.mockReturnValueOnce(pending.promise)

      await wrapper
        .get(action === 'refresh' ? 'header button' : '.form-actions button:last-child')
        .trigger('click')

      expect(wrapper.get('#bio').element).toBe(draft.element)
      expect(draft.element.value).toBe('Previous draft')
      expect(wrapper.get('header button').attributes('disabled')).toBeDefined()
      expect(
        wrapper.get('.form-actions button[type="submit"]').attributes('disabled')
      ).toBeDefined()
      await draft.setValue('Newer draft')
      pending.resolve({ ...baseProfile, full_name: 'Latest server name', bio: 'Latest server bio' })
      await flushPromises()

      expect(wrapper.get<HTMLInputElement>('#full_name').element.value).toBe('Latest server name')
      expect(draft.element.value).toBe('Newer draft')
      await wrapper.get('form.settings-form').trigger('submit')
      await flushPromises()
      expect(profileMocks.updateProfile).toHaveBeenCalledExactlyOnceWith(
        { bio: 'Newer draft' },
        expect.anything()
      )
    }
  )

  it('shows a retryable error when the initial profile is invalid', async () => {
    profileMocks.getProfile.mockResolvedValueOnce({ ...baseProfile, username: ' ' })
    const wrapper = createWrapper()
    await flushPromises()

    expect(wrapper.get('[data-testid="state-indicator"]').attributes('data-variant')).toBe('error')
    expect(toastStoreState.error).not.toHaveBeenCalled()
    await wrapper.get('header button').trigger('click')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('#full_name').element.value).toBe(baseProfile.full_name)
  })

  it.each([
    null,
    undefined,
    {},
    { ...baseProfile, full_name: 42 },
    { ...baseProfile, email: null },
  ])('keeps the existing profile and draft when refresh returns %o', async (invalidResponse) => {
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#bio').setValue('')
    profileMocks.getProfile.mockResolvedValueOnce(invalidResponse)

    await wrapper.get('header button').trigger('click')
    await flushPromises()

    expect(wrapper.get<HTMLInputElement>('#full_name').element.value).toBe(baseProfile.full_name)
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('')
    expect(toastStoreState.error).toHaveBeenCalledExactlyOnceWith('common.error')
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])

    profileMocks.getProfile.mockResolvedValueOnce({ ...baseProfile, full_name: 'Server name' })
    await wrapper.get('header button').trigger('click')
    await flushPromises()

    expect(wrapper.get<HTMLInputElement>('#full_name').element.value).toBe('Server name')
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('')
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()
    expect(profileMocks.updateProfile).toHaveBeenCalledExactlyOnceWith(
      { bio: '' },
      expect.anything()
    )
  })

  it('aborts stale account status and summary reads when refreshing settings data', async () => {
    const staleStatus = Promise.withResolvers<{
      is_deleted: boolean
      can_restore: boolean
      days_remaining: number | null
    }>()
    const staleSummary = Promise.withResolvers<Record<string, unknown>>()
    profileMocks.getDeletionStatus
      .mockReturnValueOnce(staleStatus.promise)
      .mockResolvedValueOnce({ is_deleted: true, can_restore: true, days_remaining: 5 })
    profileMocks.getDataSummary
      .mockReturnValueOnce(staleSummary.promise)
      .mockResolvedValueOnce({ data_counts: { favorites: 9, comments: 4 } })

    const wrapper = createWrapper()
    await flushPromises()
    const staleStatusSignal = profileMocks.getDeletionStatus.mock.calls[0]![0].signal as AbortSignal
    const staleSummarySignal = profileMocks.getDataSummary.mock.calls[0]![0].signal as AbortSignal

    await wrapper.find('header button').trigger('click')
    await flushPromises()

    expect(staleStatusSignal.aborted).toBe(true)
    expect(staleSummarySignal.aborted).toBe(true)
    expect(wrapper.text()).toContain('profile.accountDeletionPending')
    expect(wrapper.findAll('.account-count-value').map((value) => value.text())).toEqual(['9', '4'])

    staleStatus.resolve({ is_deleted: true, can_restore: true, days_remaining: 5 })
    staleSummary.resolve({ data_counts: { favorites: 1, comments: 2 } })
    await flushPromises()

    expect(wrapper.text()).toContain('profile.accountDeletionPending')
    expect(wrapper.findAll('.account-count-value').map((value) => value.text())).toEqual(['9', '4'])
    expect(wrapper.text()).not.toContain('profile.dataSummaryUnavailable')
    wrapper.unmount()
  })

  it('aborts private account reads and ignores stale results on session reset', async () => {
    const staleProfile = Promise.withResolvers<typeof baseProfile>()
    const staleStatus = Promise.withResolvers<{
      is_deleted: boolean
      can_restore: boolean
      days_remaining: number | null
    }>()
    const staleSummary = Promise.withResolvers<Record<string, unknown>>()
    const wrapper = createWrapper()
    await flushPromises()
    profileMocks.getProfile.mockReturnValueOnce(staleProfile.promise)
    profileMocks.getDeletionStatus.mockReturnValueOnce(staleStatus.promise)
    profileMocks.getDataSummary.mockReturnValueOnce(staleSummary.promise)
    await wrapper.get('header button').trigger('click')
    await flushPromises()
    const profileSignal = profileMocks.getProfile.mock.lastCall?.[0].signal as AbortSignal
    const statusSignal = profileMocks.getDeletionStatus.mock.lastCall?.[0].signal as AbortSignal
    const summarySignal = profileMocks.getDataSummary.mock.lastCall?.[0].signal as AbortSignal

    resetPrivateSessionState()

    expect(profileSignal.aborted).toBe(true)
    expect(statusSignal.aborted).toBe(true)
    expect(summarySignal.aborted).toBe(true)
    staleProfile.resolve({ ...baseProfile, full_name: 'Previous account' })
    staleStatus.resolve({ is_deleted: false, can_restore: false, days_remaining: null })
    staleSummary.resolve({ data_counts: { favorites: 40, comments: 30 } })
    await flushPromises()

    expect((wrapper.get('#full_name').element as HTMLInputElement).value).toBe(
      baseProfile.full_name
    )
    expect(wrapper.findAll('.account-count-value').map((value) => value.text())).toEqual(['2', '3'])
    expect(wrapper.get('.account-status-card').text()).not.toContain(
      'profile.accountDeletionPendingHint'
    )
  })

  it('waits for a confirmed account status and retries a failed read independently', async () => {
    const pending = Promise.withResolvers<never>()
    profileMocks.getDeletionStatus
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ is_deleted: true, can_restore: true, days_remaining: 5 })
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#settings-tab-privacy').trigger('click')
    const card = wrapper.get('.account-status-card')
    const overview = wrapper.get('.settings-overview')
    expect(card.text()).toContain('profile.accountStatusLoadingHint')
    expect(card.text()).not.toContain('profile.deleteAccountAction')
    expect(card.text()).not.toContain('profile.restoreAccountAction')

    pending.reject(new Error('Offline'))
    await flushPromises()
    expect(overview.text()).toContain('profile.accountStatusUnavailable')
    expect(card.text()).toContain('profile.accountStatusUnavailable')
    expect(card.text()).not.toContain('profile.accountActive')
    expect(card.text()).not.toContain('profile.deleteAccountAction')
    expect(card.text()).toContain('profile.exportDataAction')
    const retry = card.get('.account-actions button:last-child')
    expect(retry.text()).toContain('common.retry')
    await retry.trigger('click')
    await flushPromises()
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(2)
    expect(profileMocks.getProfile).toHaveBeenCalledTimes(1)
    expect(profileMocks.getDataSummary).toHaveBeenCalledTimes(1)
    expect(overview.text()).toContain('profile.accountDeletionPending')
    expect(card.text()).toContain('profile.accountDeletionPendingHint')
    expect(card.text()).toContain('profile.restoreAccountAction')
    expect(card.text()).not.toContain('common.retry')
  })

  it.each([
    [true, undefined, 'profile.accountRestoreAvailableHint'],
    [true, 0, 'profile.accountRestoreAvailableHint'],
    [false, 5, 'profile.accountRestoreUnavailableHint'],
  ] as const)('respects can_restore=%s with %s days left', async (canRestore, days, hint) => {
    profileMocks.getDeletionStatus.mockResolvedValueOnce({
      is_deleted: true,
      can_restore: canRestore,
      days_remaining: days,
    })
    const wrapper = createWrapper()
    await flushPromises()
    const card = wrapper.get('.account-status-card')
    expect(card.text()).toContain(hint)
    expect(card.text()).not.toContain('profile.accountDeletionPendingHint')
    expect(card.text().includes('profile.restoreAccountAction')).toBe(canRestore)
    expect(card.text()).not.toContain('profile.deleteAccountAction')
  })

  it('reuses the uploader preview until the crop is dismissed or the page closes', async () => {
    const wrapper = createWrapper()
    await flushPromises()
    const cropper = await selectAvatar(wrapper)
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
    expect(cropper.attributes('data-image-src')).toBe('blob:preview')
    expect(URL.createObjectURL).toHaveBeenCalledOnce()
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    cropper.vm.$emit('cancel')
    await flushPromises()
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:preview')
    expect(getActiveUpdateBlockerIds()).toEqual([])
    expect(profileMocks.uploadAvatar).not.toHaveBeenCalled()
    await selectAvatar(wrapper)
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
    wrapper.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2)
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it('releases the avatar preview at session reset before the settings page unmounts', async () => {
    const wrapper = createWrapper()
    await flushPromises()
    const cropper = await selectAvatar(wrapper)

    resetPrivateSessionState()
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:preview')
    cropper.vm.$emit('crop', cropped)
    await flushPromises()

    expect(wrapper.find('[data-testid="image-cropper"]').exists()).toBe(false)
    expect(profileMocks.uploadAvatar).not.toHaveBeenCalled()
    expect(getActiveUpdateBlockerIds()).toEqual([])
    wrapper.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
  })

  it.each(['leave', 'switch account', 'late failure'])(
    'discards an old avatar upload on %s',
    async (change) => {
      const pending = Promise.withResolvers<{ url: string }>()
      profileMocks.uploadAvatar.mockReturnValueOnce(pending.promise)
      const wrapper = createWrapper()
      await flushPromises()
      const cropper = await selectAvatar(wrapper)
      cropper.vm.$emit('crop', cropped)
      await flushPromises()
      const signal = profileMocks.uploadAvatar.mock.lastCall?.[1]?.signal
      expect(profileMocks.uploadAvatar).toHaveBeenCalledExactlyOnceWith(expect.any(File), {
        signal: expect.any(AbortSignal),
        skipErrorToast: true,
      })
      if (change === 'leave') wrapper.unmount()
      else resetPrivateSessionState()
      authStoreState.user.avatar_url = '/current.png'
      if (change === 'late failure') pending.reject(new Error('Offline'))
      else pending.resolve({ url: '/old.png' })
      await flushPromises()
      expect(authStoreState.user.avatar_url).toBe('/current.png')
      expect(refreshAvatarCache).not.toHaveBeenCalled()
      expect(authStoreState.fetchCurrentUser).not.toHaveBeenCalled()
      expect(toastStoreState.success).not.toHaveBeenCalled()
      expect(toastStoreState.error).not.toHaveBeenCalled()
      expect(signal?.aborted).toBe(true)
      expect(wrapper.find('.avatar-retry').exists()).toBe(false)
      if (change !== 'leave') wrapper.unmount()
    }
  )

  it('prevents overlapping avatar uploads and lets the user try again after failure', async () => {
    const pending = Promise.withResolvers<{ url: string }>()
    const retried = Promise.withResolvers<{ url: string }>()
    profileMocks.uploadAvatar
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(retried.promise)
    const wrapper = createWrapper()
    await flushPromises()
    const cropper = await selectAvatar(wrapper)
    cropper.vm.$emit('crop', cropped)
    cropper.vm.$emit('crop', cropped)
    await flushPromises()
    expect(profileMocks.uploadAvatar).toHaveBeenCalledOnce()
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
    expect(wrapper.get('input[type="file"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[role="status"]').text()).toBe('uploader.status.uploading')
    expect(wrapper.get('header button').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.form-actions button[type="button"]').attributes('disabled')).toBeDefined()
    await wrapper.get('form.settings-form').trigger('submit')
    expect(profileMocks.updateProfile).not.toHaveBeenCalled()
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:preview')
    pending.reject(new Error('Offline'))
    await flushPromises()
    expect(toastStoreState.error).toHaveBeenCalledOnce()
    expect(wrapper.get('input[type="file"]').attributes('disabled')).toBeUndefined()
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
    expect(profileMocks.uploadAvatar).toHaveBeenCalledOnce()
    const retry = wrapper.get('.avatar-retry button')
    expect(retry.text()).toBe('common.retry')
    await Promise.all([retry.trigger('click'), retry.trigger('click')])
    expect(profileMocks.uploadAvatar).toHaveBeenCalledTimes(2)
    expect(profileMocks.uploadAvatar.mock.calls[1]?.[0]).toBe(
      profileMocks.uploadAvatar.mock.calls[0]?.[0]
    )
    expect(wrapper.find('[data-testid="image-cropper"]').exists()).toBe(false)
    expect(URL.createObjectURL).toHaveBeenCalledOnce()
    retried.resolve({ url: '/new.png' })
    await flushPromises()
    expect(wrapper.find('.avatar-retry').exists()).toBe(false)
    expect(authStoreState.user.avatar_url).toBe('/new.png')
    expect(wrapper.get('.avatar-wrapper img').attributes('src')).toMatch(/^\/new\.png\?v=\d+$/)
    expect(refreshAvatarCache).toHaveBeenCalledOnce()
    expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.avatarUpdated')
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it.each([undefined, { url: '' }, { url: '  ' }, { url: '/uploads/avatars/retired.png' }])(
    'keeps the existing avatar and allows retry for an unusable upload response: %j',
    async (response) => {
      const currentAvatar = '/images/current.png'
      const nextAvatar = '/api/v1/media/avatar/new.png'
      authStoreState.user.avatar_url = currentAvatar
      profileMocks.getProfile.mockResolvedValueOnce({ ...baseProfile, avatar_url: currentAvatar })
      profileMocks.uploadAvatar
        .mockResolvedValueOnce(response)
        .mockResolvedValueOnce({ url: nextAvatar })
      const wrapper = createWrapper()
      await flushPromises()
      const avatarSource = () => wrapper.get('.avatar-wrapper img').attributes('src')
      const originalSource = avatarSource()
      const cropper = await selectAvatar(wrapper)
      cropper.vm.$emit('crop', cropped)
      await flushPromises()

      expect(profileMocks.uploadAvatar).toHaveBeenCalledOnce()
      expect(authStoreState.user.avatar_url).toBe(currentAvatar)
      expect(avatarSource()).toBe(originalSource)
      expect(refreshAvatarCache).not.toHaveBeenCalled()
      expect(toastStoreState.success).not.toHaveBeenCalled()
      expect(toastStoreState.error).toHaveBeenCalledOnce()

      await wrapper.get('.avatar-retry button').trigger('click')
      await flushPromises()

      expect(profileMocks.uploadAvatar).toHaveBeenCalledTimes(2)
      expect(profileMocks.uploadAvatar.mock.calls[1]?.[0]).toBe(
        profileMocks.uploadAvatar.mock.calls[0]?.[0]
      )
      expect(wrapper.find('.avatar-retry').exists()).toBe(false)
      expect(authStoreState.user.avatar_url).toBe(nextAvatar)
      expect(avatarSource()).toContain(nextAvatar)
      expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.avatarUpdated')
    }
  )

  it('clears a failed avatar upload when the private session resets', async () => {
    profileMocks.uploadAvatar.mockRejectedValueOnce(new Error('Offline'))
    const wrapper = createWrapper()
    await flushPromises()
    const cropper = await selectAvatar(wrapper)
    cropper.vm.$emit('crop', cropped)
    await flushPromises()
    expect(wrapper.find('.avatar-retry').exists()).toBe(true)

    resetPrivateSessionState()
    await flushPromises()

    expect(wrapper.find('.avatar-retry').exists()).toBe(false)
    expect(profileMocks.uploadAvatar).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('replaces a failed crop only when the user confirms another crop', async () => {
    profileMocks.uploadAvatar
      .mockRejectedValueOnce(new Error('Offline'))
      .mockRejectedValueOnce(new Error('Busy'))
      .mockResolvedValueOnce({ url: '/replacement.png' })
    const wrapper = createWrapper()
    await flushPromises()
    const first = await selectAvatar(wrapper)
    first.vm.$emit('crop', cropped)
    await flushPromises()

    const canceled = await selectAvatar(wrapper)
    canceled.vm.$emit('cancel')
    await flushPromises()
    expect(wrapper.find('.avatar-retry').exists()).toBe(true)
    expect(profileMocks.uploadAvatar).toHaveBeenCalledOnce()

    const replacement = await selectAvatar(wrapper)
    replacement.vm.$emit('crop', new Blob(['replacement'], { type: 'image/png' }))
    await flushPromises()
    await wrapper.get('.avatar-retry button').trigger('click')
    await flushPromises()
    const [original, next, retry] = profileMocks.uploadAvatar.mock.calls
    expect(next?.[0]).not.toBe(original?.[0])
    expect(retry?.[0]).toBe(next?.[0])
    expect(authStoreState.user.avatar_url).toBe('/replacement.png')
    expect(wrapper.find('.avatar-retry').exists()).toBe(false)
  })

  it.each(['', '/uploads/avatars/retired.png'])(
    'keeps the avatar placeholder for an unavailable source: %s',
    async (url) => {
      profileMocks.getProfile.mockResolvedValueOnce({ ...baseProfile, avatar_url: url })
      const wrapper = createWrapper()
      await flushPromises()
      expect(wrapper.find('.avatar-wrapper img').exists()).toBe(false)
      expect(wrapper.find('.avatar-preview [data-stub="animated-icon"]').exists()).toBe(true)
    }
  )

  it('shows the profile icon if the avatar fails and retries on the next upload', async () => {
    const url = '/images/missing.png'
    profileMocks.getProfile.mockResolvedValueOnce({ ...baseProfile, avatar_url: url })
    profileMocks.uploadAvatar.mockResolvedValueOnce({ url })
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('.avatar-wrapper img').trigger('error')
    expect(wrapper.find('.avatar-wrapper img').exists()).toBe(false)
    expect(wrapper.find('.avatar-preview [data-stub="animated-icon"]').exists()).toBe(true)

    const cropper = await selectAvatar(wrapper)
    cropper.vm.$emit('crop', cropped)
    await flushPromises()
    expect(wrapper.get('.avatar-wrapper img').attributes('alt')).toBe(baseProfile.username)
    expect(wrapper.find('.avatar-preview [data-stub="animated-icon"]').exists()).toBe(false)
  })

  it('reloads a replaced avatar at the same URL without another account request', async () => {
    const url = '/images/avatar.svg?size=96#portrait'
    profileMocks.getProfile.mockResolvedValueOnce({ ...baseProfile, avatar_url: url })
    profileMocks.uploadAvatar.mockResolvedValueOnce({ url })
    const wrapper = createWrapper()
    await flushPromises()
    const preview = () => wrapper.get('.avatar-wrapper img').attributes('src')
    const previous = preview()
    const cropper = await selectAvatar(wrapper)
    const now = vi.spyOn(Date, 'now').mockReturnValue(1700000000001)
    try {
      cropper.vm.$emit('crop', cropped)
      await flushPromises()
    } finally {
      now.mockRestore()
    }
    expect(preview()).not.toBe(previous)
    expect(preview()).toBe('/images/avatar.svg?size=96&v=1700000000001#portrait')
    expect(authStoreState.user.avatar_url).toBe(url)
    expect(profileMocks.getProfile).toHaveBeenCalledOnce()
    expect(authStoreState.fetchCurrentUser).not.toHaveBeenCalled()
    expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.avatarUpdated')
    expect(toastStoreState.error).not.toHaveBeenCalled()
  })

  it('saves profile updates without keeping security workflows on the settings page', async () => {
    const wrapper = createWrapper()
    await flushPromises()

    await wrapper.get('#full_name').setValue('Updated Domi')
    await wrapper.find('textarea').setValue('Updated bio')
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()

    expect(profileMocks.updateProfile).toHaveBeenCalledExactlyOnceWith(
      { full_name: 'Updated Domi', bio: 'Updated bio' },
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )
    expect(authStoreState.user).toMatchObject({
      full_name: 'Updated Domi',
      bio: 'Updated bio',
    })
    expect(toastStoreState.success).toHaveBeenCalledWith('profile.updateSuccess')
    expect(wrapper.text()).not.toContain('email.changeEmailTitle')
    expect(wrapper.text()).not.toContain('profile.changePassword')
    expect(profileMocks.ensureVerificationToken).not.toHaveBeenCalled()
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it('submits only changed fields and skips validation of the read-only username', async () => {
    const account = { ...baseProfile, username: 'new-reader' }
    profileMocks.getProfile.mockResolvedValueOnce(account)
    profileMocks.validateUsername.mockReturnValue({
      valid: false,
      error: 'user.username.invalidFormat',
    })
    profileMocks.updateProfile.mockResolvedValueOnce({ ...account, bio: 'New bio' })
    const wrapper = createWrapper()
    await flushPromises()
    const form = wrapper.get('form.settings-form')
    expect(wrapper.get('#username').attributes('disabled')).toBeDefined()
    expect(form.get('[type="submit"]').attributes('disabled')).toBeDefined()
    await form.trigger('submit')
    expect(profileMocks.updateProfile).not.toHaveBeenCalled()

    await wrapper.get('#bio').setValue('New bio')
    expect(form.get('[type="submit"]').attributes('disabled')).toBeUndefined()
    await form.trigger('submit')
    await flushPromises()
    expect(profileMocks.validateUsername).not.toHaveBeenCalled()
    expect(profileMocks.updateProfile).toHaveBeenCalledExactlyOnceWith(
      { bio: 'New bio' },
      expect.anything()
    )
    expect(form.get('[type="submit"]').attributes('disabled')).toBeDefined()
    expect(toastStoreState.error).not.toHaveBeenCalled()
  })

  it('guards the crop, failed upload and retry until the same avatar is saved', async () => {
    const retried = Promise.withResolvers<{ url: string }>()
    profileMocks.uploadAvatar
      .mockRejectedValueOnce(new Error('Offline'))
      .mockReturnValueOnce(retried.promise)
    const { wrapper, router } = await mountSettingsRoute()
    const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    const cancelLeave = async () => {
      const pending = router.push('/profile')
      await flushPromises()
      await wrapper.get('[role="alertdialog"] button:first-child').trigger('click')
      await pending
      expect(router.currentRoute.value.path).toBe('/profile/settings')
    }

    const cropper = await selectAvatar(wrapper)
    expect(canUnload()).toBe(false)
    await cancelLeave()
    expect(wrapper.getComponent({ name: 'ImageCropper' }).vm).toBe(cropper.vm)
    cropper.vm.$emit('crop', cropped)
    await flushPromises()
    expect(canUnload()).toBe(false)
    await cancelLeave()
    expect(profileMocks.uploadAvatar).toHaveBeenCalledOnce()
    await wrapper.get('.avatar-retry button').trigger('click')
    expect(profileMocks.uploadAvatar.mock.calls[1]?.[0]).toBe(
      profileMocks.uploadAvatar.mock.calls[0]?.[0]
    )
    expect(canUnload()).toBe(false)
    await cancelLeave()

    retried.resolve({ url: '/new.png' })
    await flushPromises()
    expect(canUnload()).toBe(true)
    expect(getActiveUpdateBlockerIds()).toEqual([])
    await router.push('/profile')
    expect(router.currentRoute.value.path).toBe('/profile')
  })

  it('can discard just a failed avatar without losing profile edits or re-uploading', async () => {
    profileMocks.uploadAvatar.mockRejectedValueOnce(new Error('Offline'))
    const { wrapper } = await mountSettingsRoute()
    await wrapper.get('#bio').setValue('Keep this draft')
    const cropper = await selectAvatar(wrapper)
    cropper.vm.$emit('crop', cropped)
    await flushPromises()

    const discard = wrapper.get<HTMLButtonElement>('.avatar-retry button:last-child')
    expect(discard.text()).toBe('profile.discardAvatarChange')
    discard.element.focus()
    await discard.trigger('click')

    expect(document.activeElement).toBe(wrapper.get('.sketch-uploader__dropzone').element)
    expect(wrapper.find('.avatar-retry').exists()).toBe(false)
    expect(profileMocks.uploadAvatar).toHaveBeenCalledOnce()
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('Keep this draft')
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
    await wrapper.get('#bio').setValue(baseProfile.bio)
    expect(getActiveUpdateBlockerIds()).toEqual([])
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
  })

  it('preserves edits on cancel and only discards them when navigation succeeds', async () => {
    const { wrapper, router } = await mountSettingsRoute()
    await wrapper.get('#bio').setValue('Unsaved bio')
    const firstLeave = router.push('/profile')
    await flushPromises()
    const dialog = wrapper.get('[role="alertdialog"]')
    expect(dialog.text()).toContain('spatial.draftFailed')
    await dialog.get('button:first-child').trigger('click')
    await firstLeave
    expect(router.currentRoute.value.path).toBe('/profile/settings')
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('Unsaved bio')

    const stop = router.beforeResolve(() => false)
    const rejected = router.push('/profile')
    await flushPromises()
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    await rejected
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('Unsaved bio')
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
    stop()

    const confirmed = router.push('/profile')
    await flushPromises()
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    await confirmed
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/profile')
    expect(profileMocks.updateProfile).not.toHaveBeenCalled()
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it('only warns on a tab close while there are unsaved edits', async () => {
    const { wrapper, router } = await mountSettingsRoute()
    const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    expect(canUnload()).toBe(true)
    await wrapper.get('#bio').setValue('Updated bio')
    expect(canUnload()).toBe(false)
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()
    expect(canUnload()).toBe(true)
    await router.push('/profile')
    expect(router.currentRoute.value.path).toBe('/profile')
  })

  it('resolves repeated navigation attempts and only confirms the last destination', async () => {
    const { wrapper, router } = await mountSettingsRoute()
    await wrapper.get('#bio').setValue('Draft')
    const first = router.push('/profile')
    await flushPromises()
    const second = router.push('/')
    await flushPromises()
    expect(wrapper.findAll('[role="alertdialog"]')).toHaveLength(1)
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    await Promise.all([first, second])
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('restores the settings history entry when repeated back navigation is canceled', async () => {
    const { wrapper, router, history } = await mountSettingsRoute()
    await wrapper.get('#bio').setValue('Draft')
    router.back()
    await flushPromises()
    router.back()
    await flushPromises()
    expect(history.location).toBe('/')
    await wrapper.get('[role="alertdialog"] button:first-child').trigger('click')
    await flushPromises()
    expect(history.location).toBe('/profile/settings')
    expect(router.currentRoute.value.fullPath).toBe('/profile/settings')
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('Draft')
  })

  it.each(['', 'Draft'])(
    'includes edits made while checking access with initial changes %j',
    async (initial) => {
      const { wrapper, router } = await mountSettingsRoute()
      const access = Promise.withResolvers<boolean>()
      router.beforeEach(() => access.promise)
      if (initial) await wrapper.get('#bio').setValue(initial)
      const pending = router.push('/profile')
      await flushPromises()
      expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
      await wrapper.get('#bio').setValue('Last edit')
      access.resolve(true)
      await flushPromises()
      await wrapper.get('[role="alertdialog"] button:first-child').trigger('click')
      await pending
      expect(router.currentRoute.value.path).toBe('/profile/settings')
      expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('Last edit')
    }
  )

  it.each(['/login?reauth=sensitive', '/session-unavailable'])(
    'does not obstruct a session redirect to %s',
    async (destination) => {
      const { wrapper, router } = await mountSettingsRoute()
      await wrapper.get('#bio').setValue('Draft')
      const pending = router.push('/profile')
      await flushPromises()
      expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true)
      await Promise.all([pending, router.replace(destination)])
      expect(router.currentRoute.value.fullPath).toBe(destination)
      expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
    }
  )

  it('ends the prompt and allows further navigation after session reset', async () => {
    const { wrapper, router } = await mountSettingsRoute()
    await wrapper.get('#bio').setValue('Draft')
    const pending = router.push('/profile')
    await flushPromises()
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true)
    resetPrivateSessionState()
    await pending
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
    await router.replace('/')
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('settles the pending navigation and releases the tab guard on unmount', async () => {
    const { wrapper, router } = await mountSettingsRoute()
    await wrapper.get('#full_name').setValue('Draft name')
    const pending = router.push('/profile')
    await flushPromises()
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true)
    wrapper.unmount()
    await pending
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
  })

  it('guards an edit reverted during save until the user can resubmit it', async () => {
    const save = Promise.withResolvers<typeof baseProfile>()
    profileMocks.updateProfile.mockReturnValueOnce(save.promise).mockResolvedValueOnce(baseProfile)
    const { wrapper, router } = await mountSettingsRoute()
    const bio = wrapper.get<HTMLTextAreaElement>('#bio')
    const form = wrapper.get('form.settings-form')
    await bio.setValue('Sent bio')
    await form.trigger('submit')
    await bio.setValue(baseProfile.bio)
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false)
    const pending = router.push('/profile')
    await flushPromises()
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true)
    save.resolve({ ...baseProfile, bio: 'Sent bio' })
    await flushPromises()
    await wrapper.get('[role="alertdialog"] button:first-child').trigger('click')
    await pending
    expect(router.currentRoute.value.path).toBe('/profile/settings')
    expect(bio.element.value).toBe(baseProfile.bio)
    await form.trigger('submit')
    await flushPromises()
    expect(profileMocks.updateProfile).toHaveBeenLastCalledWith(
      { bio: baseProfile.bio },
      expect.anything()
    )
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
    await router.push('/profile')
    expect(router.currentRoute.value.path).toBe('/profile')
  })

  it('releases a pending navigation if the reverted save fails', async () => {
    const save = Promise.withResolvers<typeof baseProfile>()
    profileMocks.updateProfile.mockReturnValueOnce(save.promise)
    const { wrapper, router } = await mountSettingsRoute()
    await wrapper.get('#full_name').setValue('Sent name')
    await wrapper.get('form.settings-form').trigger('submit')
    await wrapper.get('#full_name').setValue(baseProfile.full_name)
    const pending = router.push('/profile')
    await flushPromises()
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true)
    save.reject(new Error('Offline'))
    await pending
    expect(router.currentRoute.value.path).toBe('/profile')
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
  })

  it('continues leaving when the pending save confirms the last edits', async () => {
    const save = Promise.withResolvers<typeof baseProfile>()
    profileMocks.updateProfile.mockReturnValueOnce(save.promise)
    const { wrapper, router } = await mountSettingsRoute()
    await wrapper.get('#bio').setValue('Updated bio')
    await wrapper.get('form.settings-form').trigger('submit')
    const pending = router.push('/profile')
    await flushPromises()
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true)
    save.resolve({ ...baseProfile, bio: 'Updated bio' })
    await pending
    expect(router.currentRoute.value.path).toBe('/profile')
  })

  it.each([{ full_name: '' }, { bio: '' }, { full_name: '', bio: '' }])(
    'sends explicit clears for %o and updates the account display',
    async (changes) => {
      profileMocks.updateProfile.mockResolvedValueOnce({
        ...baseProfile,
        ...('full_name' in changes ? { full_name: null } : {}),
        ...('bio' in changes ? { bio: null } : {}),
      })
      const wrapper = createWrapper()
      await flushPromises()
      for (const field of Object.keys(changes)) await wrapper.get(`#${field}`).setValue('')
      expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
      await wrapper.get('form.settings-form').trigger('submit')
      await flushPromises()
      expect(profileMocks.updateProfile).toHaveBeenCalledExactlyOnceWith(changes, expect.anything())
      expect(authStoreState.user).toMatchObject(changes)
      expect(wrapper.get('.settings-overview__title').text()).toBe(
        'full_name' in changes ? baseProfile.username : baseProfile.full_name
      )
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
      expect(getActiveUpdateBlockerIds()).toEqual([])
    }
  )

  it.each(['unmount', 'session change', 'late failure'])(
    'cancels profile saves and ignores stale results on %s',
    async (change) => {
      const pending = Promise.withResolvers<typeof baseProfile>()
      profileMocks.updateProfile.mockReturnValueOnce(pending.promise)
      const wrapper = createWrapper()
      await flushPromises()
      await wrapper.get('#full_name').setValue('Old account')
      await wrapper.get('form.settings-form').trigger('submit')
      const signal = profileMocks.updateProfile.mock.lastCall?.[1]?.signal
      if (change === 'unmount') wrapper.unmount()
      else resetPrivateSessionState()
      authStoreState.user.full_name = 'Current account'
      if (change === 'late failure') pending.reject(new Error('Offline'))
      else pending.resolve({ ...baseProfile, full_name: 'Old account' })
      await flushPromises()
      expect(signal?.aborted).toBe(true)
      expect(authStoreState.user.full_name).toBe('Current account')
      expect(toastStoreState.success).not.toHaveBeenCalled()
      expect(toastStoreState.error).not.toHaveBeenCalled()
    }
  )

  it('keeps edits after a failed save and uses the confirmed name after retry', async () => {
    const pending = Promise.withResolvers<typeof baseProfile>()
    profileMocks.updateProfile.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({
      ...baseProfile,
      full_name: 'New name',
    })
    const wrapper = createWrapper()
    await flushPromises()
    const name = wrapper.get<HTMLInputElement>('#full_name')
    const form = wrapper.get('form.settings-form')
    await name.setValue('  New name  ')
    await form.trigger('submit')
    await form.trigger('submit')
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
    expect(profileMocks.updateProfile).toHaveBeenCalledTimes(1)
    expect(wrapper.get('header button').attributes('disabled')).toBeDefined()
    expect(wrapper.get('input[type="file"]').attributes('disabled')).toBeDefined()
    pending.reject(new Error('Offline'))
    await flushPromises()
    expect(name.element.value).toBe('  New name  ')
    expect(authStoreState.user.full_name).toBe(baseProfile.full_name)
    expect(toastStoreState.error).toHaveBeenCalledExactlyOnceWith('common.error')
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
    await form.trigger('submit')
    await flushPromises()
    expect(name.element.value).toBe('New name')
    expect(authStoreState.user.full_name).toBe('New name')
    expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.updateSuccess')
    expect(form.get('button[type="submit"]').attributes('disabled')).toBeDefined()
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it.each([
    null,
    undefined,
    {},
    { ...baseProfile, bio: 42 },
    ...[undefined, null, '', '  '].map((bio) => ({ ...baseProfile, bio })),
  ])('keeps the form and allows retry when save returns %o', async (invalidResponse) => {
    profileMocks.updateProfile
      .mockResolvedValueOnce(invalidResponse)
      .mockResolvedValueOnce({ ...baseProfile, bio: 'Saved bio' })
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#bio').setValue('Draft bio')
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()

    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('Draft bio')
    expect(authStoreState.user.bio).toBe(baseProfile.bio)
    expect(toastStoreState.error).toHaveBeenCalledExactlyOnceWith('common.error')
    expect(toastStoreState.success).not.toHaveBeenCalled()
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])

    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()
    expect(profileMocks.updateProfile).toHaveBeenCalledTimes(2)
    expect(profileMocks.updateProfile).toHaveBeenLastCalledWith(
      { bio: 'Draft bio' },
      expect.anything()
    )
    expect(wrapper.get<HTMLTextAreaElement>('#bio').element.value).toBe('Saved bio')
    expect(authStoreState.user.bio).toBe('Saved bio')
    expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.updateSuccess')
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it('blocks updates while saving even after the submitted edit is reverted', async () => {
    const pending = Promise.withResolvers<typeof baseProfile>()
    profileMocks.updateProfile.mockReturnValueOnce(pending.promise)
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#full_name').setValue('Pending name')
    await wrapper.get('form.settings-form').trigger('submit')
    await wrapper.get('#full_name').setValue(baseProfile.full_name)

    expect(profileMocks.updateProfile).toHaveBeenCalledOnce()
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])

    pending.reject(new Error('Offline'))
    await flushPromises()
    expect(getActiveUpdateBlockerIds()).toEqual([])
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
  })

  it.each(['full_name', 'bio'] as const)(
    'keeps %s retyped during save when the server normalizes both fields',
    async (field) => {
      const pending = Promise.withResolvers<typeof baseProfile>()
      profileMocks.updateProfile.mockReturnValueOnce(pending.promise)
      const wrapper = createWrapper()
      await flushPromises()
      const form = wrapper.get('form.settings-form')
      const fields = {
        full_name: wrapper.get<HTMLInputElement>('#full_name'),
        bio: wrapper.get<HTMLTextAreaElement>('#bio'),
      }
      const submitted = { full_name: ' New name ', bio: ' New bio ' }
      await fields.full_name.setValue(submitted.full_name)
      await fields.bio.setValue(submitted.bio)
      await form.trigger('submit')
      await fields[field].setValue('')
      await fields[field].setValue(submitted[field])

      const confirmed = { ...baseProfile, full_name: 'New name', bio: 'New bio' }
      pending.resolve(confirmed)
      await flushPromises()

      const other = field === 'full_name' ? 'bio' : 'full_name'
      expect(fields[field].element.value).toBe(submitted[field])
      expect(fields[other].element.value).toBe(confirmed[other])
      expect(authStoreState.user[field]).toBe(confirmed[field])
      expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
      expect(form.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
      profileMocks.updateProfile.mockResolvedValueOnce(confirmed)
      await form.trigger('submit')
      await flushPromises()
      expect(profileMocks.updateProfile).toHaveBeenLastCalledWith(
        { [field]: submitted[field] },
        expect.anything()
      )
      expect(fields[field].element.value).toBe(confirmed[field])
      expect(getActiveUpdateBlockerIds()).toEqual([])
    }
  )

  it('keeps newer edits in the form while the account reflects the confirmed save', async () => {
    const pending = Promise.withResolvers<typeof baseProfile>()
    profileMocks.updateProfile.mockReturnValueOnce(pending.promise)
    const wrapper = createWrapper()
    await flushPromises()
    const name = wrapper.get<HTMLInputElement>('#full_name')
    const form = wrapper.get('form.settings-form')
    await name.setValue('Sent')
    await form.trigger('submit')
    await name.setValue('Still editing')
    await wrapper.get('#bio').setValue('Draft')
    pending.resolve({ ...baseProfile, full_name: 'Sent' })
    await flushPromises()
    expect(name.element.value).toBe('Still editing')
    expect(authStoreState.user.full_name).toBe('Sent')
    expect(getActiveUpdateBlockerIds()).toEqual(['profile-settings'])
    expect(form.get('[type="submit"]').attributes('disabled')).toBeUndefined()
    await form.trigger('submit')
    expect(profileMocks.updateProfile).toHaveBeenLastCalledWith(
      { full_name: 'Still editing', bio: 'Draft' },
      expect.anything()
    )
  })

  it.each(['unmount', 'session change', 'late failure'])(
    'stops the account export and ignores stale feedback on %s',
    async (change) => {
      const pending = Promise.withResolvers<void>()
      profileMocks.exportData.mockReturnValueOnce(pending.promise)
      const wrapper = createWrapper()
      await flushPromises()
      await wrapper.get('#settings-tab-privacy').trigger('click')
      const exportButton = wrapper.get('.account-actions button:first-child')
      await exportButton.trigger('click')
      await exportButton.trigger('click')
      const signal = profileMocks.exportData.mock.lastCall?.[0]?.signal
      if (change === 'unmount') wrapper.unmount()
      else resetPrivateSessionState()
      if (change === 'late failure') pending.reject(new Error('Offline'))
      else pending.resolve()
      await flushPromises()

      expect(toastStoreState.success).not.toHaveBeenCalled()
      expect(toastStoreState.error).not.toHaveBeenCalled()
      expect(signal?.aborted).toBe(true)
      if (change !== 'unmount') await exportButton.trigger('click')
      expect(profileMocks.exportData).toHaveBeenCalledExactlyOnceWith({
        signal,
        skipErrorToast: true,
      })
    }
  )

  it('allows another export after verification is dismissed or a request fails', async () => {
    profileMocks.isVerificationCancelledError.mockReturnValueOnce(true)
    profileMocks.exportData
      .mockRejectedValueOnce(new Error('Dismissed'))
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(undefined)
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#settings-tab-privacy').trigger('click')
    const exportButton = wrapper.get('.account-actions button:first-child')
    await exportButton.trigger('click')
    await flushPromises()
    expect(toastStoreState.error).not.toHaveBeenCalled()
    await exportButton.trigger('click')
    await flushPromises()
    expect(toastStoreState.error).toHaveBeenCalledExactlyOnceWith('common.error')
    await exportButton.trigger('click')
    await flushPromises()
    expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.exportDataSuccess')
  })

  it.each(['unmount', 'session change', 'late failure'])(
    'ignores an old deletion result without refreshing account data on %s',
    async (change) => {
      const pending = Promise.withResolvers<void>()
      profileMocks.deleteAccount.mockReturnValueOnce(pending.promise)
      const wrapper = createWrapper()
      await flushPromises()
      await wrapper.get('#settings-tab-privacy').trigger('click')
      await wrapper.get('.account-actions button:last-child').trigger('click')
      const dialog = wrapper.get('[data-testid="dialog"]')
      expect(dialog.attributes('data-open')).toBe('true')
      const confirm = dialog.get('button:last-child')
      await confirm.trigger('click')
      await confirm.trigger('click')
      const signal = profileMocks.deleteAccount.mock.lastCall?.[1]?.signal
      if (change === 'unmount') wrapper.unmount()
      else resetPrivateSessionState()
      if (change === 'late failure') pending.reject(new Error('Offline'))
      else pending.resolve()
      await flushPromises()

      expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(1)
      expect(profileMocks.getDataSummary).toHaveBeenCalledTimes(1)
      expect(toastStoreState.success).not.toHaveBeenCalled()
      expect(toastStoreState.error).not.toHaveBeenCalled()
      expect(signal?.aborted).toBe(true)
      if (change !== 'unmount') await confirm.trigger('click')
      expect(profileMocks.deleteAccount).toHaveBeenCalledExactlyOnceWith(undefined, {
        signal,
        skipErrorToast: true,
      })
    }
  )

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

    expect(profileMocks.deleteAccount).toHaveBeenCalledExactlyOnceWith('cleanup', {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(toastStoreState.success).toHaveBeenCalledWith('profile.deleteAccountSuccess')
    expect(authStoreState.logout).not.toHaveBeenCalled()
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(2)
    expect(profileMocks.getDataSummary).toHaveBeenCalledTimes(2)
    expect(profileMocks.replace).not.toHaveBeenCalled()
  })
})
