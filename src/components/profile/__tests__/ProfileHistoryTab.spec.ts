import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  cachePreview: vi.fn(),
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
  clearBrowsingHistory: vi.fn(),
  getBrowsingHistory: vi.fn(),
  getStats: vi.fn(),
  getSummary: vi.fn(),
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
  usePreferredPageSize: () => ref(20),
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
    emits: ['load-more'],
    template: `<button class="load-more-section-stub" @click="$emit('load-more')">More</button>`,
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
    props: ['isOpen'],
    emits: ['confirm', 'update:isOpen'],
    template: `
      <button
        v-if="isOpen"
        class="confirm-dialog-stub"
        @click="$emit('confirm'); $emit('update:isOpen', false)"
      >
        Confirm
      </button>
    `,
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
      </button>
    `,
  },
}))

import ProfileHistoryTab from '../ProfileHistoryTab.vue'

function mountHistory(showHeader: boolean) {
  return mount(ProfileHistoryTab, {
    props: { showHeader },
    global: { mocks: { $t: (key: string) => key } },
  })
}

describe('ProfileHistoryTab', () => {
  beforeEach(() => {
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
      has_more: false,
      next_cursor: null,
    })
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
    expect(wrapper.find('.profile-tab-header-stub').exists()).toBe(false)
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
    const stats = Promise.withResolvers<unknown>()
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
    expect(clearButton.element.disabled).toBe(true)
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
})
