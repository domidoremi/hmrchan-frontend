import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'
import { ApiError, handleTransportError } from '@/api/client/error-mapping'
import i18n from '@/i18n'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import ProfileSecurityPage from '@/views/ProfileSecurityPage.vue'

const mocks = vi.hoisted(() => ({
  profile: vi.fn<(config?: RequestConfig) => Promise<unknown>>(),
  summary: vi.fn<(days: number, config?: RequestConfig) => Promise<unknown>>(),
  sessions: vi.fn<() => Promise<void>>(),
  resetSessions: vi.fn(),
  revokeAllOthers: vi.fn(),
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
  toast: { error: vi.fn(), success: vi.fn() },
}))

const auth = reactive({
  user: { id: 'security-locale-user', identity_provider: 'local' },
  isLoggingOut: false,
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
  userService: { getProfile: mocks.profile },
  auditService: { getMySecuritySummary: mocks.summary },
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => auth,
  useToastStore: () => mocks.toast,
}))
vi.mock('@/stores/toast', () => ({ useToastStore: () => mocks.toast }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ hash: '', meta: {} }),
  useRouter: () => mocks.router,
}))
vi.mock('@/composables/useSessionManagement', async () => {
  const { ref } = await import('vue')
  return {
    useSessionManagement: () => ({
      sessions: ref([{ id: 'current-session', is_trusted: true }]),
      otherSessionsCount: ref(0),
      isLoading: ref(false),
      fetchFailed: ref(false),
      isRevoking: ref(false),
      fetchSessions: mocks.sessions,
      resetSessionState: mocks.resetSessions,
      revokeAllOthers: mocks.revokeAllOthers,
    }),
  }
})
vi.mock('@/utils/performance', () => ({ prefersReducedMotion: () => true }))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span aria-hidden="true" />' },
}))
vi.mock('@/components/profile/ProfileSubPageHeader.vue', () => ({
  default: {
    props: ['title', 'subtitle'],
    template:
      '<header class="security-header-stub"><h1>{{ title }}</h1><p>{{ subtitle }}</p><slot name="actions" /></header>',
  },
}))
vi.mock('@/components/profile/ProfileSecurityCredentialsSection.vue', () => ({
  default: { props: ['profile', 'authUser'], template: '<section />' },
}))
vi.mock('@/components/profile/ProfileSecurityMfaSection.vue', () => ({
  default: { template: '<section />' },
}))
vi.mock('@/components/profile/ProfileSecurityTab.vue', () => ({
  default: { props: ['showHeader'], template: '<section />' },
}))
vi.mock('@/components/profile/DeviceManagement.vue', () => ({
  default: { props: ['sessionManagement'], template: '<section />' },
}))

const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
type TestLocale = keyof typeof translations
type FailureKind = 'generic' | 'networkError' | 'timeout' | 'serviceUnavailable' | 'raw' | 'keyLike'
const failureKinds = [
  'generic',
  'networkError',
  'timeout',
  'serviceUnavailable',
  'raw',
  'keyLike',
] as const
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'en', 'zh-TW', 'zh-CN', 'ja'] as const
const rawMessage = '  Synthetic overview response — 保留原文  '
const keyLikeMessage = 'error.timeout'
const profile = {
  id: 'security-locale-user',
  username: 'locale-reader',
  full_name: 'Locale Reader',
  email: 'reader@example.invalid',
  bio: '',
  avatar_url: '',
  created_at: '2026-04-01T00:00:00Z',
  identity_provider: 'local',
}
const summary = {
  total_logins: 7,
  failed_logins: 2,
  new_devices: 1,
  security_events: 3,
  last_login: '2026-04-28T00:00:00Z',
}

async function createFailure(kind: FailureKind): Promise<Error> {
  if (kind === 'generic') return new Error('Synthetic overview read failure')
  if (kind === 'raw' || kind === 'keyLike') {
    return new ApiError(kind === 'raw' ? rawMessage : keyLikeMessage, 503)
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

function expectReadCounts(count: number) {
  expect(mocks.profile).toHaveBeenCalledTimes(count)
  for (const call of mocks.profile.mock.calls) {
    expect(call).toEqual([{ signal: expect.any(AbortSignal), skipErrorToast: true }])
  }
  expect(mocks.summary).toHaveBeenCalledTimes(count)
  for (const call of mocks.summary.mock.calls) {
    expect(call).toEqual([30, { signal: expect.any(AbortSignal), skipErrorToast: true }])
  }
  expect(mocks.sessions).toHaveBeenCalledTimes(count)
}

function expectNoSideEffects() {
  expect(mocks.toast.error).not.toHaveBeenCalled()
  expect(mocks.toast.success).not.toHaveBeenCalled()
  expect(mocks.router.push).not.toHaveBeenCalled()
  expect(mocks.router.replace).not.toHaveBeenCalled()
  expect(mocks.router.back).not.toHaveBeenCalled()
  expect(mocks.revokeAllOthers).not.toHaveBeenCalled()
}

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  i18n.global.locale.value = 'ja'
  auth.user = { id: 'security-locale-user', identity_provider: 'local' }
  auth.isLoggingOut = false
  mocks.profile.mockResolvedValue({ ...profile })
  mocks.summary.mockResolvedValue({ ...summary })
  mocks.sessions.mockResolvedValue(undefined)
})

describe.each(['profile', 'summary'] as const)(
  'Profile security %s persistent error language',
  (target) => {
    it.each(failureKinds)('keeps %s feedback current until explicit retry', async (kind) => {
      const failure = await createFailure(kind)
      expect(failure).toMatchObject(
        {
          generic: { message: 'Synthetic overview read failure' },
          networkError: { messageKey: 'error.networkError' },
          timeout: { messageKey: 'error.timeout' },
          serviceUnavailable: { messageKey: 'error.serviceUnavailable' },
          raw: { message: rawMessage, messageKey: undefined },
          keyLike: { message: keyLikeMessage, messageKey: undefined },
        }[kind]
      )
      mocks[target].mockRejectedValueOnce(failure)
      const wrapper = mount(ProfileSecurityPage, {
        attachTo: document.body,
        global: { plugins: [i18n] },
      })
      await flushPromises()

      const descriptionSelector =
        target === 'profile'
          ? '.state-indicator__description'
          : '.security-stat:nth-child(3) .security-stat__hint'
      const description = wrapper.get(descriptionSelector)
      const retry = wrapper.get<HTMLButtonElement>(
        target === 'profile' ? '.state-indicator__actions button' : '.security-header-stub button'
      )
      expect(description.element.textContent).toBe(expectedMessage(kind, 'ja'))
      expectReadCounts(1)
      const firstProfileSignal = mocks.profile.mock.calls[0]?.[0]?.signal
      const firstSummarySignal = mocks.summary.mock.calls[0]?.[1]?.signal
      expect(firstProfileSignal?.aborted).toBe(false)
      expect(firstSummarySignal?.aborted).toBe(false)
      retry.element.focus()
      expect(document.activeElement).toBe(retry.element)

      for (const locale of languageChanges) {
        i18n.global.locale.value = locale
        await nextTick()

        expect(wrapper.get(descriptionSelector).element).toBe(description.element)
        expect(
          wrapper.get<HTMLButtonElement>(
            target === 'profile'
              ? '.state-indicator__actions button'
              : '.security-header-stub button'
          ).element
        ).toBe(retry.element)
        expect(retry.text()).toBe(
          translations[locale].common[target === 'profile' ? 'retry' : 'refresh']
        )
        expect(retry.element.disabled).toBe(false)
        expect(document.activeElement).toBe(retry.element)
        expect(wrapper.findAll('.state-indicator__title').map((title) => title.text())).toEqual(
          target === 'profile' ? [translations[locale].common.error] : []
        )
        expect(wrapper.find('.security-command').exists()).toBe(target === 'summary')
        expect(wrapper.find('.state-indicator').exists()).toBe(target === 'profile')
        expect(
          wrapper.findAll('.security-command__headline h2').map((title) => title.text())
        ).toEqual(target === 'summary' ? [profile.full_name] : [])
        expectReadCounts(1)
        expectNoSideEffects()
        expect.soft(description.element.textContent).toBe(expectedMessage(kind, locale))
      }

      const expectedLastLogin = new Intl.DateTimeFormat('ja', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(summary.last_login))
      const retryProfile = Promise.withResolvers<typeof profile>()
      const retrySummary = Promise.withResolvers<typeof summary>()
      mocks.profile.mockReturnValueOnce(retryProfile.promise)
      mocks.summary.mockReturnValueOnce(retrySummary.promise)
      await retry.trigger('click')

      expect(wrapper.find('.state-indicator').exists()).toBe(false)
      expect(wrapper.find('.security-command--loading').exists()).toBe(target === 'profile')
      expect(wrapper.find('.security-command__headline').exists()).toBe(target === 'summary')
      expect(
        wrapper.findAll('.security-command__headline h2').map((title) => title.text())
      ).toEqual(target === 'summary' ? [profile.full_name] : [])
      expectReadCounts(2)
      expect(mocks.profile.mock.calls[1]?.[0]?.signal).not.toBe(firstProfileSignal)
      expect(mocks.summary.mock.calls[1]?.[1]?.signal).not.toBe(firstSummarySignal)
      expectNoSideEffects()
      retryProfile.resolve({ ...profile })
      await flushPromises()

      expect(wrapper.find('.state-indicator').exists()).toBe(false)
      expect(wrapper.find('.security-command--loading').exists()).toBe(false)
      expect(wrapper.get('.security-command__headline h2').text()).toBe(profile.full_name)
      expect(wrapper.get('.security-stat:nth-child(3) .security-stat__hint').text()).toBe(
        target === 'summary' ? '—' : expectedLastLogin
      )
      retrySummary.resolve({ ...summary })
      await flushPromises()

      expect(wrapper.get('.security-stat:nth-child(3) .security-stat__value').text()).toBe('2')
      expect(wrapper.get('.security-stat:nth-child(3) .security-stat__hint').text()).toBe(
        expectedLastLogin
      )
      expectReadCounts(2)
      expectNoSideEffects()
    })
  }
)
