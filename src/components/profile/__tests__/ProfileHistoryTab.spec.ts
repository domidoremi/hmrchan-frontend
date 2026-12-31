import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

type HistorySummary = { history?: number | null }

const pageSize = ref(20)
const locale = ref('en')
const authState = reactive<{ user: { id: string } | null }>({ user: { id: 'user-a' } })

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  cachePreview: vi.fn(),
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
  clearBrowsingHistory: vi.fn(),
  getBrowsingHistory: vi.fn(),
  getStats: vi.fn<(config?: RequestConfig) => Promise<HistorySummary>>(),
  getSummary: vi.fn<(config?: RequestConfig) => Promise<HistorySummary>>(),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale,
  }),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: state.routerPush,
  }),
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => authState,
  useToastStore: () => state.toastStore,
}))

vi.mock('@/api', () => ({
  ApiError: class MockApiError extends Error {},
  historyService: {
    clearBrowsingHistory: state.clearBrowsingHistory,
    getBrowsingHistory: state.getBrowsingHistory,
    getStats: state.getStats,
    getSummary: state.getSummary,
  },
}))

vi.mock('@/api/summaryCounts', () => ({
  normalizeHistorySummaryCounts: vi.fn((value: { history?: number | null }) => ({
    history: value.history ?? null,
  })),
}))

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))

vi.mock('@/utils/thumbnailPresentation', () => ({
  cachePostThumbnailPreview: state.cachePreview,
}))

vi.mock('@/components/profile/ProfileTabHeader.vue', () => ({
  default: {
    props: ['count'],
    template:
      '<div class="profile-tab-header-stub" :data-count="count"><slot name="actions" /></div>',
  },
}))
vi.mock('@/components/ui/Button.vue', () => ({
  default: {
    props: ['loading'],
    template: '<button type="button" class="button-stub" :disabled="loading"><slot /></button>',
  },
}))
vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    props: ['total', 'loading', 'errorMessage'],
    emits: ['load-more'],
    template:
      '<button type="button" class="load-more-section-stub" :data-total="total" :disabled="loading" @click="$emit(\'load-more\')">{{ errorMessage }}</button>',
  },
}))
vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: { template: '<div class="state-indicator-stub" />' },
}))
vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: { template: '<div class="skeleton-stub" />' },
}))
vi.mock('@/components/ui/ConfirmDialog.vue', () => ({
  default: {
    name: 'ConfirmDialog',
    props: ['isOpen'],
    emits: ['confirm', 'update:isOpen'],
    template:
      '<button v-if="isOpen" type="button" class="confirm-dialog-stub" @click="$emit(\'confirm\'); $emit(\'update:isOpen\', false)">Confirm</button>',
  },
}))
vi.mock('@/components/profile/ProfilePostPreviewCard.vue', () => ({
  default: {
    props: ['preview', 'emptyLabel', 'emptyHint'],
    emits: ['select'],
    template: `
      <button
        type="button"
        class="profile-post-preview-card-stub"
        @click="$emit('select', preview)"
      >
        {{ preview.title }}|{{ preview.thumbnailUrl || 'empty' }}|{{ preview.target }}|{{ emptyLabel }}|{{ emptyHint }}
        <slot name="badge" />
      </button>
    `,
  },
}))

import ProfileHistoryTab from '../ProfileHistoryTab.vue'
import ProfileTabHeader from '../ProfileTabHeader.vue'

function mountHistoryTab(showHeader = false) {
  return mount(ProfileHistoryTab, {
    props: { showHeader },
    global: { mocks: { $t: (key: string) => key } },
  })
}

async function confirmHistoryClear(wrapper: ReturnType<typeof mountHistoryTab>) {
  await wrapper.get('.button-stub').trigger('click')
  await wrapper.get('.confirm-dialog-stub').trigger('click')
  await flushPromises()
}

function mountHistory(showHeader: boolean) {
  return mount(ProfileHistoryTab, {
    props: { showHeader },
    global: { mocks: { $t: (key: string) => key } },
  })
}

describe('ProfileHistoryTab', () => {
  beforeEach(() => {
    pageSize.value = 20
    locale.value = 'en'
    authState.user = { id: 'user-a' }
    transitionAuthSessionScope('user-a')
    state.routerPush.mockReset()
    state.cachePreview.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.clearBrowsingHistory.mockReset().mockResolvedValue(undefined)
    state.getStats.mockReset()
    state.getSummary.mockReset()
    state.getBrowsingHistory.mockReset()
    state.getStats.mockResolvedValue({ history: 2 })
    state.getSummary.mockResolvedValue({ history: 2 })
    state.getBrowsingHistory.mockResolvedValue({
      items: [
        {
          id: 1,
          content_uuid: 'post-1',
          post_id: 'post-1',
          post_title: 'Older title',
          post_thumbnail_url:
            'https://momichan.com/api/v1/media/223e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium',
          author_name: 'fallback-author',
          created_at: '2026-04-14T10:00:00Z',
          content_preview: {
            title: 'Preview title',
            thumbnail_url:
              'https://momichan.com/api/v1/media/323e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium',
            author_name: 'preview-author',
          },
        },
        {
          id: 2,
          content_uuid: 'post-2',
          post_id: 'post-2',
          post_title: '',
          post_thumbnail_url: null,
          author_name: 'history-author',
          viewed_at: '2026-04-14T11:00:00Z',
          content_preview: null,
        },
      ],
      has_more: true,
      next_cursor: 'next-page',
    })
  })

  it('updates history time badges when the application language changes without reloading history', async () => {
    const wrapper = mountHistoryTab()
    await flushPromises()
    const dates = [new Date('2026-04-14T10:00:00Z'), new Date('2026-04-14T11:00:00Z')]

    for (const language of ['en', 'zh-CN', 'zh-TW', 'ja', 'en']) {
      locale.value = language
      await nextTick()
      const formatter = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' })
      expect(wrapper.findAll('.card-time').map((badge) => badge.text())).toEqual(
        dates.map((date) => formatter.format(date))
      )
    }
    expect(state.getBrowsingHistory).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['2026-11-02', '2026-11-01T04:30:00Z', 'common.yesterday'],
    ['2026-11-02', '2026-10-26T04:30:00Z', 'common.thisWeek'],
    ['2026-03-09', '2026-03-08T04:30:00Z', 'common.thisWeek'],
    ['2026-03-09', '2026-03-02T04:30:00Z', 'common.earlier'],
  ])(
    'on %s groups %s by local midnight across daylight saving changes',
    async (day, date, label) => {
      vi.stubEnv('TZ', 'America/New_York')
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(new Date(day + 'T12:00:00'))
        state.getBrowsingHistory.mockResolvedValueOnce({
          items: [{ id: 1, content_uuid: 'post-1', created_at: date }],
          has_more: false,
        })
        const wrapper = mountHistoryTab()
        await flushPromises()
        expect(wrapper.get('.group-label').text()).toBe(label)
      } finally {
        vi.useRealTimers()
        vi.unstubAllEnvs()
      }
    }
  )

  it('regroups loaded history at successive local midnights without fetching again', async () => {
    vi.stubEnv('TZ', 'America/New_York')
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    try {
      vi.setSystemTime(new Date('2026-03-07T23:59:59'))
      state.getBrowsingHistory.mockResolvedValueOnce({
        items: [{ id: 1, content_uuid: 'post-1', created_at: '2026-03-07T12:00:00' }],
        has_more: false,
      })
      const wrapper = mountHistoryTab()
      await flushPromises()
      expect(wrapper.get('.group-label').text()).toBe('common.today')
      await vi.advanceTimersByTimeAsync(1000)
      expect(wrapper.get('.group-label').text()).toBe('common.yesterday')
      await vi.advanceTimersByTimeAsync(23 * 60 * 60 * 1000)
      expect(wrapper.get('.group-label').text()).toBe('common.thisWeek')
      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(1)
      wrapper.unmount()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
      vi.unstubAllEnvs()
    }
  })

  it('catches up after a hidden tab misses midnight and stops scheduling when cleared', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    try {
      vi.setSystemTime(new Date('2026-04-14T18:00:00'))
      state.getBrowsingHistory.mockResolvedValueOnce({
        items: [{ id: 1, content_uuid: 'post-1', created_at: '2026-04-14T12:00:00' }],
        has_more: false,
      })
      const wrapper = mountHistoryTab()
      await flushPromises()
      expect(wrapper.get('.group-label').text()).toBe('common.today')
      visibility.mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      expect(vi.getTimerCount()).toBe(0)
      vi.setSystemTime(new Date('2026-04-15T08:00:00'))
      visibility.mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      expect(wrapper.get('.group-label').text()).toBe('common.yesterday')
      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(1)
      await confirmHistoryClear(wrapper)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      visibility.mockRestore()
      vi.useRealTimers()
    }
  })

  it('ignores history loaded by the previous account after a session switch', async () => {
    const stale = Promise.withResolvers<{
      items: Array<Record<string, unknown>>
      has_more: boolean
      next_cursor: string | null
    }>()
    state.getBrowsingHistory.mockReturnValueOnce(stale.promise).mockResolvedValueOnce({
      items: [
        {
          id: 3,
          content_uuid: 'new-account-post',
          post_title: 'New account history',
          created_at: '2026-04-14T12:00:00Z',
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getStats.mockResolvedValue({ history: 1 })

    const wrapper = mountHistoryTab()
    await flushPromises()
    const staleConfig = state.getBrowsingHistory.mock.calls[0]?.[1]

    authState.user = { id: 'user-b' }
    transitionAuthSessionScope('user-b')
    await nextTick()
    await flushPromises()
    expect(staleConfig?.signal?.aborted).toBe(true)

    stale.resolve({
      items: [
        {
          id: 4,
          content_uuid: 'old-account-post',
          post_title: 'Old account history',
          created_at: '2026-04-14T11:00:00Z',
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    await flushPromises()

    expect(wrapper.text()).toContain('New account history')
    expect(wrapper.text()).not.toContain('Old account history')
    expect(Reflect.get(wrapper.vm, 'total')).toBe(1)
    wrapper.unmount()
  })

  it('ignores a history count from the previous account after a session switch', async () => {
    const stale = Promise.withResolvers<HistorySummary>()
    state.getStats.mockReturnValueOnce(stale.promise).mockResolvedValueOnce({ history: 7 })

    const wrapper = mountHistoryTab()
    await flushPromises()
    const staleConfig = state.getStats.mock.calls[0]?.[0]

    authState.user = { id: 'user-b' }
    transitionAuthSessionScope('user-b')
    await nextTick()
    await flushPromises()
    expect(staleConfig?.signal?.aborted).toBe(true)
    expect(Reflect.get(wrapper.vm, 'total')).toBe(7)

    stale.resolve({ history: 99 })
    await flushPromises()

    expect(Reflect.get(wrapper.vm, 'total')).toBe(7)
    wrapper.unmount()
  })

  it('ignores a clear completion from the previous account after a session switch', async () => {
    const pendingClear = Promise.withResolvers<void>()
    state.getBrowsingHistory
      .mockResolvedValueOnce({
        items: [
          {
            id: 1,
            content_uuid: 'old-account-post',
            post_title: 'Old account history',
            created_at: '2026-04-14T10:00:00Z',
          },
        ],
        has_more: false,
        next_cursor: null,
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: 2,
            content_uuid: 'new-account-post',
            post_title: 'New account history',
            created_at: '2026-04-14T12:00:00Z',
          },
        ],
        has_more: false,
        next_cursor: null,
      })
    state.clearBrowsingHistory.mockReturnValueOnce(pendingClear.promise)

    const wrapper = mountHistoryTab(true)
    await flushPromises()
    await confirmHistoryClear(wrapper)
    const clearConfig = state.clearBrowsingHistory.mock.calls[0]?.[0]

    authState.user = { id: 'user-b' }
    transitionAuthSessionScope('user-b')
    await nextTick()
    await flushPromises()
    expect(clearConfig?.signal?.aborted).toBe(true)
    expect(Reflect.get(wrapper.vm, 'isClearing')).toBe(false)

    pendingClear.resolve()
    await flushPromises()

    expect(wrapper.text()).toContain('New account history')
    expect(wrapper.text()).not.toContain('Old account history')
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('prefers preview thumbnail fields, preserves placeholder fallback, and routes using the normalized preview target', async () => {
    const wrapper = mountHistory(false)

    await flushPromises()

    expect(wrapper.attributes('data-testid')).toBe('profile-history-tab')
    expect(state.getBrowsingHistory).toHaveBeenCalledWith(
      {
        limit: 20,
        cursor: null,
        include_preview: true,
      },
      expect.any(Object)
    )

    const cards = wrapper.findAll('.profile-post-preview-card-stub')
    expect(cards).toHaveLength(2)
    expect(cards[0]?.text()).toContain(
      'Preview title|https://momichan.com/api/v1/media/323e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium|/post/post-1?mediaId=323e4567-e89b-12d3-a456-426614174000'
    )
    expect(cards[1]?.text()).toContain(
      'profile.unknownPost|empty|/post/post-2|profile.unknownPost|profile.noHistory'
    )

    await cards[0]!.trigger('click')

    expect(state.cachePreview).toHaveBeenCalledWith(
      'post-1',
      'https://momichan.com/api/v1/media/323e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium'
    )
    expect(state.routerPush).toHaveBeenCalledWith(
      '/post/post-1?mediaId=323e4567-e89b-12d3-a456-426614174000'
    )
  })

  it('lets a reader clear the history from the standalone profile route', async () => {
    const wrapper = mountHistory(false)
    await flushPromises()

    const clearButton = wrapper
      .findAll('button')
      .find((button) => button.text() === 'profile.clearHistory')
    expect(wrapper.get('.profile-tab-header-stub').attributes('actions-only')).toBe('true')
    expect(clearButton).toBeDefined()
    await clearButton!.trigger('click')
    expect(state.clearBrowsingHistory).not.toHaveBeenCalled()
    await wrapper.get('.confirm-dialog-stub').trigger('click')
    await flushPromises()

    expect(state.clearBrowsingHistory).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.history-groups').exists()).toBe(false)
    expect(state.toastStore.success).toHaveBeenCalledWith('profile.historyCleared')
  })

  it('does not restore a cleared history from an earlier page or summary', async () => {
    const page = Promise.withResolvers<unknown>()
    const stats = Promise.withResolvers<HistorySummary>()
    state.getBrowsingHistory
      .mockResolvedValueOnce({
        items: [{ id: 1, content_uuid: 'post-1', created_at: '2026-04-14T10:00:00Z' }],
        has_more: true,
        next_cursor: 'older-history',
      })
      .mockReturnValueOnce(page.promise)
    state.getStats.mockReturnValueOnce(stats.promise)
    const wrapper = mountHistory(true)
    await flushPromises()
    await wrapper.get('.load-more-section-stub').trigger('click')
    expect(state.getBrowsingHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 'older-history' }),
      expect.any(Object)
    )
    await wrapper.get('.profile-tab-header-stub button').trigger('click')
    await wrapper.get('.confirm-dialog-stub').trigger('click')
    await flushPromises()
    expect(wrapper.find('.history-groups').exists()).toBe(false)

    page.resolve({
      items: [{ id: 2, content_uuid: 'post-2', created_at: '2026-04-13T10:00:00Z' }],
      has_more: true,
      next_cursor: 'even-older',
    })
    stats.resolve({ history: 42 })
    await flushPromises()

    expect(wrapper.find('.history-groups').exists()).toBe(false)
    expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
    expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('0')
  })

  it('keeps the history visible during clearing and lets the reader retry after failure', async () => {
    const clear = Promise.withResolvers<void>()
    state.clearBrowsingHistory.mockReturnValueOnce(clear.promise)
    const wrapper = mountHistory(true)
    await flushPromises()

    const clearButton = wrapper.get<HTMLButtonElement>('.profile-tab-header-stub button')
    await clearButton.trigger('click')
    await wrapper.get('.confirm-dialog-stub').trigger('click')
    expect(clearButton.element.disabled).toBe(false)
    expect(clearButton.attributes('aria-disabled')).toBe('true')
    expect(clearButton.attributes('aria-busy')).toBe('true')
    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(2)

    clear.reject(new Error('synthetic failure'))
    await flushPromises()

    expect(clearButton.element.disabled).toBe(false)
    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(2)
    expect(state.toastStore.error).toHaveBeenCalledWith('common.error')
    expect(state.toastStore.success).not.toHaveBeenCalled()

    await clearButton.trigger('click')
    await wrapper.get('.confirm-dialog-stub').trigger('click')
    await flushPromises()
    expect(state.clearBrowsingHistory).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.history-groups').exists()).toBe(false)
  })

  it('offers a confirmed clear without repeating the routed history heading', async () => {
    const wrapper = mountHistoryTab(false)
    await flushPromises()
    expect(wrapper.find('h2').exists()).toBe(false)
    expect(wrapper.find('.profile-tab-header__count').exists()).toBe(false)
    const clear = wrapper.get('.button-stub')
    expect(clear.text()).toBe('profile.clearHistory')
    await clear.trigger('click')
    expect(state.clearBrowsingHistory).not.toHaveBeenCalled()
    await wrapper.get('.confirm-dialog-stub').trigger('click')
    await flushPromises()

    expect(state.clearBrowsingHistory).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.profile-tab-header').exists()).toBe(false)
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(true)
  })

  it('waits for the final page before showing empty history, including after a retry', async () => {
    state.getBrowsingHistory
      .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'page-two' })
      .mockRejectedValueOnce(new Error('Page unavailable'))
      .mockResolvedValueOnce({ items: [], has_more: false, next_cursor: null })
    const wrapper = mountHistoryTab()
    await flushPromises()
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    expect(wrapper.find('.button-stub').exists()).toBe(false)
    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    const retry = wrapper.get('.load-more-section-stub')
    expect(retry.text()).toBe('journal.browse.moreRetryHint')
    await retry.trigger('click')
    await flushPromises()
    expect(state.getBrowsingHistory.mock.calls.map(([options]) => options.cursor)).toEqual([
      null,
      'page-two',
      'page-two',
    ])
    expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(true)
  })

  it('keeps history visible and retries a failed page with the same cursor', async () => {
    const wrapper = mountHistoryTab()
    await flushPromises()
    state.getBrowsingHistory.mockRejectedValueOnce(new Error('Page unavailable'))
    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(2)
    const retry = wrapper.get('.load-more-section-stub')
    expect(retry.text()).toBe('journal.browse.moreRetryHint')
    const page = Promise.withResolvers<unknown>()
    state.getBrowsingHistory.mockReturnValueOnce(page.promise)
    await retry.trigger('click')
    expect(retry.text()).toBe('')
    expect(retry.attributes('disabled')).toBeDefined()
    page.resolve({
      items: [{ id: 3, content_uuid: 'post-3', created_at: '2026-04-14T09:00:00Z' }],
      has_more: true,
      next_cursor: 'last-page',
    })
    await flushPromises()

    expect(state.getBrowsingHistory.mock.calls.map(([options]) => options.cursor)).toEqual([
      null,
      'next-page',
      'next-page',
    ])
    expect(wrapper.text()).toContain('/post/post-3')
    expect(retry.attributes('disabled')).toBeUndefined()
    expect(retry.text()).toBe('')
  })

  it('continues history from the loaded cursor after a page size refresh fails', async () => {
    state.getStats.mockResolvedValueOnce({ history: 3 })
    const wrapper = mountHistoryTab()
    await flushPromises()
    const page = Promise.withResolvers<unknown>()
    const refresh = Promise.withResolvers<unknown>()
    state.getBrowsingHistory.mockReturnValueOnce(page.promise).mockReturnValueOnce(refresh.promise)
    await wrapper.get('.load-more-section-stub').trigger('click')
    const config = state.getBrowsingHistory.mock.calls[1]?.[1] as RequestConfig
    pageSize.value = 30
    await nextTick()
    expect(config.signal?.aborted).toBe(true)
    expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
    expect(wrapper.text()).toContain('Preview title')
    refresh.reject(new Error('Refresh unavailable'))
    await flushPromises()
    page.reject(new Error('Stale page'))
    await flushPromises()

    expect(wrapper.get('.load-more-section-stub').text()).toBe('')
    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(2)
    state.getBrowsingHistory.mockResolvedValueOnce({
      items: [{ id: 3, content_uuid: 'post-3', created_at: '2026-04-14T09:00:00Z' }],
      has_more: false,
      next_cursor: null,
    })
    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()

    expect(state.getBrowsingHistory.mock.calls.map(([options]) => options)).toEqual([
      { limit: 20, cursor: null, include_preview: true },
      { limit: 20, cursor: 'next-page', include_preview: true },
      { limit: 30, cursor: null, include_preview: true },
      { limit: 30, cursor: 'next-page', include_preview: true },
    ])
    expect(wrapper.text()).toContain('Preview title')
    expect(wrapper.text()).toContain('/post/post-3')
    expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
  })

  it('publishes the stats count with an independent cancellable, silent request', async () => {
    state.getStats.mockResolvedValue({ history: 12 })
    const wrapper = mountHistoryTab()
    await flushPromises()

    expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('12')
    expect(state.getSummary).not.toHaveBeenCalled()
    expect(state.getStats).toHaveBeenCalledWith({
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(state.getStats.mock.calls[0]?.[0]?.signal).not.toBe(
      state.getBrowsingHistory.mock.calls[0]?.[1]?.signal
    )
  })

  it('uses the same cancellable, silent request for the summary fallback', async () => {
    state.getStats.mockResolvedValue({})
    state.getSummary.mockResolvedValue({ history: 24 })
    const wrapper = mountHistoryTab()
    await flushPromises()

    expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('24')
    expect(state.getStats).toHaveBeenCalledWith({
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(state.getSummary).toHaveBeenCalledWith(state.getStats.mock.calls[0]?.[0])
  })

  describe('known summary counts during resets', () => {
    it.each([
      { stage: 'stats', outcome: 'failure', expected: 40 },
      { stage: 'summary', outcome: 'missing count', expected: 40 },
      { stage: 'summary', outcome: 'failure', expected: 40 },
      { stage: 'stats', outcome: 'zero count', expected: 0 },
      { stage: 'stats', outcome: 'updated count', expected: 52 },
      { stage: 'summary', outcome: 'zero count', expected: 0 },
      { stage: 'summary', outcome: 'updated count', expected: 52 },
    ] as const)(
      'preserves the confirmed count until the current $stage finishes with $outcome',
      async ({ stage, outcome, expected }) => {
        state.getStats.mockResolvedValueOnce({ history: 40 })
        const wrapper = mountHistoryTab()
        await flushPromises()
        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')

        const pending = Promise.withResolvers<HistorySummary>()
        if (stage === 'stats') {
          state.getStats.mockReturnValueOnce(pending.promise)
        } else {
          state.getStats.mockResolvedValueOnce({})
          state.getSummary.mockReturnValueOnce(pending.promise)
        }
        pageSize.value = 30
        await flushPromises()

        expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
        expect(state.getBrowsingHistory).toHaveBeenLastCalledWith(
          { limit: 30, cursor: null, include_preview: true },
          { signal: expect.any(AbortSignal), skipErrorToast: true }
        )
        expect(state.getStats).toHaveBeenCalledTimes(2)
        expect(state.getSummary).toHaveBeenCalledTimes(stage === 'summary' ? 1 : 0)
        const config = state.getStats.mock.calls[1]?.[0]
        expect(config).toEqual({ signal: expect.any(AbortSignal), skipErrorToast: true })
        expect(config?.signal?.aborted).toBe(false)
        expect(state.getSummary.mock.calls).toEqual(stage === 'summary' ? [[config]] : [])
        expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(2)
        expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')

        if (outcome === 'failure') {
          pending.reject(new Error('Current count unavailable'))
        } else {
          pending.resolve(outcome === 'missing count' ? {} : { history: expected })
        }
        await flushPromises()

        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe(
          String(expected)
        )
        expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
        expect(state.getStats).toHaveBeenCalledTimes(2)
        expect(state.getSummary).toHaveBeenCalledTimes(stage === 'summary' ? 1 : 0)
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).not.toHaveBeenCalled()
        expect(state.clearBrowsingHistory).not.toHaveBeenCalled()
        expect(state.routerPush).not.toHaveBeenCalled()
      }
    )
  })

  it.each(['stats', 'summary'] as const)(
    'keeps the loaded count when the current %s request fails',
    async (stage) => {
      if (stage === 'stats') {
        state.getStats.mockRejectedValueOnce(new Error('Stats unavailable'))
      } else {
        state.getStats.mockResolvedValueOnce({})
        state.getSummary.mockRejectedValueOnce(new Error('Summary unavailable'))
      }
      const wrapper = mountHistoryTab()
      await flushPromises()

      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('2')
      expect(state.getSummary).toHaveBeenCalledTimes(stage === 'stats' ? 0 : 1)
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it.each(['failure', 'missing count'] as const)(
    'updates the unknown total after a page size reset when the next count ends with %s',
    async (outcome) => {
      state.getStats.mockRejectedValueOnce(new Error('Initial stats unavailable'))
      state.getSummary.mockResolvedValue({})
      const wrapper = mountHistoryTab()
      await flushPromises()
      expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(2)
      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('2')

      const pendingStats = Promise.withResolvers<HistorySummary>()
      state.getStats.mockReturnValueOnce(pendingStats.promise)
      state.getBrowsingHistory.mockResolvedValueOnce({
        items: [3, 4, 5, 6].map((id) => ({
          id,
          content_uuid: 'post-' + id,
          post_id: 'post-' + id,
          post_title: 'Reset history ' + id,
          viewed_at: '2026-04-14T12:00:00Z',
        })),
        has_more: true,
        next_cursor: 'after-reset',
      })
      pageSize.value = 30
      await flushPromises()

      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
      expect(state.getBrowsingHistory).toHaveBeenLastCalledWith(
        { limit: 30, cursor: null, include_preview: true },
        { signal: expect.any(AbortSignal), skipErrorToast: true }
      )
      expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(4)
      expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('4')
      expect(state.getStats).toHaveBeenCalledTimes(2)
      expect(state.getSummary).not.toHaveBeenCalled()

      if (outcome === 'failure') pendingStats.reject(new Error('Current stats unavailable'))
      else pendingStats.resolve({})
      await flushPromises()

      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('4')
      expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(4)
      expect(state.getStats).toHaveBeenCalledTimes(2)
      expect(state.getSummary).toHaveBeenCalledTimes(outcome === 'missing count' ? 1 : 0)
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  describe.each(['page size reset', 'unmount', 'history clear'] as const)(
    'after %s',
    (transition) => {
      it.each([
        { stage: 'stats', outcome: 'count' },
        { stage: 'stats', outcome: 'missing count' },
        { stage: 'stats', outcome: 'failure' },
        { stage: 'summary', outcome: 'count' },
        { stage: 'summary', outcome: 'failure' },
      ] as const)('ignores the old $stage request with $outcome', async ({ stage, outcome }) => {
        const pending = Promise.withResolvers<HistorySummary>()
        state.getStats.mockResolvedValue({ history: 120 })
        if (stage === 'stats') {
          state.getStats.mockReturnValueOnce(pending.promise)
        } else {
          state.getStats.mockResolvedValueOnce({})
          state.getSummary.mockReturnValueOnce(pending.promise)
        }
        const wrapper = mountHistoryTab(transition === 'history clear')
        await flushPromises()

        const config =
          stage === 'stats'
            ? state.getStats.mock.calls[0]?.[0]
            : state.getSummary.mock.calls[0]?.[0]
        const nextList = Promise.withResolvers<unknown>()
        if (transition === 'page size reset') {
          state.getBrowsingHistory.mockReturnValueOnce(nextList.promise)
          pageSize.value = 30
          await nextTick()
        } else if (transition === 'history clear') {
          await confirmHistoryClear(wrapper)
        } else {
          wrapper.unmount()
        }
        expect.soft(config?.signal?.aborted).toBe(true)
        expect(state.getStats).toHaveBeenCalledTimes(1)
        if (transition === 'page size reset') {
          nextList.resolve({
            items: [{ id: 3, content_uuid: 'post-3', created_at: '2026-04-14T12:00:00Z' }],
            has_more: true,
            next_cursor: 'next-reset-page',
          })
          await flushPromises()
        }
        const publishedTotal: unknown = Reflect.get(wrapper.vm, 'total')
        expect(publishedTotal).toBe(
          transition === 'page size reset' ? 120 : transition === 'history clear' ? 0 : null
        )

        if (outcome === 'failure') {
          pending.reject(new Error('Old request failed'))
        } else {
          pending.resolve(outcome === 'count' ? { history: 99 } : {})
        }
        await flushPromises()

        expect(Reflect.get(wrapper.vm, 'total')).toBe(publishedTotal)
        expect(state.getSummary).toHaveBeenCalledTimes(stage === 'stats' ? 0 : 1)
        expect(state.getStats).toHaveBeenCalledTimes(transition === 'page size reset' ? 2 : 1)
        expect(config).toEqual({ signal: expect.any(AbortSignal), skipErrorToast: true })
        expect(config?.signal?.aborted).toBe(true)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      })
    }
  )

  it.each(['reset', 'load more'] as const)(
    'keeps history empty when an old %s request resolves after clearing',
    async (requestKind) => {
      const wrapper = mountHistoryTab(true)
      await flushPromises()
      const pending = Promise.withResolvers<unknown>()
      state.getBrowsingHistory.mockReturnValueOnce(pending.promise)
      if (requestKind === 'reset') {
        pageSize.value = 30
        await nextTick()
      } else {
        await wrapper.get('.load-more-section-stub').trigger('click')
      }
      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
      const config = state.getBrowsingHistory.mock.calls[1]?.[1] as RequestConfig

      await confirmHistoryClear(wrapper)
      expect.soft(config.signal?.aborted).toBe(true)
      expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(0)
      expect(wrapper.getComponent(ProfileTabHeader).props('count')).toBe(0)

      pending.resolve({
        items: [{ id: 3, content_uuid: 'post-3', created_at: '2026-04-14T12:00:00Z' }],
        has_more: true,
        next_cursor: 'old-next-page',
      })
      await flushPromises()

      expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(0)
      expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
      expect(Reflect.get(wrapper.vm, 'isLoading')).toBe(false)
      expect(Reflect.get(wrapper.vm, 'isLoadingMore')).toBe(false)
      expect(state.getStats).toHaveBeenCalledTimes(1)
    }
  )

  it('prevents overlapping clears and keeps loaded history on failure so clearing can be retried', async () => {
    const pending = Promise.withResolvers<void>()
    state.clearBrowsingHistory.mockReturnValueOnce(pending.promise)
    const wrapper = mountHistoryTab(true)
    await flushPromises()
    await confirmHistoryClear(wrapper)
    wrapper.getComponent({ name: 'ConfirmDialog' }).vm.$emit('confirm')
    expect.soft(state.clearBrowsingHistory).toHaveBeenCalledExactlyOnceWith({
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })

    pending.reject(new Error('Clear unavailable'))
    await flushPromises()
    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(2)
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')

    await confirmHistoryClear(wrapper)
    expect(state.clearBrowsingHistory).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('.profile-post-preview-card-stub')).toHaveLength(0)
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('profile.historyCleared')
  })

  it.each(['success', 'failure'] as const)(
    'reloads only after a pending clear finishes with %s in the previous view',
    async (outcome) => {
      const pending = Promise.withResolvers<void>()
      state.clearBrowsingHistory.mockImplementationOnce(({ signal }: { signal: AbortSignal }) => {
        signal.throwIfAborted()
        signal.addEventListener('abort', () => pending.reject(signal.reason), { once: true })
        return pending.promise
      })
      const wrapper = mountHistoryTab(true)
      await flushPromises()
      await confirmHistoryClear(wrapper)
      wrapper.unmount()
      const reopened = mountHistoryTab(true)
      pageSize.value = 30
      await flushPromises()
      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(1)
      expect(state.getStats).toHaveBeenCalledTimes(1)
      expect(reopened.find('.history-skeleton').exists()).toBe(true)

      if (outcome === 'success') {
        state.getBrowsingHistory.mockResolvedValueOnce({
          items: [],
          has_more: false,
          next_cursor: null,
        })
        state.getStats.mockResolvedValueOnce({ history: 0 })
        pending.resolve()
      } else {
        pending.reject(new Error('Clear unavailable'))
      }
      await flushPromises()

      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
      expect(state.getBrowsingHistory.mock.lastCall?.[0]).toMatchObject({ limit: 30, cursor: null })
      expect(reopened.find('.history-skeleton').exists()).toBe(false)
      expect(reopened.findAll('.history-card')).toHaveLength(outcome === 'success' ? 0 : 2)
      expect(reopened.find('.load-more-section-stub').exists()).toBe(outcome === 'failure')
      expect(state.clearBrowsingHistory).toHaveBeenCalledTimes(1)
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('does not restore an old preview snapshot when leaving during a confirmed clear', async () => {
    const originalState: unknown = window.history.state
    const entry = { current: '/profile/history', position: 4 }
    const pending = Promise.withResolvers<void>()
    state.clearBrowsingHistory.mockReturnValueOnce(pending.promise)
    try {
      window.history.replaceState(entry, '')
      const previous = mountHistoryTab()
      await flushPromises()
      await previous.get('.profile-post-preview-card-stub').trigger('click')
      await confirmHistoryClear(previous)
      previous.unmount()
      window.history.replaceState({ ...entry, forward: '/post/post-1' }, '')
      const reopened = mountHistoryTab()
      await flushPromises()
      expect(reopened.find('.history-skeleton').exists()).toBe(true)
      expect(reopened.find('.history-card').exists()).toBe(false)
      transitionAuthSessionScope('user-a')
      await flushPromises()
      expect(state.clearBrowsingHistory.mock.calls[0]![0].signal.aborted).toBe(true)
      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
      expect(reopened.findAll('.history-card')).toHaveLength(2)
      pending.resolve()
      await flushPromises()
      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
      expect(reopened.findAll('.history-card')).toHaveLength(2)
      expect(state.toastStore.success).not.toHaveBeenCalled()
    } finally {
      pending.resolve()
      window.history.replaceState(originalState, '')
    }
  })

  it('opens author visits without caching them as posts and keeps invalid date badges readable', async () => {
    state.getBrowsingHistory.mockResolvedValueOnce({
      items: [
        { id: 'author', content_type: 'author', content_uuid: 'artist-1', created_at: 'bad date' },
        { id: 'post', content_type: 'post', content_uuid: 'post-1' },
      ],
      has_more: false,
      next_cursor: null,
    })
    const wrapper = mountHistoryTab()
    await flushPromises()
    const [artist, post] = wrapper.findAll('.profile-post-preview-card-stub')
    expect(artist!.text()).toContain('nav.authorDetail')
    expect(artist!.text()).toContain('nav.authors')
    expect(wrapper.findAll('.card-time').map((badge) => badge.text())).toEqual(['—', '—'])
    await artist!.trigger('click')
    expect(state.routerPush).toHaveBeenCalledWith('/author/artist-1')
    expect(state.cachePreview).not.toHaveBeenCalled()
    await post!.trigger('click')
    expect(state.cachePreview).toHaveBeenCalledExactlyOnceWith('post-1', null)
  })

  it('restores loaded history pages and cursor history only for the matching browser return', async () => {
    const previousState: unknown = window.history.state
    const entry = { current: '/profile/history', position: 4 }
    const page = (id: number, cursor: string | null) => ({
      items: [
        {
          id,
          content_uuid: 'post-' + id,
          post_title: 'Page ' + id,
          created_at: '2026-04-14T00:00:00Z',
        },
      ],
      has_more: cursor !== null,
      next_cursor: cursor,
    })
    try {
      window.history.replaceState(entry, '')
      state.getBrowsingHistory
        .mockResolvedValueOnce(page(1, 'cursor-2'))
        .mockResolvedValueOnce(page(2, 'cursor-3'))
      const original = mountHistoryTab()
      await flushPromises()
      await original.get('.load-more-section-stub').trigger('click')
      await flushPromises()
      await original.findAll('.profile-post-preview-card-stub')[1]!.trigger('click')
      original.unmount()
      window.history.replaceState({ ...entry, forward: '/post/post-2' }, '')
      state.getBrowsingHistory
        .mockResolvedValueOnce(page(3, 'cursor-2'))
        .mockResolvedValueOnce(page(3, null))
      const reopened = mountHistoryTab()
      await flushPromises()
      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
      expect(
        reopened.findAll('.profile-post-preview-card-stub').map((card) => card.text().split('|')[0])
      ).toEqual(['Page 1', 'Page 2'])
      await reopened.get('.load-more-section-stub').trigger('click')
      await flushPromises()
      expect(reopened.findAll('.profile-post-preview-card-stub')).toHaveLength(2)
      await reopened.get('.load-more-section-stub').trigger('click')
      await flushPromises()
      expect(reopened.findAll('.profile-post-preview-card-stub')).toHaveLength(3)
      expect(state.getBrowsingHistory.mock.calls.map(([query]) => query.cursor)).toEqual([
        null,
        'cursor-2',
        'cursor-3',
        'cursor-3',
      ])
    } finally {
      window.history.replaceState(previousState, '')
    }
  })
})
