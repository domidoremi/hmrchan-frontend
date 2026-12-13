import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  apiDelete: vi.fn(),
  getMyLikes: vi.fn(),
  getSummary: vi.fn(),
  getStats: vi.fn(),
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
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

vi.mock('@/api', () => {
  class MockApiError extends Error {}

  return {
    ApiError: MockApiError,
    commentService: {
      unlikeComment: state.apiDelete,
    },
    historyService: {
      getMyLikes: state.getMyLikes,
      getSummary: state.getSummary,
      getStats: state.getStats,
    },
  }
})

vi.mock('@/api/summaryCounts', () => ({
  normalizeHistorySummaryCounts: vi.fn((value: { likes?: number | null }) => ({
    likes: value.likes ?? null,
  })),
}))

const pageSize = ref(20)

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: vi.fn((value: string | null | undefined) => `relative:${value ?? 'none'}`),
}))

vi.mock('@/components/profile/ProfileTabHeader.vue', () => ({
  default: {
    props: ['count'],
    template: '<div class="profile-tab-header-stub" :data-count="count ?? \'none\'" />',
  },
}))

vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    emits: ['load-more'],
    template:
      '<button type="button" class="load-more-section-stub" @click="$emit(\'load-more\')" />',
  },
}))

vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: {
    props: ['variant', 'description'],
    emits: ['action'],
    template:
      '<button type="button" class="state-indicator-stub" :data-variant="variant" :data-description="description" @click="$emit(\'action\')" />',
  },
}))

vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: {
    template: '<div class="skeleton-stub" />',
  },
}))

import ProfileLikesTab from '../ProfileLikesTab.vue'

describe('ProfileLikesTab', () => {
  beforeEach(() => {
    pageSize.value = 20
    state.routerPush.mockReset()
    state.apiDelete.mockReset()
    state.getMyLikes.mockReset()
    state.getSummary.mockReset()
    state.getStats.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
  })

  function mountLikes(showHeader = true) {
    return mount(ProfileLikesTab, {
      props: { showHeader },
      global: {
        mocks: { $t: (key: string) => key },
        stubs: {
          Heart: true,
          MessageCircle: true,
          HeartOff: true,
          ConfirmDialog: {
            props: ['isOpen'],
            emits: ['update:isOpen', 'confirm'],
            template: `
              <div class="confirm-dialog-stub" :data-open="String(isOpen)">
                <button type="button" class="confirm-dialog-confirm" @click="$emit('confirm'); $emit('update:isOpen', false)" />
              </div>
            `,
          },
        },
      },
    })
  }

  function page(id: string, cursor: string | null = null) {
    return {
      items: [{ comment_id: id, comment_content: id, liked_at: '2026-04-14T03:00:00.000Z' }],
      has_more: cursor !== null,
      next_cursor: cursor,
    }
  }

  it('shows edited text when refreshing a liked comment with unchanged metadata', async () => {
    const initial = page('original')
    state.getMyLikes.mockResolvedValueOnce(initial).mockResolvedValueOnce({
      ...initial,
      items: [{ ...initial.items[0], comment_content: 'edited' }],
    })
    state.getSummary.mockResolvedValue({ likes: 1 })
    const wrapper = mountLikes()
    await flushPromises()
    expect(wrapper.get('.comment-text').text()).toBe('original')
    pageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.comment-text').text()).toBe('edited')
  })

  it('prevents overlapping unlikes and re-enables other actions after failure', async () => {
    const pending = Promise.withResolvers<void>()
    state.getMyLikes.mockResolvedValue({
      ...page('first'),
      items: [...page('first').items, ...page('second').items],
    })
    state.getSummary.mockResolvedValue({ likes: 2 })
    state.apiDelete.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined)
    const wrapper = mountLikes()
    await flushPromises()
    const buttons = wrapper.findAll('.unlike-btn')
    await buttons[0]!.trigger('click')
    const confirm = wrapper.get('.confirm-dialog-confirm')
    await confirm.trigger('click')
    expect(buttons.every((button) => button.attributes('disabled') !== undefined)).toBe(true)
    await buttons[1]!.trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('false')
    await confirm.trigger('click')
    expect(state.apiDelete).toHaveBeenCalledOnce()

    pending.reject(new Error('Unavailable'))
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
    expect(buttons.every((button) => button.attributes('disabled') === undefined)).toBe(true)
    await buttons[1]!.trigger('click')
    await confirm.trigger('click')
    await flushPromises()
    expect(state.apiDelete).toHaveBeenLastCalledWith('second', { skipErrorToast: true })
    expect(wrapper.get('.comment-text').text()).toBe('first')
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores unlike feedback when the request %ss after unmount',
    async (completion) => {
      const pending = Promise.withResolvers<void>()
      state.getMyLikes.mockResolvedValue(page('leaving'))
      state.getSummary.mockResolvedValue({ likes: 1 })
      state.apiDelete.mockReturnValueOnce(pending.promise)
      const wrapper = mountLikes()
      await flushPromises()
      await wrapper.get('.unlike-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      expect(state.apiDelete).toHaveBeenCalledOnce()
      wrapper.unmount()

      if (completion === 'resolve') pending.resolve()
      else pending.reject(new Error('Late failure'))
      await flushPromises()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('normalizes liked comment history, routes to the post, and removes likes after confirm', async () => {
    state.getMyLikes.mockResolvedValue({
      items: [
        {
          id: 'like-7',
          comment_id: 10,
          liked_at: '2026-04-14T03:00:00.000Z',
          comment_content: 'Liked comment body',
          post_id: 'post-liked',
          post_title: 'Liked post',
          like_count: 8,
          reply_count: 2,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ likes: 4 })
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mountLikes(false)

    await flushPromises()

    expect(wrapper.text()).toContain('Liked comment body')
    expect(wrapper.text()).toContain('Liked post')
    expect(wrapper.text()).toContain('relative:2026-04-14T03:00:00.000Z')

    await wrapper.get('.post-link').trigger('click')
    expect(state.routerPush).toHaveBeenCalledWith('/post/post-liked')

    await wrapper.get('.unlike-btn').trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('true')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.apiDelete).toHaveBeenCalledExactlyOnceWith('10', { skipErrorToast: true })
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(state.toastStore.success).toHaveBeenCalledWith('profile.unlikeSuccess')
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('surfaces unlike failures without also reporting success', async () => {
    state.getMyLikes.mockResolvedValue({
      items: [
        {
          id: '11',
          created_at: '2026-04-14T04:00:00.000Z',
          content: 'Failure path',
          post_uuid: 'post-fail',
          post_title: 'Failure post',
          like_count: 1,
          reply_count: 0,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ likes: 1 })
    state.apiDelete.mockRejectedValue(new Error('unlike-failed'))

    const wrapper = mountLikes(false)

    await flushPromises()
    await wrapper.get('.unlike-btn').trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('true')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.toastStore.error).toHaveBeenCalledWith('common.error')
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
  })

  it('does not restore the like count from a pending summary after unlike succeeds', async () => {
    state.getMyLikes.mockResolvedValue({
      items: [
        {
          id: '12',
          created_at: '2026-04-14T07:00:00.000Z',
          content: 'Like being removed',
          post_uuid: 'post-stale-like',
          post_title: 'Stale like post',
          like_count: 1,
          reply_count: 0,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    const pendingSummary = Promise.withResolvers<{ likes: number }>()
    state.getSummary.mockReturnValueOnce(pendingSummary.promise)
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mountLikes()

    await flushPromises()
    const summarySignal = state.getSummary.mock.calls[0]?.[0]?.signal as AbortSignal | undefined
    await wrapper.get('.unlike-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    pendingSummary.resolve({ likes: 1 })
    await flushPromises()

    expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('none')
    expect(summarySignal?.aborted).toBe(true)
    wrapper.unmount()
  })

  it('does not restore an unliked comment from a pending page load', async () => {
    const likedComment = {
      id: '13',
      created_at: '2026-04-14T08:00:00.000Z',
      content: 'Like removed during pagination',
      post_uuid: 'post-pending-page',
      post_title: 'Pending page post',
      like_count: 1,
      reply_count: 0,
    }
    const pendingPage = Promise.withResolvers<{
      items: Array<typeof likedComment>
      has_more: boolean
      next_cursor: string | null
    }>()
    state.getMyLikes.mockResolvedValueOnce({
      items: [likedComment],
      has_more: true,
      next_cursor: 'next-page',
    })
    state.getMyLikes.mockReturnValueOnce(pendingPage.promise)
    state.getSummary.mockResolvedValue({ likes: 2 })
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mountLikes(false)

    await flushPromises()
    await wrapper.get('.load-more-section-stub').trigger('click')
    await vi.waitFor(() => expect(state.getMyLikes).toHaveBeenCalledTimes(2))

    await wrapper.get('.unlike-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)

    const pendingPageSignal = state.getMyLikes.mock.calls[1]?.[1]?.signal as AbortSignal | undefined

    pendingPage.resolve({ items: [likedComment], has_more: false, next_cursor: null })
    await flushPromises()

    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(pendingPageSignal?.aborted).toBe(true)
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })
})
