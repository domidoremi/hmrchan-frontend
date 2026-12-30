import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { nextTick, reactive } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'
import { ApiError } from '@/api/client/error-mapping'
import type { Discussion } from '@/api/discussionService'
import { getFallbackDiscussionById } from '@/fallbacks/communityFallback'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { useDiscussionsStore } from '@/stores/discussions'
import DiscussionDetailPage from '@/views/DiscussionDetailPage.vue'

const mocks = vi.hoisted(() => ({
  route: { params: { id: 'locale-regression-discussion' } },
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), beforeResolve: vi.fn(() => vi.fn()) },
  ensureAuthInitialized: vi.fn<() => Promise<void>>(),
  toastStore: { success: vi.fn(), error: vi.fn() },
  service: {
    get: vi.fn<(id: string, config?: RequestConfig) => Promise<Discussion>>(),
    delete: vi.fn<(id: string) => Promise<void>>(),
  },
  cacheRead: vi.fn(),
  cacheWrite: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
  useRouter: () => mocks.router,
}))
vi.mock('@/stores', async () => {
  const { defineStore } = await import('pinia')
  const { useDiscussionsStore } = await import('@/stores/discussions')
  const useAuthStore = defineStore('discussion-error-locale-auth', {
    state: () => ({
      user: { id: 'viewer-1', is_admin: false, roles: [] as string[] },
      isAuthenticated: true,
    }),
    actions: { ensureAuthInitialized: () => mocks.ensureAuthInitialized() },
  })
  return { useAuthStore, useDiscussionsStore, useToastStore: () => mocks.toastStore }
})
vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@/api/client/error-mapping')
  return { ApiError }
})
vi.mock('@/api', async () => {
  const { ApiError } = await import('@/api/client/error-mapping')
  return { ApiError, discussionService: mocks.service }
})
vi.mock('@/api/discussionService', () => ({ discussionService: mocks.service }))
vi.mock('@/utils/cache', () => ({
  getPublicSnapshot: mocks.cacheRead,
  setPublicSnapshot: mocks.cacheWrite,
}))
vi.mock('@/utils/avatarPresentation', () => ({
  getAvatarFallbackLabel: () => 'A',
  resolveAvatarSrc: () => '/avatar.png',
}))
vi.mock('@/utils/date', () => ({ formatRelativeTime: () => 'Synthetic relative time' }))
vi.mock('@/components/ui/Avatar.vue', () => ({
  default: { props: ['src', 'alt'], template: '<img :src="src" :alt="alt" />' },
}))
vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: { template: '<div class="skeleton-stub" />' },
}))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span aria-hidden="true" />' },
}))
vi.mock('@/components/community/DiscussionCommentList.vue', () => ({
  default: {
    props: ['discussionId', 'discussionAuthorId'],
    template: '<div class="discussion-comments-stub" :data-discussion-id="discussionId" />',
  },
}))
vi.mock('@/components/community/ReferencedPostPreview.vue', () => ({
  default: { template: '<div class="referenced-post-stub" />' },
}))
vi.mock('@/components/ui/ConfirmDialog.vue', () => ({
  default: {
    props: ['isOpen', 'loading'],
    emits: ['confirm', 'update:isOpen'],
    template: '<div v-if="isOpen" class="confirm-dialog-stub" />',
  },
}))

const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja'] as const
const discussionId = 'locale-regression-discussion'
const snapshotScope = 'community/discussion'
const recoveredDiscussion: Discussion = {
  id: discussionId,
  title: 'Recovered discussion title',
  content: 'Synthetic discussion body',
  category: 'general',
  author: { id: 'author-1', username: 'alice' },
  tags: [],
  view_count: 3,
  likes_count: 2,
  comments_count: 1,
  created_at: '2026-04-14T00:00:00Z',
}
const failures = [
  {
    kind: 'ordinary Error',
    failure: new Error('Synthetic discussion read failure'),
    cacheReads: 0,
  },
  {
    kind: '503 cache miss',
    failure: new ApiError(
      ja.error.serviceUnavailable,
      503,
      undefined,
      undefined,
      'error.serviceUnavailable'
    ),
    cacheReads: 1,
  },
] as const

let pinia: Pinia
let mountedPage: VueWrapper | undefined
beforeEach(() => {
  vi.resetAllMocks()
  pinia = createPinia()
  setActivePinia(pinia)
  mocks.route = reactive({ params: { id: discussionId } })
  mocks.ensureAuthInitialized.mockResolvedValue(undefined)
  mocks.router.push.mockResolvedValue(undefined)
  mocks.router.replace.mockResolvedValue(undefined)
  mocks.service.delete.mockRejectedValue(new Error('Unexpected discussion deletion'))
  mocks.cacheRead.mockResolvedValue(null)
  mocks.cacheWrite.mockResolvedValue(undefined)
})
afterEach(() => {
  mountedPage?.unmount()
  mountedPage = undefined
  disposePinia(pinia)
})

function mountPage() {
  expect(getFallbackDiscussionById(discussionId)).toBeNull()
  const i18n = createI18n({
    legacy: false,
    locale: 'ja',
    fallbackLocale: 'en',
    messages: translations,
  })
  const store = useDiscussionsStore(pinia)
  const wrapper = mount(DiscussionDetailPage, {
    attachTo: document.body,
    global: { plugins: [pinia, i18n] },
  })
  mountedPage = wrapper
  return { wrapper, i18n, store }
}

function expectReadCounts(count: number, cacheReads: number) {
  expect(mocks.service.get).toHaveBeenCalledTimes(count)
  for (const call of mocks.service.get.mock.calls) {
    expect(call).toEqual([discussionId, { signal: expect.any(AbortSignal), skipErrorToast: true }])
  }
  expect(mocks.ensureAuthInitialized).toHaveBeenCalledTimes(count)
  expect(mocks.cacheRead).toHaveBeenCalledTimes(cacheReads)
  if (cacheReads > 0) {
    expect(mocks.cacheRead).toHaveBeenCalledExactlyOnceWith(snapshotScope, { id: discussionId })
  }
}

function expectNoSideEffects() {
  expect(mocks.toastStore.success).not.toHaveBeenCalled()
  expect(mocks.toastStore.error).not.toHaveBeenCalled()
  expect(mocks.router.push).not.toHaveBeenCalled()
  expect(mocks.router.replace).not.toHaveBeenCalled()
  expect(mocks.router.back).not.toHaveBeenCalled()
  expect(mocks.service.delete).not.toHaveBeenCalled()
}

describe('Discussion detail session changes with the real store', () => {
  it.each(['loaded', 'pending'])(
    'reloads a %s discussion after a same-account reset',
    async (stage) => {
      const previous = Promise.withResolvers<Discussion>()
      const current = Promise.withResolvers<Discussion>()
      mocks.service.get.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
      const { wrapper, store } = mountPage()
      if (stage === 'loaded') previous.resolve(recoveredDiscussion)
      await flushPromises()
      expect(wrapper.find('.discussion-title').exists()).toBe(stage === 'loaded')
      const signal = mocks.service.get.mock.calls[0]?.[1]?.signal

      resetPrivateSessionState()
      await flushPromises()
      expectReadCounts(2, 0)
      expect(signal?.aborted).toBe(true)
      expect(wrapper.find('.discussion-skeleton').exists()).toBe(true)
      expect(wrapper.find('.discussion-comments-stub').exists()).toBe(false)

      current.resolve({ ...recoveredDiscussion, title: 'Fresh discussion' })
      await flushPromises()
      if (stage === 'pending') previous.resolve(recoveredDiscussion)
      await flushPromises()
      expect(store.currentDiscussion?.title).toBe('Fresh discussion')
      expect(wrapper.get('.discussion-title').text()).toBe('Fresh discussion')
      expect(wrapper.find('.discussion-comments-stub').exists()).toBe(true)
      expectNoSideEffects()
    }
  )
})

describe('Discussion detail persistent error language with the real store', () => {
  it.each(failures)(
    'retains $kind across language changes and retries explicitly',
    async ({ failure, cacheReads }) => {
      mocks.service.get.mockRejectedValueOnce(failure)
      const { wrapper, i18n, store } = mountPage()
      await flushPromises()

      expect(store.currentDiscussion).toBeNull()
      expect(store.source).toBe('live')
      expect(store.error).toBe('community.error.fetchFailed')
      expectReadCounts(1, cacheReads)
      expect(mocks.cacheWrite).not.toHaveBeenCalled()
      const initialSignal = mocks.service.get.mock.calls[0]?.[1]?.signal
      expect(initialSignal?.aborted).toBe(false)
      const indicator = wrapper.get('.state-indicator--error')
      const description = indicator.get('.state-indicator__description')
      const retry = indicator.get<HTMLButtonElement>('.state-indicator__actions button')
      expect(description.element.textContent).toBe(ja.community.error.fetchFailed)
      retry.element.focus()
      expect(document.activeElement).toBe(retry.element)

      for (const locale of languageChanges) {
        i18n.global.locale.value = locale
        await nextTick()

        expect(wrapper.get('.state-indicator--error').element).toBe(indicator.element)
        expect(wrapper.get('.state-indicator__description').element).toBe(description.element)
        expect(wrapper.get('.state-indicator__actions button').element).toBe(retry.element)
        expect(indicator.get('.state-indicator__title').text()).toBe(
          translations[locale].common.error
        )
        expect(retry.text()).toBe(translations[locale].common.retry)
        expect(retry.element.disabled).toBe(false)
        expect(document.activeElement).toBe(retry.element)
        expect(wrapper.find('.discussion-skeleton').exists()).toBe(false)
        expect(wrapper.find('.discussion-title').exists()).toBe(false)
        expect(wrapper.find('.discussion-comments-stub').exists()).toBe(false)
        expect(store.error).toBe('community.error.fetchFailed')
        expect(initialSignal?.aborted).toBe(false)
        expectReadCounts(1, cacheReads)
        expect(mocks.cacheWrite).not.toHaveBeenCalled()
        expectNoSideEffects()
        expect
          .soft(description.element.textContent)
          .toBe(translations[locale].community.error.fetchFailed)
      }

      const retryRequest = Promise.withResolvers<Discussion>()
      mocks.service.get.mockReturnValueOnce(retryRequest.promise)
      await retry.trigger('click')
      await flushPromises()

      expect(wrapper.find('.state-indicator').exists()).toBe(false)
      const skeleton = wrapper.get('.discussion-skeleton')
      expect(skeleton.attributes('role')).toBe('status')
      expect(skeleton.attributes('aria-busy')).toBe('true')
      expect(skeleton.attributes('aria-label')).toBe(ja.common.loading)
      expect(document.activeElement).toBe(skeleton.element)
      expectReadCounts(2, cacheReads)
      const retrySignal = mocks.service.get.mock.calls[1]?.[1]?.signal
      expect(retrySignal).not.toBe(initialSignal)
      expect(retrySignal?.aborted).toBe(false)
      expect(initialSignal?.aborted).toBe(true)
      expect(mocks.cacheWrite).not.toHaveBeenCalled()
      expectNoSideEffects()

      retryRequest.resolve(recoveredDiscussion)
      await flushPromises()

      expect(wrapper.find('.state-indicator').exists()).toBe(false)
      expect(wrapper.find('.discussion-skeleton').exists()).toBe(false)
      const title = wrapper.get('.discussion-title')
      expect(title.text()).toBe(recoveredDiscussion.title)
      expect(document.activeElement).toBe(title.element)
      expect(wrapper.get('.discussion-content').text()).toBe(recoveredDiscussion.content)
      expect(wrapper.get('.discussion-comments-stub').attributes('data-discussion-id')).toBe(
        discussionId
      )
      expect(store.currentDiscussion).toEqual(recoveredDiscussion)
      expect(store.source).toBe('live')
      expect(store.error).toBeNull()
      expectReadCounts(2, cacheReads)
      expect(mocks.cacheWrite).toHaveBeenCalledExactlyOnceWith(
        snapshotScope,
        { id: discussionId },
        recoveredDiscussion
      )
      expectNoSideEffects()
    }
  )

  it('translates an empty authentication error and recovers on explicit retry', async () => {
    mocks.ensureAuthInitialized.mockRejectedValueOnce(new ApiError('', 500))
    const { wrapper, i18n, store } = mountPage()
    await flushPromises()

    expect(store.currentDiscussion).toBeNull()
    expect(mocks.ensureAuthInitialized).toHaveBeenCalledTimes(1)
    expect(mocks.service.get).not.toHaveBeenCalled()
    expect(mocks.cacheRead).not.toHaveBeenCalled()
    const indicator = wrapper.get('.state-indicator--error')
    const description = indicator.get('.state-indicator__description')
    const retry = indicator.get<HTMLButtonElement>('.state-indicator__actions button')
    retry.element.focus()

    for (const locale of languageChanges) {
      i18n.global.locale.value = locale
      await nextTick()
      expect(wrapper.get('.state-indicator--error').element).toBe(indicator.element)
      expect(description.text()).toBe(translations[locale].common.error)
      expect(retry.text()).toBe(translations[locale].common.retry)
      expect(document.activeElement).toBe(retry.element)
      expect(mocks.ensureAuthInitialized).toHaveBeenCalledTimes(1)
      expect(mocks.service.get).not.toHaveBeenCalled()
      expectNoSideEffects()
    }

    mocks.service.get.mockResolvedValueOnce(recoveredDiscussion)
    await retry.trigger('click')
    await flushPromises()

    expect(wrapper.find('.state-indicator').exists()).toBe(false)
    const title = wrapper.get('.discussion-title')
    expect(title.text()).toBe(recoveredDiscussion.title)
    expect(document.activeElement).toBe(title.element)
    expect(mocks.ensureAuthInitialized).toHaveBeenCalledTimes(2)
    expect(mocks.service.get).toHaveBeenCalledExactlyOnceWith(discussionId, {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expectNoSideEffects()
  })

  it('keeps one translated not-found title without a description or retry after a real 404', async () => {
    mocks.service.get.mockRejectedValueOnce(new ApiError('Synthetic missing discussion', 404))
    const { wrapper, i18n, store } = mountPage()
    await flushPromises()

    expect(store.currentDiscussion).toBeNull()
    expect(store.source).toBe('live')
    expect(store.error).toBe('common.notFound')
    const indicator = wrapper.get<HTMLElement>('.state-indicator--not-found')
    const title = indicator.get('.state-indicator__title')
    expect(indicator.attributes('tabindex')).toBe('-1')
    indicator.element.focus()

    for (const locale of languageChanges) {
      i18n.global.locale.value = locale
      await nextTick()

      expect(wrapper.get('.state-indicator--not-found').element).toBe(indicator.element)
      expect(indicator.get('.state-indicator__title').element).toBe(title.element)
      expect(indicator.findAll('.state-indicator__title')).toHaveLength(1)
      expect(indicator.text()).toBe(translations[locale].common.notFound)
      expect(indicator.find('.state-indicator__description').exists()).toBe(false)
      expect(indicator.find('.state-indicator__actions').exists()).toBe(false)
      expect(indicator.find('button').exists()).toBe(false)
      expect(document.activeElement).toBe(indicator.element)
      expect(wrapper.find('.discussion-skeleton').exists()).toBe(false)
      expect(wrapper.find('.discussion-title').exists()).toBe(false)
      expect(wrapper.find('.discussion-comments-stub').exists()).toBe(false)
      expectReadCounts(1, 0)
      expect(mocks.cacheWrite).not.toHaveBeenCalled()
      expectNoSideEffects()
    }
  })

  it('renders a cached discussion without an error when a real 503 has a snapshot', async () => {
    const cachedDiscussion: Discussion = {
      ...recoveredDiscussion,
      title: 'Cached discussion title',
    }
    mocks.service.get.mockRejectedValueOnce(new ApiError('Synthetic unavailable discussion', 503))
    mocks.cacheRead.mockResolvedValueOnce(cachedDiscussion)
    const { wrapper, i18n, store } = mountPage()
    await flushPromises()

    expect(store.currentDiscussion).toEqual(cachedDiscussion)
    expect(store.source).toBe('cached')
    expect(store.error).toBeNull()
    const title = wrapper.get('.discussion-title')
    for (const locale of languageChanges) {
      i18n.global.locale.value = locale
      await nextTick()

      expect(wrapper.get('.discussion-title').element).toBe(title.element)
      expect(title.text()).toBe(cachedDiscussion.title)
      expect(wrapper.get('.discussion-content').text()).toBe(cachedDiscussion.content)
      expect(wrapper.get('.discussion-comments-stub').attributes('data-discussion-id')).toBe(
        discussionId
      )
      expect(wrapper.find('.state-indicator').exists()).toBe(false)
      expect(wrapper.find('.discussion-skeleton').exists()).toBe(false)
      expectReadCounts(1, 1)
      expect(mocks.cacheWrite).not.toHaveBeenCalled()
      expectNoSideEffects()
    }
  })
})
