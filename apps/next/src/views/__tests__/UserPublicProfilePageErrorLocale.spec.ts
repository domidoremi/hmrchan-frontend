import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive, toRefs } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import UserPublicProfilePage from '@/views/UserPublicProfilePage.vue'

const mocks = vi.hoisted(() => ({
  route: {
    name: 'user-public-profile',
    params: { id: 'user-2' },
    fullPath: '/users/user-2',
  },
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
  authStore: { user: null as null | { id: string }, isAuthenticated: false },
  toastStore: { success: vi.fn(), error: vi.fn() },
  service: {
    getUserProfile: vi.fn(),
    getRelation: vi.fn(),
    followUser: vi.fn(),
    unfollowUser: vi.fn(),
    blockUser: vi.fn(),
    unblockUser: vi.fn(),
  },
}))

vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
  useRouter: () => mocks.router,
}))
vi.mock('pinia', () => ({
  storeToRefs: <T extends object>(store: T) => toRefs(reactive(store)),
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.authStore,
  useToastStore: () => mocks.toastStore,
}))
vi.mock('@/api', () => ({
  userRelationsService: mocks.service,
  ApiError: class MockApiError extends Error {
    status: number
    code: string | undefined
    details: Record<string, unknown> | undefined
    messageKey: string | undefined

    constructor(
      message: string,
      status: number,
      code?: string,
      details?: Record<string, unknown>,
      messageKey?: string
    ) {
      super(message)
      this.name = 'ApiError'
      this.status = status
      this.code = code
      this.details = details
      this.messageKey = messageKey
    }
  },
}))
vi.mock('@/utils/avatarPresentation', () => ({
  getAvatarFallbackLabel: () => 'A',
  resolveAvatarSrc: () => '/avatar.png',
}))
vi.mock('@/components/ui/Avatar.vue', () => ({
  default: {
    props: ['src', 'alt'],
    template: '<img class="avatar-stub" :src="src" :alt="alt" />',
  },
}))
vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: { template: '<div class="skeleton-stub" />' },
}))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span aria-hidden="true" />' },
}))

const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'zh-TW', 'zh-CN', 'en', 'ja'] as const
const relation = {
  is_following: false,
  is_followed_by: false,
  is_blocking: false,
  is_blocked_by: false,
}
const publicProfile = {
  id: 'user-2',
  username: 'alice',
  avatar_url: null,
  bio: 'Public profile biography',
  follower_count: 3,
  following_count: 4,
  created_at: '2026-04-01T00:00:00Z',
  ...relation,
}
const failureCases = [
  { request: 'getUserProfile', kind: 'ordinary Error' },
  { request: 'getRelation', kind: 'ordinary Error' },
  { request: 'getUserProfile', kind: 'custom ApiError' },
  { request: 'getRelation', kind: 'custom ApiError' },
  {
    request: 'getUserProfile',
    kind: 'client-marked networkError ApiError',
    clientError: 'networkError',
    status: 0,
  },
  {
    request: 'getRelation',
    kind: 'client-marked timeout ApiError',
    clientError: 'timeout',
    status: 408,
  },
  {
    request: 'getUserProfile',
    kind: 'client-marked serviceUnavailable ApiError',
    clientError: 'serviceUnavailable',
    status: 503,
  },
  { request: 'getRelation', kind: 'unmarked key-like ApiError' },
] as const

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  mocks.route = reactive({
    name: 'user-public-profile',
    params: { id: 'user-2' },
    fullPath: '/users/user-2',
  })
  mocks.authStore = reactive({ user: { id: 'viewer-1' }, isAuthenticated: true })
  transitionAuthSessionScope('viewer-1')
  mocks.router.push.mockResolvedValue(undefined)
  mocks.router.replace.mockResolvedValue(undefined)
  mocks.service.getUserProfile.mockResolvedValue(publicProfile)
  mocks.service.getRelation.mockResolvedValue(relation)
  for (const mutation of [
    mocks.service.followUser,
    mocks.service.unfollowUser,
    mocks.service.blockUser,
    mocks.service.unblockUser,
  ]) {
    mutation.mockRejectedValue(new Error('Unexpected profile mutation'))
  }
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function mountPage() {
  const i18n = createI18n({
    legacy: false,
    locale: 'ja',
    fallbackLocale: 'en',
    messages: translations,
  })
  const wrapper = mount(UserPublicProfilePage, {
    attachTo: document.body,
    global: { plugins: [i18n] },
  })
  return { wrapper, i18n }
}

function expectReadCounts(count: number) {
  expect(mocks.service.getUserProfile).toHaveBeenCalledTimes(count)
  expect(mocks.service.getRelation).toHaveBeenCalledTimes(count)
}

function expectNoSideEffects() {
  expect(mocks.router.push).not.toHaveBeenCalled()
  expect(mocks.router.replace).not.toHaveBeenCalled()
  expect(mocks.router.back).not.toHaveBeenCalled()
  expect(mocks.toastStore.success).not.toHaveBeenCalled()
  expect(mocks.toastStore.error).not.toHaveBeenCalled()
  expect(mocks.service.followUser).not.toHaveBeenCalled()
  expect(mocks.service.unfollowUser).not.toHaveBeenCalled()
  expect(mocks.service.blockUser).not.toHaveBeenCalled()
  expect(mocks.service.unblockUser).not.toHaveBeenCalled()
}

describe('Public user profile persistent error language', () => {
  it.each(failureCases)(
    'retains $request failure from $kind across language changes and retries explicitly',
    async (failureCase) => {
      const { request, kind } = failureCase
      const customMessage = `  Custom ${request} response — 保留原文  `
      const keyLikeMessage = 'error.networkError'
      const clientError = 'clientError' in failureCase ? failureCase.clientError : null
      const expectedDescription = (locale: keyof typeof translations) => {
        if (clientError) return translations[locale].error[clientError]
        if (kind === 'custom ApiError') return customMessage
        if (kind === 'unmarked key-like ApiError') return keyLikeMessage
        return translations[locale].common.error
      }
      let failure: Error
      if ('clientError' in failureCase) {
        failure = new ApiError(
          ja.error[failureCase.clientError],
          failureCase.status,
          undefined,
          undefined,
          `error.${failureCase.clientError}`
        )
      } else if (kind === 'custom ApiError') {
        failure = new ApiError(customMessage, 503)
      } else if (kind === 'unmarked key-like ApiError') {
        failure = new ApiError(keyLikeMessage, 503)
      } else {
        failure = new Error('Temporary profile read failure')
      }
      mocks.service[request].mockRejectedValueOnce(failure)
      const { wrapper, i18n } = mountPage()
      await flushPromises()

      expect(mocks.service.getUserProfile).toHaveBeenCalledExactlyOnceWith('user-2', {
        skipErrorToast: true,
        signal: expect.any(AbortSignal),
      })
      expect(mocks.service.getRelation).toHaveBeenCalledExactlyOnceWith('user-2', {
        skipErrorToast: true,
        signal: expect.any(AbortSignal),
      })
      const error = wrapper.get('.state-indicator--error')
      const description = error.get('.state-indicator__description')
      const retry = error.get<HTMLButtonElement>('.state-indicator__actions button')
      expect(description.element.textContent).toBe(expectedDescription('ja'))
      retry.element.focus()
      expect(document.activeElement).toBe(retry.element)

      for (const locale of languageChanges) {
        i18n.global.locale.value = locale
        await nextTick()

        expect(wrapper.get('.state-indicator--error').element).toBe(error.element)
        expect(wrapper.get('.state-indicator__description').element).toBe(description.element)
        expect(wrapper.get('.state-indicator__actions button').element).toBe(retry.element)
        expect(wrapper.get('.state-indicator__title').text()).toBe(
          translations[locale].common.error
        )
        expect(retry.text()).toBe(translations[locale].common.retry)
        expect(retry.element.disabled).toBe(false)
        expect(document.activeElement).toBe(retry.element)
        expect(wrapper.find('.profile-name').exists()).toBe(false)
        expect(wrapper.find('.action-list').exists()).toBe(false)
        expectReadCounts(1)
        expectNoSideEffects()
        expect.soft(description.element.textContent).toBe(expectedDescription(locale))
      }

      const profileRetry = deferred<typeof publicProfile>()
      const relationRetry = deferred<typeof relation>()
      mocks.service.getUserProfile.mockReturnValueOnce(profileRetry.promise)
      mocks.service.getRelation.mockReturnValueOnce(relationRetry.promise)
      await retry.trigger('click')

      expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
      expect(wrapper.find('.profile-skeleton').exists()).toBe(true)
      expectReadCounts(2)
      expectNoSideEffects()
      profileRetry.resolve(publicProfile)
      await flushPromises()
      expect(wrapper.find('.profile-skeleton').exists()).toBe(true)
      expect(wrapper.find('.profile-name').exists()).toBe(false)
      relationRetry.resolve(relation)
      await flushPromises()

      expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
      expect(wrapper.find('.profile-skeleton').exists()).toBe(false)
      expect(wrapper.get('.profile-name').text()).toBe(publicProfile.username)
      expect(wrapper.get('.profile-bio').text()).toBe(publicProfile.bio)
      expect(wrapper.findAll('.stat-value').map((value) => value.text())).toEqual(['3', '4'])
      const actions = wrapper.findAll<HTMLButtonElement>('.action-list button')
      expect(actions.map((action) => action.text())).toEqual([
        ja.profile.followAction,
        ja.profile.blockAction,
      ])
      expect(actions.every((action) => !action.element.disabled)).toBe(true)
      expect(mocks.service.getUserProfile).toHaveBeenLastCalledWith('user-2', {
        skipErrorToast: true,
        signal: expect.any(AbortSignal),
      })
      expect(mocks.service.getRelation).toHaveBeenLastCalledWith('user-2', {
        skipErrorToast: true,
        signal: expect.any(AbortSignal),
      })
      expectReadCounts(2)
      expectNoSideEffects()
    }
  )
})
