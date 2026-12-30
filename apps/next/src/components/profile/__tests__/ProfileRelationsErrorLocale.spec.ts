import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive, ref, toRefs } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import ProfileRelationsTab from '../ProfileRelationsTab.vue'

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
  authStore: { user: null as null | { id: string } },
  toastStore: { success: vi.fn(), error: vi.fn() },
  service: {
    getFollowers: vi.fn(),
    getFollowing: vi.fn(),
    getBlockedUsers: vi.fn(),
    getSummary: vi.fn(),
    followUser: vi.fn(),
    unfollowUser: vi.fn(),
    blockUser: vi.fn(),
    unblockUser: vi.fn(),
  },
}))

const pageSize = ref(20)

vi.mock('vue-router', () => ({ useRouter: () => mocks.router }))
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
      this.status = status
      this.code = code
      this.details = details
      this.messageKey = messageKey
    }
  },
}))
vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))
vi.mock('@/utils/avatarPresentation', () => ({
  getAvatarFallbackLabel: () => 'R',
  resolveAvatarSrc: () => '/synthetic-avatar.png',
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
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja'] as const
const modeCases = [
  { mode: 'followers', request: 'getFollowers', clientError: 'networkError', total: 7 },
  { mode: 'following', request: 'getFollowing', clientError: 'timeout', total: 11 },
  { mode: 'blocked', request: 'getBlockedUsers', clientError: 'serviceUnavailable', total: 13 },
] as const
const failureKinds = [
  'ordinary Error',
  'client-marked ApiError',
  'custom ApiError with whitespace',
  'unmarked key-like ApiError',
] as const
type RelationMode = (typeof modeCases)[number]['mode']
type RelationsRequest = (typeof modeCases)[number]['request']
const relationsPage = {
  items: [
    {
      id: 'relation-user-2',
      username: 'Synthetic relation user',
      avatar_url: null,
      bio: 'Synthetic relation biography',
      follower_count: 3,
      following_count: 4,
      created_at: '2026-04-01T00:00:00Z',
    },
  ],
  has_more: false,
  next_cursor: null,
}
const summary = { followers_count: 7, following_count: 11, blocked_count: 13 }

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  pageSize.value = 20
  mocks.authStore = reactive({ user: { id: 'viewer-1' } })
  transitionAuthSessionScope('viewer-1')
  mocks.router.push.mockResolvedValue(undefined)
  mocks.router.replace.mockResolvedValue(undefined)
  for (const { request } of modeCases) {
    mocks.service[request].mockResolvedValue(relationsPage)
  }
  mocks.service.getSummary.mockResolvedValue(summary)
  for (const mutation of [
    mocks.service.followUser,
    mocks.service.unfollowUser,
    mocks.service.blockUser,
    mocks.service.unblockUser,
  ]) {
    mutation.mockRejectedValue(new Error('Unexpected relation mutation'))
  }
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function mountRelations(mode: RelationMode) {
  const i18n = createI18n({
    legacy: false,
    locale: 'ja',
    fallbackLocale: 'en',
    messages: translations,
  })
  const wrapper = mount(ProfileRelationsTab, {
    props: { mode },
    attachTo: document.body,
    global: { plugins: [i18n] },
  })
  return { wrapper, i18n }
}

function expectReadCounts(request: RelationsRequest, count: number, summaryCount = 0) {
  for (const candidate of modeCases) {
    expect(mocks.service[candidate.request]).toHaveBeenCalledTimes(
      candidate.request === request ? count : 0
    )
  }
  expect(mocks.service.getSummary).toHaveBeenCalledTimes(summaryCount)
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

describe.each(modeCases)(
  'Profile $mode persistent error language',
  ({ mode, request, clientError, total }) => {
    it.each(failureKinds)(
      'retains %s across language changes and retries explicitly',
      async (kind) => {
        const customMessage =
          kind === 'custom ApiError with whitespace'
            ? '  Synthetic relation service explanation — 保留原文  '
            : 'error.networkError'
        const expectedDescription = (locale: keyof typeof translations) =>
          kind === 'ordinary Error'
            ? translations[locale].common.error
            : kind === 'client-marked ApiError'
              ? translations[locale].error[clientError]
              : customMessage
        const failure =
          kind === 'ordinary Error'
            ? new Error('Synthetic relation list read failure')
            : kind === 'client-marked ApiError'
              ? new ApiError(
                  ja.error[clientError],
                  clientError === 'timeout' ? 408 : clientError === 'networkError' ? 0 : 503,
                  undefined,
                  undefined,
                  `error.${clientError}`
                )
              : new ApiError(customMessage, 503)
        mocks.service[request].mockRejectedValueOnce(failure)
        const { wrapper, i18n } = mountRelations(mode)
        await flushPromises()

        const requestArguments = [
          { limit: 20, cursor: null },
          { signal: expect.any(AbortSignal), skipErrorToast: true },
        ] as const
        expect(mocks.service[request]).toHaveBeenCalledExactlyOnceWith(...requestArguments)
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
          expect(wrapper.find('.relations-list').exists()).toBe(false)
          expect(wrapper.find('.relations-skeleton').exists()).toBe(false)
          expectReadCounts(request, 1)
          expectNoSideEffects()
          expect.soft(description.element.textContent).toBe(expectedDescription(locale))
        }

        const relationsRetry = deferred<typeof relationsPage>()
        const summaryRetry = deferred<typeof summary>()
        mocks.service[request].mockReturnValueOnce(relationsRetry.promise)
        mocks.service.getSummary.mockReturnValueOnce(summaryRetry.promise)
        await retry.trigger('click')

        expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
        expect(wrapper.find('.relations-skeleton').exists()).toBe(true)
        expect(wrapper.find('.relations-list').exists()).toBe(false)
        expectReadCounts(request, 2)
        expectNoSideEffects()
        relationsRetry.resolve(relationsPage)
        await flushPromises()

        expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
        expect(wrapper.find('.relations-skeleton').exists()).toBe(false)
        expect(wrapper.findAll('.relation-card')).toHaveLength(1)
        expect(wrapper.get('.relation-name').text()).toBe(relationsPage.items[0]!.username)
        expect(wrapper.get('.relation-bio').text()).toBe(relationsPage.items[0]!.bio)
        expect(wrapper.get('.profile-tab-header__count').text()).toBe('1')
        expect(mocks.service.getSummary).toHaveBeenCalledExactlyOnceWith({
          signal: expect.any(AbortSignal),
          skipErrorToast: true,
        })
        summaryRetry.resolve(summary)
        await flushPromises()

        expect(wrapper.get('.profile-tab-header__title').text()).toBe(ja.profile.tabs[mode])
        expect(wrapper.get('.profile-tab-header__count').text()).toBe(String(total))
        const actions = wrapper.findAll<HTMLButtonElement>('.relation-actions button')
        expect(actions.map((action) => action.text())).toEqual([
          ja.profile.viewPublicProfile,
          ...(mode === 'following'
            ? [ja.profile.unfollowAction]
            : mode === 'blocked'
              ? [ja.profile.unblockAction]
              : []),
        ])
        expect(actions.every((action) => !action.element.disabled)).toBe(true)
        expect(mocks.service[request]).toHaveBeenLastCalledWith(...requestArguments)
        expectReadCounts(request, 2, 1)
        expectNoSideEffects()
      }
    )
  }
)
