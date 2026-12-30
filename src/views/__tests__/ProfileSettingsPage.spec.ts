import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive, ref, type ComponentPublicInstance } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { ApiError } from '@/api'
import type { RequestConfig } from '@/api/client'
import { handleErrorResponse } from '@/api/client/error-mapping'
import { userService as realUserService } from '@/api/userService'
import * as authSessionScope from '@/services/authSessionScope'
import type { UploadQueueItem } from '@/types'
import { getUserAvatarPreviewUrl } from '@/composables/useUserAvatar'

const transport = vi.hoisted(() => ({
  patch: vi.fn<(endpoint: string, data?: unknown, config?: RequestConfig) => Promise<unknown>>(),
  post: vi.fn<(endpoint: string, data?: unknown, config?: RequestConfig) => Promise<unknown>>(),
}))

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
  clearAvatarUploader: vi.fn(),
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

const settingsRoute = reactive({
  hash: '',
  query: { returnTo: '/profile?from=edit' },
  meta: { onAnchorMounted: vi.fn() },
})

vi.mock('vue-router', () => ({
  useRoute: () => settingsRoute,
  useRouter: () => ({
    push: profileMocks.push,
    replace: profileMocks.replace,
    beforeResolve: vi.fn(() => vi.fn()),
  }),
}))

const locale = ref('en')

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({
    t: (key: string) => key,
    locale,
  }),
}))

vi.mock('@/api/client', () => ({ apiClient: transport }))

vi.mock('@/i18n', () => ({ default: { global: { t: (key: string) => key } } }))

vi.mock('@/stores/toast', () => ({ useToastStore: () => toastStoreState }))

vi.mock('@/api', async () => {
  return {
    ApiError: (await import('@/api/client/error-mapping')).ApiError,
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

vi.mock('@/composables/useUserAvatar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/composables/useUserAvatar')>()),
  refreshAvatarCache: profileMocks.refreshAvatarCache,
}))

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
      props: ['modelValue', 'disabled', 'selectLabel'],
      emits: ['update:modelValue', 'selected', 'error'],
      setup(_, { expose }) {
        expose({ clear: profileMocks.clearAvatarUploader })
      },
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

type AvatarReadEvents = {
  load: (result: FileReader['result']) => void
  error: () => void
  abort: () => void
}

function createReaderEvent(type: string, reader: ControlledFileReader): ProgressEvent<FileReader> {
  return Object.defineProperty(new ProgressEvent(type), 'target', {
    value: reader,
  }) as ProgressEvent<FileReader>
}

class ControlledFileReader {
  static readonly EMPTY = 0
  static readonly LOADING = 1
  static readonly DONE = 2
  static instances: ControlledFileReader[] = []

  readonly EMPTY = ControlledFileReader.EMPTY
  readonly LOADING = ControlledFileReader.LOADING
  readonly DONE = ControlledFileReader.DONE
  readyState: FileReader['readyState'] = ControlledFileReader.EMPTY
  result: FileReader['result'] = null
  error: DOMException | null = null
  onload: FileReader['onload'] = null
  onerror: FileReader['onerror'] = null
  onabort: FileReader['onabort'] = null

  constructor() {
    ControlledFileReader.instances.push(this)
  }

  readAsDataURL = vi.fn<(file: Blob) => void>(() => {
    this.readyState = ControlledFileReader.LOADING
    this.result = null
    this.error = null
  })

  abort = vi.fn(() => {
    const wasLoading = this.readyState === ControlledFileReader.LOADING
    this.readyState = ControlledFileReader.DONE
    this.result = null
    if (wasLoading) {
      this.onabort?.call(this as unknown as FileReader, createReaderEvent('abort', this))
    }
  })

  captureEvents(): AvatarReadEvents {
    const target = this as unknown as FileReader
    const onload = this.onload
    const onerror = this.onerror
    const onabort = this.onabort
    return {
      load: (result) => {
        this.readyState = ControlledFileReader.DONE
        this.result = result
        onload?.call(target, createReaderEvent('load', this))
      },
      error: () => {
        this.readyState = ControlledFileReader.DONE
        this.result = null
        this.error = new DOMException('Avatar read failed', 'NotReadableError')
        onerror?.call(target, createReaderEvent('error', this))
      },
      abort: () => {
        onabort?.call(target, createReaderEvent('abort', this))
      },
    }
  }
}

const cropperSelector = '[data-testid="image-cropper"], [data-testid="async-component-wrapper"]'

function createWrapper() {
  return mount(ProfileSettingsPage, {
    global: {
      stubs: {
        Avatar: {
          props: ['src', 'alt'],
          template: '<img :src="src" :alt="alt" />',
        },
        JournalDisplaySettings: {
          template: '<div class="journal-display-settings" />',
        },
        teleport: true,
        transition: false,
        AsyncComponentWrapper: {
          props: ['isOpen', 'action', 'targetEmail', 'verificationToken', 'imageSrc'],
          emits: ['crop', 'cancel'],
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

function emitAvatarSelection(
  wrapper: ReturnType<typeof createWrapper>,
  name: string,
  previewUrl: string | null = null
) {
  const file = new File([name], name, { type: 'image/png' })
  const item: UploadQueueItem = {
    id: `avatar-${ControlledFileReader.instances.length}`,
    file,
    name: file.name,
    size: file.size,
    mimeType: file.type,
    status: 'ready',
    progress: 0,
    previewUrl,
    remoteId: null,
    remoteUrl: null,
    thumbnailUrl: null,
    error: null,
  }
  wrapper.getComponent({ name: 'SketchDropUploader' }).vm.$emit('selected', [item])
  return file
}

async function selectAvatar(wrapper: ReturnType<typeof createWrapper>, name: string) {
  const readerIndex = ControlledFileReader.instances.length
  const file = emitAvatarSelection(wrapper, name)
  await flushPromises()
  const reader = ControlledFileReader.instances[readerIndex]
  if (!reader) throw new Error('Avatar selection did not start a file read')
  expect(reader.readAsDataURL).toHaveBeenCalledExactlyOnceWith(file)
  return { file, reader, events: reader.captureEvents() }
}

async function readAvatarForCrop(wrapper: ReturnType<typeof createWrapper>, name: string) {
  const selected = await selectAvatar(wrapper, name)
  selected.events.load(`data:image/png;base64,${name}`)
  await flushPromises()
  return wrapper.getComponent<ComponentPublicInstance>(cropperSelector)
}

function expectAvatarUploaderBusy(wrapper: ReturnType<typeof createWrapper>, busy: boolean) {
  expect(wrapper.getComponent({ name: 'SketchDropUploader' }).props()).toMatchObject({
    disabled: busy,
    selectLabel: busy ? 'common.loading' : 'uploader.select',
  })
}

async function submitCroppedAvatar(wrapper: ReturnType<typeof createWrapper>) {
  await flushPromises()
  const cropper = await readAvatarForCrop(wrapper, 'avatar.png')
  cropper.vm.$emit('crop', new File(['avatar'], 'avatar.png', { type: 'image/png' }))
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
    authStoreState.user = { id: 'user-a', identity_provider: 'local', avatar_url: '' }
    transitionAuthSessionScope(authStoreState.user.id)
    locale.value = 'en'
    settingsRoute.hash = ''
    settingsRoute.meta.onAnchorMounted.mockReset()
    ControlledFileReader.instances = []
    vi.stubGlobal('FileReader', ControlledFileReader)
    profileMocks.push.mockReset()
    profileMocks.replace.mockReset()
    profileMocks.getProfile.mockReset()
    profileMocks.getDeletionStatus.mockReset()
    profileMocks.getDataSummary.mockReset()
    profileMocks.updateProfile.mockReset()
    profileMocks.exportData.mockReset()
    profileMocks.deleteAccount.mockReset()
    profileMocks.uploadAvatar.mockReset()
    profileMocks.clearAvatarUploader.mockReset()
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

    profileMocks.updateProfile.mockResolvedValue({
      ...baseProfile,
      full_name: 'Updated Domi',
      bio: 'Updated bio',
    })
    profileMocks.ensureVerificationToken.mockResolvedValue('verify-token')
  })

  afterEach(() => {
    transitionAuthSessionScope(null)
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('offers the basic info anchor to the current navigation after the profile loads', async () => {
    const pending = Promise.withResolvers<typeof baseProfile>()
    profileMocks.getProfile.mockReturnValueOnce(pending.promise)
    settingsRoute.hash = '#basic-info'
    const wrapper = createWrapper()
    await flushPromises()
    expect(settingsRoute.meta.onAnchorMounted).not.toHaveBeenCalled()

    pending.resolve(baseProfile)
    await flushPromises()
    expect(settingsRoute.meta.onAnchorMounted).toHaveBeenCalledExactlyOnceWith(
      wrapper.get('#basic-info').element
    )
    wrapper.unmount()
  })

  it('clears only the hidden edit anchor without adding history and reopens it on navigation', async () => {
    settingsRoute.hash = '#basic-info'
    const wrapper = createWrapper()
    await flushPromises()
    await wrapper.get('#settings-tab-account').trigger('click')
    expect(profileMocks.replace).not.toHaveBeenCalled()

    await wrapper.get('#settings-tab-account').trigger('keydown', { key: 'End' })
    expect(wrapper.get('#settings-panel-privacy').isVisible()).toBe(true)
    expect(profileMocks.replace).toHaveBeenCalledExactlyOnceWith({
      hash: '',
      query: settingsRoute.query,
    })
    expect(profileMocks.push).not.toHaveBeenCalled()

    settingsRoute.hash = ''
    await flushPromises()
    expect(wrapper.get('#settings-panel-privacy').isVisible()).toBe(true)
    settingsRoute.hash = '#basic-info'
    await flushPromises()
    expect(wrapper.get('#basic-info').isVisible()).toBe(true)
    wrapper.unmount()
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
    expect(profileMocks.replace).not.toHaveBeenCalled()

    await wrapper.find('header button').trigger('click')
    await flushPromises()

    expect(profileMocks.getProfile).toHaveBeenCalledTimes(2)
    expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(2)
    expect(profileMocks.getDataSummary).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it.each([
    {
      source: 'summary',
      summaryCreatedAt: '2026-04-10T13:05:00.000Z',
      expectedCreatedAt: '2026-04-10T13:05:00.000Z',
    },
    {
      source: 'profile',
      summaryCreatedAt: null,
      expectedCreatedAt: baseProfile.created_at,
    },
  ])(
    'reformats $source account creation time when the application locale changes',
    async ({ summaryCreatedAt, expectedCreatedAt }) => {
      const { formatOptionalDateTime } = await vi.importActual<
        typeof import('@/views/profile-settings/profileSettingsModel')
      >('@/views/profile-settings/profileSettingsModel')
      profileMocks.formatOptionalDateTime.mockImplementation(formatOptionalDateTime)
      profileMocks.getDataSummary.mockResolvedValue({
        ...baseDataSummary,
        created_at: summaryCreatedAt,
      })
      const wrapper = createWrapper()
      await flushPromises()

      for (const language of ['en', 'zh-CN', 'zh-TW', 'ja', 'en']) {
        locale.value = language
        await flushPromises()

        expect(wrapper.get('.account-meta-item:first-child .account-meta-value').text()).toBe(
          new Date(expectedCreatedAt).toLocaleString(language)
        )
      }
      expect(profileMocks.getProfile).toHaveBeenCalledTimes(1)
      expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(1)
      expect(profileMocks.getDataSummary).toHaveBeenCalledTimes(1)
      wrapper.unmount()
    }
  )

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
    transitionAuthSessionScope('user-b')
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

  describe('auth session scope lifecycle', () => {
    beforeEach(() => {
      authSessionScope.transitionAuthSessionScope('user-a')
    })

    afterEach(() => {
      authSessionScope.transitionAuthSessionScope(null)
      vi.restoreAllMocks()
    })

    it('synchronously cancels and reloads all reads for a new epoch and ignores old results', async () => {
      const staleProfile = Promise.withResolvers<typeof baseProfile>()
      const currentProfile = Promise.withResolvers<typeof baseProfile>()
      const staleDeletion = Promise.withResolvers<typeof baseDeletionStatus>()
      const currentDeletion = Promise.withResolvers<typeof baseDeletionStatus>()
      const staleSummary = Promise.withResolvers<typeof baseDataSummary>()
      const currentSummary = Promise.withResolvers<typeof baseDataSummary>()
      profileMocks.getProfile
        .mockReturnValueOnce(staleProfile.promise)
        .mockReturnValueOnce(currentProfile.promise)
      profileMocks.getDeletionStatus
        .mockReturnValueOnce(staleDeletion.promise)
        .mockReturnValueOnce(currentDeletion.promise)
      profileMocks.getDataSummary
        .mockReturnValueOnce(staleSummary.promise)
        .mockReturnValueOnce(currentSummary.promise)

      const wrapper = createWrapper()
      try {
        await flushPromises()
        const staleSignals = [
          profileMocks.getProfile.mock.calls[0]?.[0]?.signal,
          profileMocks.getDeletionStatus.mock.calls[0]?.[0]?.signal,
          profileMocks.getDataSummary.mock.calls[0]?.[0]?.signal,
        ]

        authSessionScope.transitionAuthSessionScope('user-a')
        await flushPromises()

        for (const signal of staleSignals) expect.soft(signal?.aborted).toBe(true)
        for (const read of [
          profileMocks.getProfile,
          profileMocks.getDeletionStatus,
          profileMocks.getDataSummary,
        ]) {
          expect.soft(read).toHaveBeenCalledTimes(2)
          expect.soft(read.mock.calls[1]?.[0]?.signal?.aborted).toBe(false)
        }

        currentProfile.resolve({
          ...baseProfile,
          full_name: 'Current User A',
          avatar_url: '/avatars/current-user-a.png',
        })
        currentDeletion.resolve({ ...baseDeletionStatus, is_deleted: true, can_restore: true })
        currentSummary.resolve({
          ...baseDataSummary,
          username: 'current-user-a',
          data_counts: { favorites: 8, comments: 13 },
        })
        await flushPromises()

        staleProfile.resolve({
          ...baseProfile,
          full_name: 'Stale User A',
          avatar_url: '/avatars/stale-user-a.png',
        })
        staleDeletion.resolve({ ...baseDeletionStatus })
        staleSummary.resolve({ ...baseDataSummary, username: 'stale-user-a' })
        await flushPromises()

        expect.soft(wrapper.text()).toContain('Current User A')
        expect.soft(wrapper.text()).not.toContain('Stale User A')
        expect
          .soft(wrapper.get('.settings-overview__meta').text())
          .toContain('profile.accountDeletionPending')
        expect.soft(wrapper.get('.account-summary-card').text()).toContain('@current-user-a')
        expect.soft(wrapper.get('.account-summary-card').text()).not.toContain('@stale-user-a')
        expect
          .soft(wrapper.findAll('.account-count-value').map((item) => item.text()))
          .toEqual(['8', '13'])
        expect(wrapper.get('.avatar-preview').attributes('src')).toBe(
          getUserAvatarPreviewUrl('/avatars/current-user-a.png')
        )
      } finally {
        wrapper.unmount()
      }
    })

    it.each([
      { name: 'another principal', principalId: 'user-b' },
      { name: 'no principal', principalId: null },
    ])('waits for the store after the scope changes to $name', async ({ principalId }) => {
      const staleProfile = Promise.withResolvers<typeof baseProfile>()
      const staleDeletion = Promise.withResolvers<typeof baseDeletionStatus>()
      const staleSummary = Promise.withResolvers<typeof baseDataSummary>()
      profileMocks.getProfile.mockReturnValueOnce(staleProfile.promise).mockResolvedValue({
        ...baseProfile,
        username: 'user-b',
        full_name: 'User B',
        email: 'user-b@example.com',
      })
      profileMocks.getDeletionStatus.mockReturnValueOnce(staleDeletion.promise)
      profileMocks.getDataSummary.mockReturnValueOnce(staleSummary.promise).mockResolvedValue({
        ...baseDataSummary,
        username: 'user-b',
        email: 'user-b@example.com',
      })

      const wrapper = createWrapper()
      try {
        await flushPromises()
        const reads = [
          profileMocks.getProfile,
          profileMocks.getDeletionStatus,
          profileMocks.getDataSummary,
        ]
        const staleSignals = reads.map((read) => read.mock.calls[0]?.[0]?.signal)

        authSessionScope.transitionAuthSessionScope(principalId)

        for (const signal of staleSignals) expect.soft(signal?.aborted).toBe(true)
        for (const read of reads) expect(read).toHaveBeenCalledTimes(1)

        staleProfile.resolve({ ...baseProfile, full_name: 'Stale User A' })
        staleDeletion.resolve({ ...baseDeletionStatus, is_deleted: true, can_restore: true })
        staleSummary.resolve({ ...baseDataSummary, username: 'stale-user-a' })
        await flushPromises()

        expect.soft(wrapper.text()).not.toContain('Stale User A')
        expect.soft(wrapper.text()).not.toContain('@stale-user-a')
        expect.soft(wrapper.text()).not.toContain('profile.accountDeletionPending')
        for (const read of reads) expect(read).toHaveBeenCalledTimes(1)

        if (principalId === null) {
          authSessionScope.transitionAuthSessionScope('user-b')
        }
        for (const read of reads) expect(read).toHaveBeenCalledTimes(1)
        authStoreState.user = {
          id: 'user-b',
          identity_provider: 'local',
          avatar_url: '',
        }
        await flushPromises()

        for (const read of reads) expect(read).toHaveBeenCalledTimes(2)
        expect(wrapper.text()).toContain('User B')
        expect(wrapper.get('.account-summary-card').text()).toContain('@user-b')
        expect(wrapper.text()).not.toContain('Stale User A')
      } finally {
        wrapper.unmount()
      }
    })

    it('unsubscribes from scope changes when the settings page unmounts', async () => {
      const subscribe = authSessionScope.subscribeAuthSessionScope
      const unsubscribe = vi.fn()
      const subscription = vi
        .spyOn(authSessionScope, 'subscribeAuthSessionScope')
        .mockImplementation((listener) => {
          const stop = subscribe(listener)
          return () => {
            unsubscribe()
            stop()
          }
        })
      const wrapper = createWrapper()
      try {
        await flushPromises()
      } finally {
        wrapper.unmount()
      }

      expect.soft(subscription).toHaveBeenCalledTimes(1)
      expect.soft(unsubscribe).toHaveBeenCalledTimes(1)
      authSessionScope.transitionAuthSessionScope('user-a')
      await flushPromises()

      expect(profileMocks.getProfile).toHaveBeenCalledTimes(1)
      expect(profileMocks.getDeletionStatus).toHaveBeenCalledTimes(1)
      expect(profileMocks.getDataSummary).toHaveBeenCalledTimes(1)
    })

    it('keeps the current avatar upload busy when an old upload finishes after a new epoch', async () => {
      const oldUpload = Promise.withResolvers<{ url: string }>()
      const currentUpload = Promise.withResolvers<{ url: string }>()
      profileMocks.uploadAvatar
        .mockReturnValueOnce(oldUpload.promise)
        .mockReturnValueOnce(currentUpload.promise)
      authStoreState.fetchCurrentUser.mockResolvedValue(undefined)
      const wrapper = createWrapper()
      try {
        await flushPromises()
        const oldCropper = await readAvatarForCrop(wrapper, 'old-epoch.png')
        const croppedImage = new Blob(['cropped avatar'], { type: 'image/png' })
        oldCropper.vm.$emit('crop', croppedImage)
        await flushPromises()
        const oldSignal = profileMocks.uploadAvatar.mock.calls[0]?.[1]?.signal
        expect(oldSignal?.aborted).toBe(false)
        profileMocks.getProfile.mockResolvedValue({
          ...baseProfile,
          avatar_url: '/avatars/current-epoch.png',
        })
        authStoreState.user.avatar_url = '/avatars/current-epoch.png'

        authSessionScope.transitionAuthSessionScope('user-a')

        expect.soft(oldSignal?.aborted).toBe(true)
        await flushPromises()
        expectAvatarUploaderBusy(wrapper, false)
        const currentCropper = await readAvatarForCrop(wrapper, 'current-epoch.png')
        currentCropper.vm.$emit('crop', croppedImage)
        await flushPromises()
        expectAvatarUploaderBusy(wrapper, true)

        oldUpload.resolve({ url: '/avatars/stale-epoch.png' })
        await flushPromises()

        expectAvatarUploaderBusy(wrapper, true)
        expect(authStoreState.user.avatar_url).toBe('/avatars/current-epoch.png')
        expect(wrapper.get('.avatar-preview').attributes('src')).toBe(
          getUserAvatarPreviewUrl('/avatars/current-epoch.png')
        )
        expect(authStoreState.fetchCurrentUser).not.toHaveBeenCalled()
        expect(profileMocks.refreshAvatarCache).not.toHaveBeenCalled()
        expect(toastStoreState.success).not.toHaveBeenCalled()
        expect(toastStoreState.error).not.toHaveBeenCalled()

        currentUpload.resolve({ url: '/avatars/completed-epoch.png' })
        await flushPromises()

        expectAvatarUploaderBusy(wrapper, false)
        expect(authStoreState.user.avatar_url).toBe('/avatars/completed-epoch.png')
        expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.avatarUpdated')
      } finally {
        wrapper.unmount()
        oldUpload.resolve({ url: '/avatars/stale-epoch.png' })
        currentUpload.resolve({ url: '/avatars/completed-epoch.png' })
        await flushPromises()
      }
    })
  })

  it('cancels the previous avatar read and keeps the latest selection when reads finish out of order', async () => {
    const wrapper = createWrapper()
    await flushPromises()

    const first = await selectAvatar(wrapper, 'first.png')
    const latest = await selectAvatar(wrapper, 'latest.png')

    expect(first.reader.abort).toHaveBeenCalledTimes(1)
    expect(first.reader.readyState).toBe(FileReader.DONE)
    expect(latest.reader.readyState).toBe(FileReader.LOADING)
    expect(profileMocks.clearAvatarUploader).toHaveBeenCalledTimes(2)
    expect(wrapper.find(cropperSelector).exists()).toBe(false)

    latest.events.load('data:image/png;base64,latest')
    await flushPromises()
    first.events.load('data:image/png;base64,first')
    await flushPromises()

    expect(wrapper.get(cropperSelector).attributes('data-image-src')).toBe(
      'data:image/png;base64,latest'
    )
    expect(toastStoreState.error).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('closes the previous cropper while a new avatar selection is being read', async () => {
    const wrapper = createWrapper()
    await flushPromises()

    const first = await selectAvatar(wrapper, 'first.png')
    first.events.load('data:image/png;base64,first')
    await flushPromises()
    expect(wrapper.get(cropperSelector).attributes('data-image-src')).toBe(
      'data:image/png;base64,first'
    )

    const latest = await selectAvatar(wrapper, 'latest.png')
    expect(wrapper.find(cropperSelector).exists()).toBe(false)
    expect(first.reader.abort).not.toHaveBeenCalled()

    latest.events.load('data:image/png;base64,latest')
    await flushPromises()
    expect(wrapper.get(cropperSelector).attributes('data-image-src')).toBe(
      'data:image/png;base64,latest'
    )
    wrapper.unmount()
  })

  it('keeps a cancelled cropper closed when old file reads report late results', async () => {
    const wrapper = createWrapper()
    await flushPromises()

    const first = await selectAvatar(wrapper, 'first.png')
    const latest = await selectAvatar(wrapper, 'latest.png')
    latest.events.load('data:image/png;base64,latest')
    await flushPromises()

    wrapper.getComponent<ComponentPublicInstance>(cropperSelector).vm.$emit('cancel')
    await flushPromises()
    expect(wrapper.find(cropperSelector).exists()).toBe(false)

    first.events.load('data:image/png;base64,first')
    latest.events.load('data:image/png;base64,latest')
    first.events.error()
    latest.events.error()
    first.events.abort()
    await flushPromises()

    expect(wrapper.find(cropperSelector).exists()).toBe(false)
    expect(first.reader.abort).toHaveBeenCalledTimes(1)
    expect(toastStoreState.error).not.toHaveBeenCalled()
    expect(profileMocks.uploadAvatar).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('reports only the current avatar read failure and allows a new selection afterward', async () => {
    const wrapper = createWrapper()
    await flushPromises()

    const first = await selectAvatar(wrapper, 'first.png')
    const latest = await selectAvatar(wrapper, 'latest.png')
    first.events.error()
    first.events.abort()
    await flushPromises()
    expect(toastStoreState.error).not.toHaveBeenCalled()

    latest.events.error()
    await flushPromises()
    expect(toastStoreState.error).toHaveBeenCalledExactlyOnceWith('error.mediaLoadFailed')
    expect(wrapper.find(cropperSelector).exists()).toBe(false)

    latest.events.error()
    const retry = await selectAvatar(wrapper, 'retry.png')
    retry.events.load('data:image/png;base64,retry')
    await flushPromises()

    expect(toastStoreState.error).toHaveBeenCalledTimes(1)
    expect(wrapper.get(cropperSelector).attributes('data-image-src')).toBe(
      'data:image/png;base64,retry'
    )
    wrapper.unmount()
  })

  it.each(['account switch', 'unmount'] as const)(
    'cancels pending avatar reads on %s and ignores late success, failure, and abort events',
    async (action) => {
      const wrapper = createWrapper()
      await flushPromises()
      const pending = await selectAvatar(wrapper, 'pending.png')

      if (action === 'account switch') {
        authStoreState.user.id = 'user-b'
        await flushPromises()
      } else {
        wrapper.unmount()
      }
      expect(pending.reader.abort).toHaveBeenCalledTimes(1)

      pending.events.load('data:image/png;base64,late')
      pending.events.error()
      pending.events.abort()
      await flushPromises()

      expect(toastStoreState.error).not.toHaveBeenCalled()
      expect(profileMocks.uploadAvatar).not.toHaveBeenCalled()
      expect(wrapper.find(cropperSelector).exists()).toBe(false)
      if (action === 'account switch') {
        wrapper.unmount()
      }
    }
  )

  it('opens a successfully read avatar and uploads the cropped PNG', async () => {
    profileMocks.uploadAvatar.mockResolvedValue({ url: '/avatars/updated.png' })
    const wrapper = createWrapper()
    await flushPromises()

    const selected = await selectAvatar(wrapper, 'original.png')
    expect(wrapper.find(cropperSelector).exists()).toBe(false)
    selected.events.load('data:image/png;base64,original')
    await flushPromises()
    expect(wrapper.get(cropperSelector).attributes('data-image-src')).toBe(
      'data:image/png;base64,original'
    )

    const croppedImage = new Blob(['cropped avatar'], { type: 'image/png' })
    wrapper.getComponent<ComponentPublicInstance>(cropperSelector).vm.$emit('crop', croppedImage)
    await flushPromises()

    expect(wrapper.find(cropperSelector).exists()).toBe(false)
    expect(profileMocks.uploadAvatar).toHaveBeenCalledTimes(1)
    const uploadedFile = profileMocks.uploadAvatar.mock.calls[0]?.[0]
    expect(uploadedFile).toBeInstanceOf(File)
    expect(uploadedFile).not.toBe(selected.file)
    expect(uploadedFile).toMatchObject({
      name: 'avatar.png',
      type: 'image/png',
      size: croppedImage.size,
    })
    expect(authStoreState.user.avatar_url).toBe('/avatars/updated.png')
    expect(profileMocks.refreshAvatarCache).toHaveBeenCalledTimes(1)
    expect(authStoreState.fetchCurrentUser).toHaveBeenCalledTimes(1)
    expect(toastStoreState.success).toHaveBeenCalledWith('profile.avatarUpdated')
    expect(toastStoreState.error).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('blocks duplicate crops and selections until both avatar upload and user refresh finish', async () => {
    const upload = Promise.withResolvers<{ url: string }>()
    const refresh = Promise.withResolvers<void>()
    profileMocks.uploadAvatar
      .mockReturnValueOnce(upload.promise)
      .mockResolvedValue({ url: '/avatars/retry.png' })
    authStoreState.fetchCurrentUser
      .mockReturnValueOnce(refresh.promise)
      .mockResolvedValue(undefined)
    const wrapper = createWrapper()
    await flushPromises()
    expectAvatarUploaderBusy(wrapper, false)

    const cropper = await readAvatarForCrop(wrapper, 'first.png')
    const croppedImage = new Blob(['cropped avatar'], { type: 'image/png' })
    cropper.vm.$emit('crop', croppedImage)
    cropper.vm.$emit('crop', croppedImage)
    emitAvatarSelection(wrapper, 'blocked-during-upload.png')

    expect(profileMocks.uploadAvatar).toHaveBeenCalledTimes(1)
    expect(ControlledFileReader.instances).toHaveLength(1)
    expect(profileMocks.clearAvatarUploader).toHaveBeenCalledTimes(2)
    await flushPromises()
    expectAvatarUploaderBusy(wrapper, true)
    expect(wrapper.find(cropperSelector).exists()).toBe(false)

    upload.resolve({ url: '/avatars/first.png' })
    await flushPromises()
    expect(authStoreState.fetchCurrentUser).toHaveBeenCalledTimes(1)
    expectAvatarUploaderBusy(wrapper, true)
    expect(toastStoreState.success).not.toHaveBeenCalled()

    emitAvatarSelection(wrapper, 'blocked-during-refresh.png')
    await flushPromises()
    expect(ControlledFileReader.instances).toHaveLength(1)
    expect(profileMocks.clearAvatarUploader).toHaveBeenCalledTimes(3)
    expectAvatarUploaderBusy(wrapper, true)

    refresh.resolve()
    await flushPromises()
    expectAvatarUploaderBusy(wrapper, false)
    expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.avatarUpdated')

    const retryCropper = await readAvatarForCrop(wrapper, 'retry.png')
    retryCropper.vm.$emit('crop', croppedImage)
    await flushPromises()

    expect(profileMocks.uploadAvatar).toHaveBeenCalledTimes(2)
    expect(authStoreState.fetchCurrentUser).toHaveBeenCalledTimes(2)
    expect(ControlledFileReader.instances).toHaveLength(2)
    expect(authStoreState.user.avatar_url).toBe('/avatars/retry.png')
    expect(toastStoreState.success).toHaveBeenCalledTimes(2)
    expect(toastStoreState.error).not.toHaveBeenCalled()
    expectAvatarUploaderBusy(wrapper, false)
    wrapper.unmount()
  })

  it.each(['upload', 'refresh'] as const)(
    'releases the avatar uploader after a %s failure and accepts a retry',
    async (stage) => {
      const upload = Promise.withResolvers<{ url: string }>()
      const refresh = Promise.withResolvers<void>()
      profileMocks.uploadAvatar
        .mockReturnValueOnce(upload.promise)
        .mockResolvedValue({ url: '/avatars/retry.png' })
      authStoreState.fetchCurrentUser.mockResolvedValue(undefined)
      if (stage === 'refresh') {
        authStoreState.fetchCurrentUser.mockReturnValueOnce(refresh.promise)
      }
      const wrapper = createWrapper()
      await flushPromises()
      const cropper = await readAvatarForCrop(wrapper, 'first.png')
      const croppedImage = new Blob(['cropped avatar'], { type: 'image/png' })
      cropper.vm.$emit('crop', croppedImage)
      await flushPromises()
      expectAvatarUploaderBusy(wrapper, true)

      if (stage === 'upload') {
        upload.reject(new Error('Avatar upload failed'))
      } else {
        upload.resolve({ url: '/avatars/first.png' })
        await flushPromises()
        refresh.reject(new Error('User refresh failed'))
      }
      await flushPromises()

      expectAvatarUploaderBusy(wrapper, false)
      expect(toastStoreState.error).toHaveBeenCalledExactlyOnceWith('common.error')
      expect(toastStoreState.success).not.toHaveBeenCalled()

      const retryCropper = await readAvatarForCrop(wrapper, 'retry.png')
      retryCropper.vm.$emit('crop', croppedImage)
      await flushPromises()

      expect(profileMocks.uploadAvatar).toHaveBeenCalledTimes(2)
      expect(authStoreState.fetchCurrentUser).toHaveBeenCalledTimes(stage === 'refresh' ? 2 : 1)
      expect(ControlledFileReader.instances).toHaveLength(2)
      expect(authStoreState.user.avatar_url).toBe('/avatars/retry.png')
      expect(toastStoreState.error).toHaveBeenCalledTimes(1)
      expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.avatarUpdated')
      expectAvatarUploaderBusy(wrapper, false)
      wrapper.unmount()
    }
  )

  it.each([
    { action: 'account switch', stage: 'upload', outcome: 'success' },
    { action: 'account switch', stage: 'upload', outcome: 'failure' },
    { action: 'account switch', stage: 'refresh', outcome: 'success' },
    { action: 'account switch', stage: 'refresh', outcome: 'failure' },
    { action: 'unmount', stage: 'upload', outcome: 'success' },
    { action: 'unmount', stage: 'upload', outcome: 'failure' },
    { action: 'unmount', stage: 'refresh', outcome: 'success' },
    { action: 'unmount', stage: 'refresh', outcome: 'failure' },
  ] as const)(
    'keeps the new session busy after stale $stage $outcome on $action',
    async ({ action, stage, outcome }) => {
      const oldUpload = Promise.withResolvers<{ url: string }>()
      const oldRefresh = Promise.withResolvers<void>()
      const currentUpload = Promise.withResolvers<{ url: string }>()
      profileMocks.uploadAvatar
        .mockReturnValueOnce(oldUpload.promise)
        .mockReturnValueOnce(currentUpload.promise)
      authStoreState.fetchCurrentUser.mockResolvedValue(undefined)
      if (stage === 'refresh') {
        authStoreState.fetchCurrentUser.mockReturnValueOnce(oldRefresh.promise)
      }
      const oldWrapper = createWrapper()
      await flushPromises()
      const oldCropper = await readAvatarForCrop(oldWrapper, 'old.png')
      const croppedImage = new Blob(['cropped avatar'], { type: 'image/png' })
      oldCropper.vm.$emit('crop', croppedImage)
      await flushPromises()
      expectAvatarUploaderBusy(oldWrapper, true)
      const oldRequest = profileMocks.uploadAvatar.mock.calls[0]?.[1]
      expect(oldRequest?.signal.aborted).toBe(false)
      expect(oldRequest?.skipErrorToast).toBe(true)

      if (stage === 'refresh') {
        oldUpload.resolve({ url: '/avatars/old.png' })
        await flushPromises()
      }
      if (action === 'unmount') oldWrapper.unmount()
      profileMocks.getProfile.mockResolvedValue({
        ...baseProfile,
        username: 'user-b',
        avatar_url: '/avatars/user-b.png',
      })
      authStoreState.user = {
        id: 'user-b',
        identity_provider: 'local',
        avatar_url: '/avatars/user-b.png',
      }
      transitionAuthSessionScope(authStoreState.user.id)
      const wrapper = action === 'unmount' ? createWrapper() : oldWrapper
      await flushPromises()
      expectAvatarUploaderBusy(wrapper, false)
      expect(oldRequest?.signal.aborted).toBe(stage === 'upload')

      const currentCropper = await readAvatarForCrop(wrapper, 'current.png')
      currentCropper.vm.$emit('crop', croppedImage)
      await flushPromises()
      expectAvatarUploaderBusy(wrapper, true)

      if (outcome === 'failure') {
        const error = new Error('Stale avatar operation failed')
        if (stage === 'upload') oldUpload.reject(error)
        else oldRefresh.reject(error)
      } else if (stage === 'upload') {
        oldUpload.resolve({ url: '/avatars/stale.png' })
      } else {
        oldRefresh.resolve()
      }
      await flushPromises()

      expectAvatarUploaderBusy(wrapper, true)
      expect(profileMocks.uploadAvatar.mock.calls[1]?.[1]?.signal.aborted).toBe(false)
      expect(authStoreState.user.avatar_url).toBe('/avatars/user-b.png')
      expect(wrapper.get('.avatar-preview').attributes('src')).toBe(
        getUserAvatarPreviewUrl('/avatars/user-b.png')
      )
      expect(profileMocks.refreshAvatarCache).toHaveBeenCalledTimes(stage === 'refresh' ? 1 : 0)
      expect(authStoreState.fetchCurrentUser).toHaveBeenCalledTimes(stage === 'refresh' ? 1 : 0)
      expect(toastStoreState.success).not.toHaveBeenCalled()
      expect(toastStoreState.error).not.toHaveBeenCalled()

      emitAvatarSelection(wrapper, 'blocked.png')
      await flushPromises()
      expect(ControlledFileReader.instances).toHaveLength(2)
      expect(profileMocks.uploadAvatar).toHaveBeenCalledTimes(2)

      currentUpload.resolve({ url: '/avatars/current.png' })
      await flushPromises()

      expectAvatarUploaderBusy(wrapper, false)
      expect(authStoreState.user.avatar_url).toBe('/avatars/current.png')
      expect(wrapper.get('.avatar-preview').attributes('src')).toBe(
        getUserAvatarPreviewUrl('/avatars/current.png')
      )
      expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.avatarUpdated')
      expect(toastStoreState.error).not.toHaveBeenCalled()
      wrapper.unmount()
    }
  )

  it.each([
    { name: 'null', result: null },
    { name: 'ArrayBuffer', result: new ArrayBuffer(1) },
  ])('rejects a $name avatar read result without opening the cropper', async ({ result }) => {
    const wrapper = createWrapper()
    await flushPromises()

    const selected = await selectAvatar(wrapper, 'invalid-result.png')
    selected.events.load(result)
    await flushPromises()

    expect(wrapper.find(cropperSelector).exists()).toBe(false)
    expect(toastStoreState.error).toHaveBeenCalledExactlyOnceWith('error.mediaLoadFailed')
    expect(profileMocks.uploadAvatar).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('ignores an empty uploader selection without replacing the current avatar', async () => {
    const wrapper = createWrapper()
    await flushPromises()

    const selected = await selectAvatar(wrapper, 'selected.png')
    selected.events.load('data:image/png;base64,selected')
    await flushPromises()

    wrapper.getComponent({ name: 'SketchDropUploader' }).vm.$emit('selected', [])
    await flushPromises()

    expect(ControlledFileReader.instances).toHaveLength(1)
    expect(selected.reader.abort).not.toHaveBeenCalled()
    expect(wrapper.get(cropperSelector).attributes('data-image-src')).toBe(
      'data:image/png;base64,selected'
    )
    expect(toastStoreState.error).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('reuses the uploader preview until the cropper releases it without reading the file again', async () => {
    const wrapper = createWrapper()
    await flushPromises()

    emitAvatarSelection(wrapper, 'preview.png', 'blob:avatar-preview')
    await flushPromises()

    expect(ControlledFileReader.instances).toHaveLength(0)
    expect(wrapper.get(cropperSelector).attributes('data-image-src')).toBe('blob:avatar-preview')
    expect(profileMocks.clearAvatarUploader).not.toHaveBeenCalled()

    wrapper.getComponent<ComponentPublicInstance>(cropperSelector).vm.$emit('cancel')
    await flushPromises()

    expect(wrapper.find(cropperSelector).exists()).toBe(false)
    expect(profileMocks.clearAvatarUploader).toHaveBeenCalledOnce()
    expect(profileMocks.uploadAvatar).not.toHaveBeenCalled()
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
    expect(toastStoreState.success).not.toHaveBeenCalled()
    expect(wrapper.get('[role="status"]').text()).toContain('profile.unsavedChanges')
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
    expect(wrapper.get('img.avatar-preview').attributes('src')).toBe(
      getUserAvatarPreviewUrl('/users/new.png')
    )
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
        getUserAvatarPreviewUrl('/users/a.png')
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

  it.each([
    { name: 'canonical values', fullName: 'Saved display name', bio: 'Saved biography' },
    { name: 'cleared values', fullName: null, bio: null },
  ])('syncs the saved $name to the current account snapshot', async ({ fullName, bio }) => {
    Object.assign(authStoreState.user, {
      full_name: 'Original display name',
      bio: 'Original biography',
      avatar_url: '/avatars/current.png',
    })
    profileMocks.updateProfile.mockResolvedValueOnce({
      ...baseProfile,
      full_name: fullName,
      bio,
    })
    const wrapper = createWrapper()
    await flushPromises()

    await wrapper.get('#full_name').setValue(fullName ? 'Unsaved input name' : '')
    await wrapper.find('textarea').setValue(bio ? 'Unsaved input biography' : '')
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()

    expect(authStoreState.user).toMatchObject({
      id: 'user-a',
      identity_provider: 'local',
      avatar_url: '/avatars/current.png',
      full_name: fullName ?? '',
      bio: bio ?? '',
    })
    expect(toastStoreState.success).toHaveBeenCalledWith('profile.updateSuccess')
    wrapper.unmount()
  })

  it.each(['account switch', 'unmount'] as const)(
    'ignores the old profile snapshot when a save finishes after $0',
    async (action) => {
      Object.assign(authStoreState.user, {
        full_name: 'Original display name',
        bio: 'Original biography',
      })
      const response = Promise.withResolvers<typeof baseProfile>()
      profileMocks.updateProfile.mockReturnValueOnce(response.promise)
      const wrapper = createWrapper()
      await flushPromises()

      await wrapper.get('#full_name').setValue('Pending display name')
      await wrapper.get('form.settings-form').trigger('submit')
      expect(profileMocks.updateProfile).toHaveBeenCalledOnce()

      if (action === 'account switch') {
        authStoreState.user = { ...authStoreState.user, id: 'user-b' }
        Object.assign(authStoreState.user, {
          full_name: 'Other account name',
          bio: 'Other account biography',
        })
      } else wrapper.unmount()

      response.resolve({ ...baseProfile, full_name: 'Stale name', bio: 'Stale biography' })
      await flushPromises()

      expect(authStoreState.user).toMatchObject(
        action === 'account switch'
          ? { id: 'user-b', full_name: 'Other account name', bio: 'Other account biography' }
          : { id: 'user-a', full_name: 'Original display name', bio: 'Original biography' }
      )
      expect(toastStoreState.success).not.toHaveBeenCalled()
      if (action === 'account switch') wrapper.unmount()
    }
  )

  it('sends empty profile fields when clearing the display name and bio', async () => {
    const wrapper = createWrapper()
    await flushPromises()

    await wrapper.get('#full_name').setValue('')
    await wrapper.find('textarea').setValue('')
    await wrapper.get('form.settings-form').trigger('submit')
    await flushPromises()

    expect(profileMocks.updateProfile).toHaveBeenCalledWith(
      {
        username: undefined,
        full_name: '',
        bio: '',
      },
      { skipErrorToast: true }
    )
    wrapper.unmount()
  })

  it.each(['save', 'refresh'] as const)(
    'keeps a newly uploaded avatar when an overlapping profile %s returns an older avatar',
    async (operation) => {
      const response = Promise.withResolvers<typeof baseProfile>()
      const upload = Promise.withResolvers<{ url: string }>()
      profileMocks.uploadAvatar.mockReturnValueOnce(upload.promise)
      const wrapper = createWrapper()
      await flushPromises()

      const request = operation === 'save' ? profileMocks.updateProfile : profileMocks.getProfile
      request.mockReturnValueOnce(response.promise)
      if (operation === 'save') {
        await wrapper.get('#full_name').setValue('Updated name')
        await wrapper.get('form.settings-form').trigger('submit')
      } else {
        await wrapper.get('header button').trigger('click')
      }
      expect(request).toHaveBeenCalledTimes(operation === 'save' ? 1 : 2)
      const cropper = await readAvatarForCrop(wrapper, 'new.png')
      cropper.vm.$emit('crop', new Blob(['cropped'], { type: 'image/png' }))
      await flushPromises()
      expectAvatarUploaderBusy(wrapper, true)
      upload.resolve({ url: '/avatars/new.png' })
      await flushPromises()
      expect(authStoreState.user.avatar_url).toBe('/avatars/new.png')

      response.resolve({
        ...baseProfile,
        full_name: 'Updated name',
        avatar_url: '/avatars/old.png',
      })
      await flushPromises()
      expect(wrapper.get('.avatar-preview').attributes('src')).toBe(
        getUserAvatarPreviewUrl('/avatars/new.png')
      )
      expect(authStoreState.user.avatar_url).toBe('/avatars/new.png')
      expect((wrapper.get('#full_name').element as HTMLInputElement).value).toBe('Updated name')

      profileMocks.getProfile.mockResolvedValueOnce({
        ...baseProfile,
        avatar_url: '/avatars/later.png',
      })
      await wrapper.get('header button').trigger('click')
      await flushPromises()
      expect(wrapper.get('.avatar-preview').attributes('src')).toBe(
        getUserAvatarPreviewUrl('/avatars/later.png')
      )
      wrapper.unmount()
    }
  )

  it('keeps edits made during a save and reports them as unsaved until resubmitted', async () => {
    const response = Promise.withResolvers<typeof baseProfile>()
    const saved = { ...baseProfile, full_name: 'Saved name', bio: 'First bio' }
    profileMocks.updateProfile
      .mockReturnValueOnce(response.promise)
      .mockResolvedValueOnce({ ...saved, bio: 'Second bio' })
    const wrapper = createWrapper()
    try {
      await flushPromises()
      const form = wrapper.get('form.settings-form')
      const name = form.get<HTMLInputElement>('#full_name')
      const bio = form.get<HTMLTextAreaElement>('textarea')
      await name.setValue('Submitted name')
      await bio.setValue('First bio')
      await form.trigger('submit')
      await bio.setValue('Second bio')
      response.resolve(saved)
      await flushPromises()

      expect(authStoreState.user).toMatchObject({ full_name: 'Saved name', bio: 'First bio' })
      expect(bio.element.value).toBe('Second bio')
      expect.soft(toastStoreState.success).not.toHaveBeenCalled()
      expect.soft(name.element.value).toBe('Saved name')
      expect(form.get('[role="status"]').text()).toBe('profile.unsavedChanges')

      await form.trigger('submit')
      await flushPromises()
      expect(profileMocks.updateProfile).toHaveBeenLastCalledWith(
        { bio: 'Second bio' },
        { skipErrorToast: true }
      )
      expect(authStoreState.user).toMatchObject({ bio: 'Second bio' })
      expect(form.text()).not.toContain('profile.unsavedChanges')
      expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.updateSuccess')
    } finally {
      response.resolve(saved)
      wrapper.unmount()
    }
  })

  it('does not reload profile data while a save is pending', async () => {
    const updateRequest = Promise.withResolvers<typeof baseProfile>()
    profileMocks.updateProfile.mockReturnValueOnce(updateRequest.promise)

    const wrapper = createWrapper()
    await flushPromises()

    await wrapper.get('#full_name').setValue('Saved Domi')
    await wrapper.find('textarea').setValue('Saved bio')
    await wrapper.get('form.settings-form').trigger('submit')

    expect(profileMocks.updateProfile).toHaveBeenCalledTimes(1)
    await wrapper.get('header button').trigger('click')
    await flushPromises()

    expect(profileMocks.getProfile).toHaveBeenCalledTimes(1)

    updateRequest.resolve({
      ...baseProfile,
      full_name: 'Saved Domi',
      bio: 'Saved bio',
    })
    await flushPromises()

    expect((wrapper.get('#full_name').element as HTMLInputElement).value).toBe('Saved Domi')
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('Saved bio')
    wrapper.unmount()
  })

  describe('account data export lifecycle', () => {
    const createDownloadUrl = vi.fn()
    const revokeDownloadUrl = vi.fn()
    const clickDownload = vi.fn()

    beforeEach(() => {
      authSessionScope.transitionAuthSessionScope('user-a')
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      createDownloadUrl.mockReset().mockReturnValue('blob:account-export')
      revokeDownloadUrl.mockReset()
      clickDownload.mockReset()
      vi.stubGlobal(
        'URL',
        class extends URL {
          static override createObjectURL = createDownloadUrl
          static override revokeObjectURL = revokeDownloadUrl
        }
      )
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(clickDownload)
      profileMocks.exportData.mockImplementation(realUserService.exportData)
      transport.post.mockReset()
    })

    afterEach(() => {
      authSessionScope.transitionAuthSessionScope(null)
      vi.runOnlyPendingTimers()
      vi.useRealTimers()
      vi.restoreAllMocks()
    })

    it('downloads the current export once and releases the busy state', async () => {
      const pending = Promise.withResolvers<Blob>()
      const exportedFile = new Blob(['{"username":"user-a"}'], { type: 'application/json' })
      transport.post.mockReturnValueOnce(pending.promise)
      const wrapper = createWrapper()
      try {
        await flushPromises()
        await wrapper.get('#settings-tab-privacy').trigger('click')
        const exportButton = wrapper.get('.account-actions button:first-child')
        await exportButton.trigger('click')
        await flushPromises()

        expect(exportButton.attributes('data-loading')).toBe('true')
        await exportButton.trigger('click')
        expect.soft(transport.post).toHaveBeenCalledExactlyOnceWith('/account/export-data', null, {
          signal: expect.any(AbortSignal),
          skipErrorToast: true,
          headers: { 'X-Verification-Token': 'verify-token' },
          verificationAction: 'export_data',
          responseType: 'blob',
        })

        pending.resolve(exportedFile)
        await flushPromises()

        expect(createDownloadUrl).toHaveBeenCalledExactlyOnceWith(exportedFile)
        expect(clickDownload).toHaveBeenCalledTimes(1)
        expect(document.querySelector('a[download="user_data.json"]')).toBeNull()
        expect(toastStoreState.success).toHaveBeenCalledExactlyOnceWith('profile.exportDataSuccess')
        expect(toastStoreState.error).not.toHaveBeenCalled()
        expect(exportButton.attributes('data-loading')).toBe('false')

        vi.advanceTimersByTime(1000)
        expect(revokeDownloadUrl).toHaveBeenCalledExactlyOnceWith('blob:account-export')
      } finally {
        wrapper.unmount()
      }
    })

    it.each(['unmount', 'account switch', 'same-account epoch reset'] as const)(
      'cancels an export after %s before a late file can download',
      async (transition) => {
        const pending = Promise.withResolvers<Blob>()
        transport.post.mockReturnValueOnce(pending.promise)
        const wrapper = createWrapper()
        try {
          await flushPromises()
          await wrapper.get('#settings-tab-privacy').trigger('click')
          await wrapper.get('.account-actions button:first-child').trigger('click')
          await flushPromises()
          expect(transport.post).toHaveBeenCalledTimes(1)
          const signal = transport.post.mock.calls[0]?.[2]?.signal

          if (transition === 'unmount') {
            wrapper.unmount()
          } else if (transition === 'account switch') {
            authStoreState.user = { ...authStoreState.user, id: 'user-b' }
          } else {
            authSessionScope.transitionAuthSessionScope('user-a')
          }
          expect.soft(signal?.aborted).toBe(true)

          pending.resolve(new Blob(['{"username":"user-a"}'], { type: 'application/json' }))
          await flushPromises()

          expect(createDownloadUrl).not.toHaveBeenCalled()
          expect(clickDownload).not.toHaveBeenCalled()
          expect(toastStoreState.success).not.toHaveBeenCalled()
          expect(toastStoreState.error).not.toHaveBeenCalled()
        } finally {
          if (transition !== 'unmount') wrapper.unmount()
        }
      }
    )

    it('does not send an export when verification completes after unmount', async () => {
      const verification = Promise.withResolvers<string>()
      profileMocks.ensureVerificationToken.mockReturnValueOnce(verification.promise)
      transport.post.mockResolvedValue(new Blob(['{}'], { type: 'application/json' }))
      const wrapper = createWrapper()
      await flushPromises()
      await wrapper.get('#settings-tab-privacy').trigger('click')
      await wrapper.get('.account-actions button:first-child').trigger('click')
      await flushPromises()
      expect(profileMocks.ensureVerificationToken).toHaveBeenCalledExactlyOnceWith('export_data', {
        signal: expect.any(AbortSignal),
      })
      expect(transport.post).not.toHaveBeenCalled()

      wrapper.unmount()
      verification.resolve('verify-token')
      await flushPromises()

      expect(transport.post).not.toHaveBeenCalled()
      expect(createDownloadUrl).not.toHaveBeenCalled()
      expect(clickDownload).not.toHaveBeenCalled()
      expect(toastStoreState.success).not.toHaveBeenCalled()
      expect(toastStoreState.error).not.toHaveBeenCalled()
    })

    it('keeps the new epoch export busy and cancellable after the old export settles', async () => {
      const staleExport = Promise.withResolvers<Blob>()
      const currentExport = Promise.withResolvers<Blob>()
      transport.post
        .mockReturnValueOnce(staleExport.promise)
        .mockReturnValueOnce(currentExport.promise)
      const wrapper = createWrapper()
      try {
        await flushPromises()
        await wrapper.get('#settings-tab-privacy').trigger('click')
        const exportButton = wrapper.get('.account-actions button:first-child')
        await exportButton.trigger('click')
        await flushPromises()
        const staleSignal = transport.post.mock.calls[0]?.[2]?.signal

        authSessionScope.transitionAuthSessionScope('user-a')
        await flushPromises()
        const currentExportButton = wrapper.get('.account-actions button:first-child')
        await currentExportButton.trigger('click')
        await flushPromises()
        expect(transport.post).toHaveBeenCalledTimes(2)
        const currentSignal = transport.post.mock.calls[1]?.[2]?.signal
        expect.soft(staleSignal?.aborted).toBe(true)
        expect.soft(currentSignal?.aborted).toBe(false)

        staleExport.resolve(new Blob(['{"username":"stale-user-a"}']))
        await flushPromises()

        expect(currentExportButton.attributes('data-loading')).toBe('true')
        await currentExportButton.trigger('click')
        expect(transport.post).toHaveBeenCalledTimes(2)
        expect.soft(currentSignal?.aborted).toBe(false)

        authSessionScope.transitionAuthSessionScope('user-a')
        expect.soft(currentSignal?.aborted).toBe(true)
        currentExport.resolve(new Blob(['{"username":"user-a"}']))
        await flushPromises()

        expect(wrapper.get('.account-actions button:first-child').attributes('data-loading')).toBe(
          'false'
        )
        expect(createDownloadUrl).not.toHaveBeenCalled()
        expect(clickDownload).not.toHaveBeenCalled()
        expect(toastStoreState.success).not.toHaveBeenCalled()
        expect(toastStoreState.error).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    })
  })

  describe('account operation error feedback', () => {
    beforeEach(() => {
      profileMocks.updateProfile.mockImplementation(realUserService.updateProfile)
      profileMocks.exportData.mockImplementation(realUserService.exportData)
      profileMocks.deleteAccount.mockImplementation(realUserService.deleteAccount)
      transport.patch.mockReset()
      transport.post.mockReset()
    })

    it.each(
      (['save', 'export', 'delete'] as const).flatMap((action) =>
        (['current', 'account switch', 'unmount'] as const).map((transition) => ({
          action,
          transition,
        }))
      )
    )(
      'reports a $action failure only for the current view after $transition',
      async ({ action, transition }) => {
        const pending = Promise.withResolvers<Response>()
        const request = action === 'save' ? transport.patch : transport.post
        request.mockImplementation((_endpoint, _data, config) =>
          pending.promise.then((response) => handleErrorResponse(response, config?.skipErrorToast))
        )
        const wrapper = createWrapper()
        await flushPromises()

        if (action === 'save') {
          await wrapper.get('#full_name').setValue('Updated name')
          await wrapper.get('form.settings-form').trigger('submit')
        } else {
          await wrapper.get('#settings-tab-privacy').trigger('click')
          if (action === 'export') {
            await wrapper.get('.account-actions button:first-child').trigger('click')
          } else {
            await wrapper.get('.account-actions button:last-child').trigger('click')
            await wrapper.get('[data-testid="dialog"] button:last-child').trigger('click')
          }
        }
        await flushPromises()
        expect(request).toHaveBeenCalledTimes(1)

        if (transition === 'account switch') {
          authStoreState.user = { ...authStoreState.user, id: 'user-b' }
          await flushPromises()
        } else if (transition === 'unmount') {
          wrapper.unmount()
        }

        pending.resolve(
          new Response(JSON.stringify({ message: 'Temporary account operation failure' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          })
        )
        await flushPromises()

        expect(toastStoreState.error.mock.calls.map(([message]) => message)).toEqual(
          transition === 'current' && action !== 'delete' ? ['error.serverError'] : []
        )
        const visibleText = transition === 'unmount' ? '' : wrapper.text()
        expect(visibleText.includes('profile.accountDeletionUnconfirmedHint')).toBe(
          transition === 'current' && action === 'delete'
        )
        expect(toastStoreState.success).not.toHaveBeenCalled()
        expect(authStoreState.logout).not.toHaveBeenCalled()
        if (transition !== 'unmount') wrapper.unmount()
      }
    )
  })

  it('reports a completed export and an accepted account deletion without logging out', async () => {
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

    expect(profileMocks.exportData).toHaveBeenCalledExactlyOnceWith({
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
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
