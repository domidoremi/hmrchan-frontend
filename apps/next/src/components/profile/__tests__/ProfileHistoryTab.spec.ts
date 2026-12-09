import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'

enableAutoUnmount(afterEach)

type HistorySummary = { history?: number | null }

const pageSize = ref(20)

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  cachePreview: vi.fn(),
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
  getBrowsingHistory: vi.fn(),
  getStats: vi.fn<(config?: RequestConfig) => Promise<HistorySummary>>(),
  getSummary: vi.fn<(config?: RequestConfig) => Promise<HistorySummary>>(),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: state.routerPush,
  }),
}))

vi.mock('@/stores', () => ({
  useToastStore: () => state.toastStore,
}))

vi.mock('@/api', () => ({
  ApiError: class MockApiError extends Error {},
  historyService: {
    clearBrowsingHistory: vi.fn(),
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
  default: { template: '<div class="profile-tab-header-stub"><slot name="actions" /></div>' },
}))
vi.mock('@/components/ui/Button.vue', () => ({
  default: { template: '<button type="button" class="button-stub"><slot /></button>' },
}))
vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    props: ['total'],
    template: '<div class="load-more-section-stub" :data-total="total" />',
  },
}))
vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: { template: '<div class="state-indicator-stub" />' },
}))
vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: { template: '<div class="skeleton-stub" />' },
}))
vi.mock('@/components/ui/ConfirmDialog.vue', () => ({
  default: { template: '<div class="confirm-dialog-stub" />' },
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
      </button>
    `,
  },
}))

import ProfileHistoryTab from '../ProfileHistoryTab.vue'

function mountHistoryTab() {
  return mount(ProfileHistoryTab, {
    props: { showHeader: false },
    global: { mocks: { $t: (key: string) => key } },
  })
}

describe('ProfileHistoryTab', () => {
  beforeEach(() => {
    pageSize.value = 20
    state.routerPush.mockReset()
    state.cachePreview.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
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

  it('prefers preview thumbnail fields, preserves placeholder fallback, and routes using the normalized preview target', async () => {
    const wrapper = mount(ProfileHistoryTab, {
      props: {
        showHeader: false,
      },
      global: {
        mocks: {
          $t: (key: string) => key,
        },
      },
    })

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

  describe.each(['page size reset', 'unmount'] as const)('after %s', (transition) => {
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
      const wrapper = mountHistoryTab()
      await flushPromises()

      const config =
        stage === 'stats' ? state.getStats.mock.calls[0]?.[0] : state.getSummary.mock.calls[0]?.[0]
      const nextList = Promise.withResolvers<unknown>()
      if (transition === 'page size reset') {
        state.getBrowsingHistory.mockReturnValueOnce(nextList.promise)
        pageSize.value = 30
        await nextTick()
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
      expect(publishedTotal).toBe(transition === 'page size reset' ? 120 : null)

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
  })
})
