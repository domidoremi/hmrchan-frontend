import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive, ref, type Component } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'
import { ApiError } from '@/api/client/error-mapping'
import type { commentService } from '@/api/commentService'
import type { historyService } from '@/api/historyService'
import type { reportService } from '@/api/reportService'
import i18n from '@/i18n'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import ProfileCommentFavoritesTab from '../ProfileCommentFavoritesTab.vue'
import ProfileCommentsTab from '../ProfileCommentsTab.vue'
import ProfileHistoryTab from '../ProfileHistoryTab.vue'
import ProfileLikesTab from '../ProfileLikesTab.vue'
import ProfileReportsTab from '../ProfileReportsTab.vue'

const mocks = vi.hoisted(() => ({
  service: {
    getBrowsingHistory: vi.fn<typeof historyService.getBrowsingHistory>(),
    getMyLikes: vi.fn<typeof historyService.getMyLikes>(),
    getMyComments: vi.fn<typeof historyService.getMyComments>(),
    getMyCommentFavorites: vi.fn<typeof historyService.getMyCommentFavorites>(),
    getMyReports: vi.fn<typeof reportService.getMyReports>(),
    getStats: vi.fn<typeof historyService.getStats>(),
    getSummary: vi.fn<typeof historyService.getSummary>(),
    getReportsSummary: vi.fn<typeof reportService.getSummary>(),
    clearBrowsingHistory: vi.fn<typeof historyService.clearBrowsingHistory>(),
  },
  unlike: vi.fn<(id: string, config?: RequestConfig) => Promise<void>>(),
  deleteComment: vi.fn<typeof commentService.deleteComment>(),
  unfavorite: vi.fn<typeof commentService.unfavoriteComment>(),
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
  toast: { error: vi.fn(), success: vi.fn() },
  cachePreview: vi.fn(),
}))

const auth = reactive({ user: { id: 'profile-list-locale-user' } })
const pageSize = ref(20)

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
  historyService: mocks.service,
  reportService: {
    getMyReports: mocks.service.getMyReports,
    getSummary: mocks.service.getReportsSummary,
  },
  commentService: {
    unlikeComment: mocks.unlike,
    deleteComment: mocks.deleteComment,
    unfavoriteComment: mocks.unfavorite,
  },
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => auth,
  useToastStore: () => mocks.toast,
}))
vi.mock('vue-router', () => ({ useRouter: () => mocks.router }))
vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))
vi.mock('@/utils/thumbnailPresentation', () => ({
  cachePostThumbnailPreview: mocks.cachePreview,
}))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span aria-hidden="true" />' },
}))
vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: { template: '<div class="skeleton-stub" />' },
}))
vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: { template: '<div class="load-more-stub" />' },
}))
vi.mock('@/components/ui/ConfirmDialog.vue', () => ({
  __esModule: true,
  default: { props: ['isOpen'], template: '<div v-if="isOpen" class="confirm-dialog-stub" />' },
}))
vi.mock('@/components/profile/ProfilePostPreviewCard.vue', () => ({
  default: { template: '<article class="preview-card-stub" />' },
}))

const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'en', 'zh-TW', 'zh-CN', 'ja'] as const
const rawMessage = '  Synthetic profile list explanation — 保留原文  '
const keyLikeMessage = 'common.error'
const emptyPage = { items: [], next_cursor: null, has_more: false }
const tabCases = [
  {
    tab: 'history',
    component: ProfileHistoryTab,
    request: 'getBrowsingHistory',
    params: { limit: 20, cursor: null, include_preview: true },
    summary: 'getStats',
    loading: '.history-skeleton',
    list: '.history-groups',
    emptyKey: 'noHistory',
  },
  {
    tab: 'likes',
    component: ProfileLikesTab,
    request: 'getMyLikes',
    params: { limit: 20, cursor: null },
    summary: 'getSummary',
    loading: '.loading-skeleton',
    list: '.timeline',
    emptyKey: 'noLikes',
  },
  {
    tab: 'comments',
    component: ProfileCommentsTab,
    request: 'getMyComments',
    params: { limit: 20, cursor: null },
    summary: 'getSummary',
    loading: '.skeleton-timeline',
    list: '.timeline',
    emptyKey: 'noComments',
  },
  {
    tab: 'comment favorites',
    component: ProfileCommentFavoritesTab,
    request: 'getMyCommentFavorites',
    params: { limit: 20, cursor: null },
    summary: 'getSummary',
    loading: '.loading-skeleton',
    list: '.timeline',
    emptyKey: 'noCommentFavorites',
  },
  {
    tab: 'reports',
    component: ProfileReportsTab,
    request: 'getMyReports',
    params: { limit: 20, cursor: null },
    summary: 'getReportsSummary',
    loading: '.reports-skeleton',
    list: '.reports-list',
    emptyKey: 'noReports',
  },
] as const
const failureCases = [
  { kind: 'ordinary Error', failure: new Error('Synthetic profile list failure'), raw: null },
  { kind: 'raw ApiError with whitespace', failure: new ApiError(rawMessage, 400), raw: rawMessage },
  {
    kind: 'unmarked key-like ApiError',
    failure: new ApiError(keyLikeMessage, 400),
    raw: keyLikeMessage,
  },
  {
    kind: 'ApiError with an explicit messageKey',
    failure: new ApiError(ja.error.networkError, 0, undefined, undefined, 'error.networkError'),
    raw: ja.error.networkError,
  },
] as const

type ListRequest = (typeof tabCases)[number]['request']

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  i18n.global.locale.value = 'ja'
  pageSize.value = 20
  auth.user = { id: 'profile-list-locale-user' }
  transitionAuthSessionScope(auth.user.id)
  mocks.service.getBrowsingHistory.mockResolvedValue(emptyPage)
  mocks.service.getMyLikes.mockResolvedValue(emptyPage)
  mocks.service.getMyComments.mockResolvedValue(emptyPage)
  mocks.service.getMyCommentFavorites.mockResolvedValue(emptyPage)
  mocks.service.getMyReports.mockResolvedValue(emptyPage)
  mocks.service.getStats.mockResolvedValue({
    browsing_history_count: 0,
    search_history_count: 0,
    top_searches: [],
    recent_browsing_trend: [],
  })
  mocks.service.getSummary.mockResolvedValue({
    likes_count: 0,
    comments_count: 0,
    comment_favorites_count: 0,
  })
  mocks.service.getReportsSummary.mockResolvedValue({ reports_count: 0 })
})

function mountList(component: Component) {
  return mount(component, {
    props: { showHeader: false },
    attachTo: document.body,
    global: { plugins: [i18n] },
  })
}

function expectReadCounts(request: ListRequest, listCount: number, summaryCount = 0) {
  for (const candidate of tabCases) {
    expect(mocks.service[candidate.request]).toHaveBeenCalledTimes(
      candidate.request === request ? listCount : 0
    )
    for (const call of mocks.service[candidate.request].mock.calls) {
      expect(call).toEqual([
        candidate.params,
        { signal: expect.any(AbortSignal), skipErrorToast: true },
      ])
    }
  }
  const targetSummary = tabCases.find((candidate) => candidate.request === request)?.summary
  for (const summary of new Set(tabCases.map((candidate) => candidate.summary))) {
    expect(mocks.service[summary]).toHaveBeenCalledTimes(
      summary === targetSummary ? summaryCount : 0
    )
    for (const call of mocks.service[summary].mock.calls) {
      expect(call).toEqual([{ signal: expect.any(AbortSignal), skipErrorToast: true }])
    }
  }
}

function expectNoSideEffects() {
  expect(mocks.router.push).not.toHaveBeenCalled()
  expect(mocks.router.replace).not.toHaveBeenCalled()
  expect(mocks.router.back).not.toHaveBeenCalled()
  expect(mocks.toast.error).not.toHaveBeenCalled()
  expect(mocks.toast.success).not.toHaveBeenCalled()
  expect(mocks.service.clearBrowsingHistory).not.toHaveBeenCalled()
  expect(mocks.unlike).not.toHaveBeenCalled()
  expect(mocks.deleteComment).not.toHaveBeenCalled()
  expect(mocks.unfavorite).not.toHaveBeenCalled()
  expect(mocks.cachePreview).not.toHaveBeenCalled()
}

describe.each(tabCases)(
  'Profile $tab persistent list error language',
  ({ component, request, loading, list, emptyKey }) => {
    it.each(failureCases)(
      'retains $kind across language changes and recovers only on explicit retry',
      async ({ failure, raw }) => {
        mocks.service[request].mockRejectedValueOnce(failure)
        const wrapper = mountList(component)
        await flushPromises()

        const indicator = wrapper.get('.state-indicator--error')
        const title = indicator.get('.state-indicator__title')
        const description = indicator.get('.state-indicator__description')
        const retry = indicator.get<HTMLButtonElement>('.state-indicator__actions button')
        expect(title.text()).toBe(ja.common.error)
        expect(description.element.textContent).toBe(raw ?? ja.common.error)
        expect(retry.text()).toBe(ja.common.retry)
        expectReadCounts(request, 1)
        expectNoSideEffects()
        const firstSignal = mocks.service[request].mock.calls[0]?.[1]?.signal
        expect(firstSignal?.aborted).toBe(false)
        retry.element.focus()
        expect(document.activeElement).toBe(retry.element)

        for (const locale of languageChanges) {
          i18n.global.locale.value = locale
          await nextTick()

          expect(wrapper.get('.state-indicator--error').element).toBe(indicator.element)
          expect(indicator.get('.state-indicator__title').element).toBe(title.element)
          expect(indicator.get('.state-indicator__description').element).toBe(description.element)
          expect(indicator.get('.state-indicator__actions button').element).toBe(retry.element)
          expect(title.text()).toBe(translations[locale].common.error)
          expect(retry.text()).toBe(translations[locale].common.retry)
          expect(retry.element.disabled).toBe(false)
          expect(document.activeElement).toBe(retry.element)
          expect(wrapper.find(loading).exists()).toBe(false)
          expect(wrapper.find(list).exists()).toBe(false)
          expect(wrapper.find('.state-indicator--empty').exists()).toBe(false)
          expect(wrapper.find('.load-more-stub').exists()).toBe(false)
          expect(firstSignal?.aborted).toBe(false)
          expectReadCounts(request, 1)
          expectNoSideEffects()
          expect
            .soft(description.element.textContent)
            .toBe(
              component === ProfileReportsTab && failure instanceof ApiError && failure.messageKey
                ? translations[locale].error.networkError
                : (raw ?? translations[locale].common.error)
            )
        }

        const pendingRetry = Promise.withResolvers<typeof emptyPage>()
        mocks.service[request].mockReturnValueOnce(pendingRetry.promise)
        await retry.trigger('click')
        await flushPromises()

        expect(wrapper.find('.state-indicator').exists()).toBe(false)
        expect(wrapper.find(loading).exists()).toBe(true)
        expect(wrapper.find(list).exists()).toBe(false)
        expectReadCounts(request, 2)
        const retrySignal = mocks.service[request].mock.calls[1]?.[1]?.signal
        expect(retrySignal).not.toBe(firstSignal)
        expect(retrySignal?.aborted).toBe(false)
        expectNoSideEffects()
        pendingRetry.resolve(emptyPage)
        await flushPromises()

        expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
        expect(wrapper.find(loading).exists()).toBe(false)
        expect(wrapper.find(list).exists()).toBe(false)
        const empty = wrapper.get('.state-indicator--empty')
        expect(empty.get('.state-indicator__title').text()).toBe(ja.common.noResults)
        expect(empty.get('.state-indicator__description').text()).toBe(ja.profile[emptyKey])
        expect(empty.find('.state-indicator__actions').exists()).toBe(false)
        expect(wrapper.find('.load-more-stub').exists()).toBe(false)
        expectReadCounts(request, 2, 1)
        expectNoSideEffects()
      }
    )

    it('keeps an empty ApiError message on the existing empty-state path without a fallback', async () => {
      mocks.service[request].mockRejectedValueOnce(new ApiError('', 400))
      const wrapper = mountList(component)
      await flushPromises()

      const empty = wrapper.get('.state-indicator--empty')
      const title = empty.get('.state-indicator__title')
      const description = empty.get('.state-indicator__description')
      for (const locale of languageChanges) {
        i18n.global.locale.value = locale
        await nextTick()

        expect(wrapper.get('.state-indicator--empty').element).toBe(empty.element)
        expect(empty.get('.state-indicator__title').element).toBe(title.element)
        expect(empty.get('.state-indicator__description').element).toBe(description.element)
        expect(title.text()).toBe(translations[locale].common.noResults)
        expect(description.text()).toBe(translations[locale].profile[emptyKey])
        expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
        expect(wrapper.find('.state-indicator__actions').exists()).toBe(false)
        expect(wrapper.find(loading).exists()).toBe(false)
        expect(wrapper.find(list).exists()).toBe(false)
        expect(wrapper.find('.load-more-stub').exists()).toBe(false)
        expectReadCounts(request, 1)
        expectNoSideEffects()
      }
    })
  }
)
