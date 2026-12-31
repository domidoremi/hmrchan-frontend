import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { ApiError, handleTransportError } from '@/api/client/error-mapping'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import ProfileSettingsPage from '@/views/ProfileSettingsPage.vue'

const mocks = vi.hoisted(() => ({
  profile: vi.fn(),
  deletionStatus: vi.fn(),
  dataSummary: vi.fn(),
  routerPush: vi.fn(),
  logout: vi.fn(),
  fetchCurrentUser: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

const auth = reactive({
  user: { id: 'settings-locale-user', identity_provider: 'local' },
  isLoggingOut: false,
  logout: mocks.logout,
  fetchCurrentUser: mocks.fetchCurrentUser,
})

vi.mock('@/i18n', async () => {
  const { createI18n } = await import('vue-i18n')
  return {
    default: createI18n({
      legacy: false,
      locale: 'ja',
      fallbackLocale: 'en',
      messages: {
        en: (await import('@/i18n/locales/en.json')).default,
        ja: (await import('@/i18n/locales/ja.json')).default,
        'zh-CN': (await import('@/i18n/locales/zh-CN.json')).default,
        'zh-TW': (await import('@/i18n/locales/zh-TW.json')).default,
      },
    }),
  }
})
vi.mock('@/api', async () => ({
  ApiError: (await import('@/api/client/error-mapping')).ApiError,
  normalizeAvatarUrl: (url?: string | null) => url ?? '',
  userService: {
    getProfile: mocks.profile,
    getDeletionStatus: mocks.deletionStatus,
    getDataSummary: mocks.dataSummary,
  },
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => auth,
  useToastStore: () => ({ error: mocks.toastError, success: mocks.toastSuccess }),
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ hash: '', meta: {} }),
  useRouter: () => ({
    push: mocks.routerPush,
    beforeResolve: vi.fn(() => vi.fn()),
  }),
}))
vi.mock('@/composables/useUserAvatar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/composables/useUserAvatar')>()),
  refreshAvatarCache: vi.fn(),
}))
vi.mock('@/api/verificationBridge', () => ({ isVerificationCancelledError: () => false }))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span />' },
}))
vi.mock('@/components/profile/ProfileSubPageHeader.vue', () => ({
  default: {
    props: ['title', 'subtitle'],
    template: '<header><h1>{{ title }}</h1><p>{{ subtitle }}</p><slot name="actions" /></header>',
  },
}))
vi.mock('@/components/layout/SettingsToggleList.vue', () => ({
  default: { template: '<div />' },
}))
vi.mock('@/features/journal/JournalDisplaySettings.vue', () => ({
  default: { template: '<div />' },
}))
vi.mock('@/components/ui/SketchDropUploader.vue', () => ({
  default: { template: '<div />' },
}))
vi.mock('@/components/ui/Dialog.vue', () => ({ default: { template: '<div />' } }))

const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
type TestLocale = keyof typeof translations
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'en'] as const
const rawMessage = '  Profile information is temporarily unavailable.  '
const keyLikeMessage = '  error.timeout  '
const baseProfile = {
  id: 'settings-locale-user',
  username: 'locale-reader',
  full_name: 'Locale Reader',
  email: 'reader@example.invalid',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  avatar_url: '',
  identity_provider: 'local',
}

type FailureKind = 'generic' | 'networkError' | 'timeout' | 'serviceUnavailable' | 'raw' | 'keyLike'

async function createFailure(kind: FailureKind): Promise<Error> {
  if (kind === 'generic') return new Error('Unexpected profile response')
  if (kind === 'raw' || kind === 'keyLike') {
    return new ApiError(kind === 'raw' ? rawMessage : keyLikeMessage, 400)
  }
  const cause =
    kind === 'timeout'
      ? Object.assign(new Error('Request timed out'), { name: 'AbortError' })
      : kind === 'serviceUnavailable'
        ? new TypeError('Failed to fetch')
        : new Error('Response body interrupted')
  try {
    await handleTransportError(cause, true)
  } catch (error) {
    if (error instanceof ApiError) return error
    throw error
  }
  throw new Error('Expected a client transport error')
}

function expectedMessage(kind: FailureKind, locale: TestLocale): string {
  if (kind === 'raw') return rawMessage
  if (kind === 'keyLike') return keyLikeMessage
  return kind === 'generic' ? translations[locale].common.error : translations[locale].error[kind]
}

enableAutoUnmount(afterEach)
beforeEach(() => {
  i18n.global.locale.value = 'ja'
  vi.clearAllMocks()
  auth.user = { id: 'settings-locale-user', identity_provider: 'local' }
  transitionAuthSessionScope(auth.user.id)
  auth.isLoggingOut = false
  mocks.profile.mockReset().mockResolvedValue({ ...baseProfile })
  mocks.deletionStatus.mockReset().mockResolvedValue({ is_deleted: false, can_restore: false })
  mocks.dataSummary.mockReset().mockResolvedValue({ data_counts: {} })
})

describe('ProfileSettingsPage persistent error language', () => {
  it.each(['generic', 'networkError', 'timeout', 'serviceUnavailable', 'raw', 'keyLike'] as const)(
    'keeps %s feedback current without refetching and supports explicit retry',
    async (kind) => {
      const failure = await createFailure(kind)
      expect(failure).toMatchObject(
        {
          generic: { message: 'Unexpected profile response' },
          networkError: { messageKey: 'error.networkError' },
          timeout: { messageKey: 'error.timeout' },
          serviceUnavailable: { messageKey: 'error.serviceUnavailable' },
          raw: { message: rawMessage },
          keyLike: { message: keyLikeMessage },
        }[kind]
      )
      mocks.profile.mockRejectedValueOnce(failure)
      const wrapper = mount(ProfileSettingsPage, {
        attachTo: document.body,
        global: { plugins: [i18n] },
      })
      await flushPromises()

      const description = wrapper.get('.state-indicator__description')
      const retry = wrapper.get<HTMLButtonElement>('.state-indicator__actions button')
      expect(description.element.textContent).toBe(expectedMessage(kind, 'ja'))
      expect(mocks.profile).toHaveBeenCalledOnce()
      const firstConfig = mocks.profile.mock.calls[0]?.[0]
      expect(firstConfig).toMatchObject({ signal: expect.any(AbortSignal), skipErrorToast: true })
      expect(firstConfig.signal.aborted).toBe(false)
      retry.element.focus()

      for (const locale of languageChanges) {
        i18n.global.locale.value = locale
        await nextTick()
        expect(wrapper.get('.state-indicator__description').element).toBe(description.element)
        expect.soft(description.element.textContent).toBe(expectedMessage(kind, locale))
        expect(wrapper.get('.state-indicator__actions button').element).toBe(retry.element)
        expect(retry.text()).toBe(translations[locale].common.retry)
        expect(document.activeElement).toBe(retry.element)
        expect(mocks.profile).toHaveBeenCalledOnce()
        expect(mocks.deletionStatus).toHaveBeenCalledOnce()
        expect(mocks.dataSummary).toHaveBeenCalledOnce()
        expect(mocks.toastError).not.toHaveBeenCalled()
        expect(mocks.toastSuccess).not.toHaveBeenCalled()
        expect(mocks.routerPush).not.toHaveBeenCalled()
        expect(mocks.logout).not.toHaveBeenCalled()
        expect(mocks.fetchCurrentUser).not.toHaveBeenCalled()
      }

      let resolveRetry: ((value: typeof baseProfile) => void) | undefined
      mocks.profile.mockImplementationOnce(
        () =>
          new Promise<typeof baseProfile>((resolve) => {
            resolveRetry = resolve
          })
      )
      await retry.trigger('click')
      expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
      expect(wrapper.find('.settings-skeleton').exists()).toBe(true)
      expect(mocks.profile).toHaveBeenCalledTimes(2)
      expect(mocks.profile.mock.calls[1]?.[0]).toMatchObject({
        signal: expect.any(AbortSignal),
        skipErrorToast: true,
      })
      expect(mocks.profile.mock.calls[1]?.[0].signal).not.toBe(firstConfig.signal)
      if (!resolveRetry) throw new Error('Retry did not start a profile request')
      resolveRetry({ ...baseProfile })
      await flushPromises()
      expect(wrapper.find('.settings-skeleton').exists()).toBe(false)
      expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
      expect(wrapper.get('.settings-overview__title').text()).toBe('Locale Reader')
      expect(mocks.deletionStatus).toHaveBeenCalledOnce()
      expect(mocks.dataSummary).toHaveBeenCalledOnce()
      expect(mocks.toastError).not.toHaveBeenCalled()
      expect(mocks.toastSuccess).not.toHaveBeenCalled()
      expect(mocks.routerPush).not.toHaveBeenCalled()
    }
  )
})
