import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CursorCollectionResponse, RequestConfig } from '@/api/client'
import type { MyLikeHistoryItem } from '@/api/historyService'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { assertUuidV7String } from '@/types/publicId'

enableAutoUnmount(afterEach)

type LikesSummary = { likes?: number | null }

const pageSize = ref(20)
const locale = ref('en')
const authState = reactive<{ user: { id: string } | null }>({ user: { id: 'user-a' } })

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  apiDelete: vi.fn(),
  getMyLikes: vi.fn(),
  getSummary: vi.fn<(config?: RequestConfig) => Promise<LikesSummary>>(),
  getStats: vi.fn<(config?: RequestConfig) => Promise<LikesSummary>>(),
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    locale,
    t: (key: string) => key,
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

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: vi.fn((value: string | null | undefined) => `relative:${value ?? 'none'}`),
}))

vi.mock('@/components/profile/ProfileTabHeader.vue', () => ({
  default: {
    template: '<div class="profile-tab-header-stub" />',
  },
}))

vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    props: ['total', 'loading', 'errorMessage'],
    emits: ['load-more'],
    template:
      '<button class="load-more-section-stub" :data-total="total" :data-error="errorMessage" :disabled="loading" @click="$emit(\'load-more\')" />',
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

const RemovalDialogStub = {
  name: 'RemovalDialogStub',
  props: ['isOpen'],
  emits: ['confirm', 'update:isOpen'],
  template:
    '<div v-if="isOpen" role="alertdialog"><button type="button" class="refresh-confirm" @click="$emit(\'confirm\')">Confirm</button></div>',
}

function mountWithUnlikeDialog() {
  return mount(ProfileLikesTab, {
    props: { showHeader: false },
    global: {
      mocks: { $t: (key: string) => `${locale.value}:${key}` },
      stubs: {
        Heart: true,
        MessageCircle: true,
        HeartOff: true,
        ConfirmDialog: {
          props: ['isOpen'],
          emits: ['update:isOpen', 'confirm'],
          template:
            '<button v-if="isOpen" class="confirm-dialog-confirm" @click="$emit(\'confirm\'); $emit(\'update:isOpen\', false)" />',
        },
      },
    },
  })
}

describe('ProfileLikesTab', () => {
  it.each(['removed', 'empty', 'retained', 'failed'] as const)(
    'keeps the removal confirmation consistent when a refresh is %s',
    async (result) => {
      const first = {
        id: 'comment-1',
        comment_id: 'comment-1',
        content: 'First comment',
        created_at: '2026-04-14T00:00:00Z',
        favorited_at: '2026-04-14T00:00:00Z',
        liked_at: '2026-04-14T00:00:00Z',
        post_id: 'post-1',
      }
      const sibling = { ...first, id: 'comment-2', comment_id: 'comment-2', content: 'Sibling' }
      const page = (items: (typeof first)[]) => ({ items, has_more: false, next_cursor: null })
      state.getMyLikes.mockResolvedValueOnce(page([first, sibling]))
      if (result === 'failed') state.getMyLikes.mockRejectedValueOnce(new Error('offline'))
      else
        state.getMyLikes.mockResolvedValueOnce(
          page(result === 'empty' ? [] : result === 'retained' ? [first, sibling] : [sibling])
        )
      state.getSummary.mockResolvedValue({ likes: 2 })
      const wrapper = mount(ProfileLikesTab, {
        attachTo: document.body,
        global: {
          mocks: { $t: (key: string) => key },
          stubs: {
            ConfirmDialog: RemovalDialogStub,
            AsyncComponentWrapper: RemovalDialogStub,
          },
        },
      })
      await flushPromises()
      await wrapper.get('.unlike-btn').trigger('click')
      wrapper.get<HTMLButtonElement>('.refresh-confirm').element.focus()
      pageSize.value = 30
      await flushPromises()

      const removed = result === 'removed' || result === 'empty'
      expect(wrapper.find('[role="alertdialog"]').exists()).toBe(!removed)
      const target = removed
        ? result === 'empty'
          ? wrapper.element
          : wrapper.get('.unlike-btn').element
        : wrapper.get('.refresh-confirm').element
      expect(document.activeElement).toBe(target)
      wrapper.getComponent(RemovalDialogStub).vm.$emit('confirm')
      await flushPromises()
      expect(state.apiDelete).toHaveBeenCalledTimes(removed ? 0 : 1)
      wrapper.unmount()
    }
  )

  beforeEach(() => {
    pageSize.value = 20
    locale.value = 'en'
    authState.user = { id: 'user-a' }
    transitionAuthSessionScope('user-a')
    state.routerPush.mockReset()
    state.apiDelete.mockReset()
    state.getMyLikes.mockReset()
    state.getSummary.mockReset()
    state.getStats.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
  })

  it('updates the unlike label on existing likes when the locale changes', async () => {
    state.getMyLikes.mockResolvedValue({
      items: [{ id: 'first', content: 'First' }],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ likes: 1 })
    const wrapper = mountWithUnlikeDialog()
    await flushPromises()
    expect(wrapper.get('.unlike-btn').text()).toBe('en:profile.unlike')

    locale.value = 'zh'
    await nextTick()

    expect(wrapper.get('.unlike-btn').text()).toBe('zh:profile.unlike')
    expect(state.getMyLikes).toHaveBeenCalledTimes(1)
    expect(state.getSummary).toHaveBeenCalledTimes(1)
  })

  it('ignores likes loaded by the previous account after a session switch', async () => {
    const stale = Promise.withResolvers<{
      items: Array<Record<string, unknown>>
      has_more: boolean
      next_cursor: string | null
    }>()
    state.getMyLikes.mockReturnValueOnce(stale.promise).mockResolvedValueOnce({
      items: [
        {
          id: 'new-account-like',
          content: 'New account liked comment',
          post_uuid: 'new-account-post',
          created_at: '2026-04-14T05:00:00.000Z',
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ likes: 1 })

    const wrapper = mount(ProfileLikesTab, {
      props: { showHeader: false },
      global: {
        mocks: { $t: (key: string) => key },
        stubs: { AsyncComponentWrapper: true },
      },
    })
    await flushPromises()

    authState.user = { id: 'user-b' }
    transitionAuthSessionScope('user-b')
    await nextTick()
    const staleConfig = state.getMyLikes.mock.calls[0]?.[1]
    expect(staleConfig?.signal?.aborted).toBe(true)

    stale.resolve({
      items: [
        {
          id: 'old-account-like',
          content: 'Old account liked comment',
          post_uuid: 'old-account-post',
          created_at: '2026-04-14T04:00:00.000Z',
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    await flushPromises()

    expect(wrapper.text()).toContain('New account liked comment')
    expect(wrapper.text()).not.toContain('Old account liked comment')
    wrapper.unmount()
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores an unlike from a previous session of the same account (%s)',
    async (outcome) => {
      const pending = Promise.withResolvers<void>()
      state.apiDelete.mockReturnValueOnce(pending.promise)
      state.getMyLikes.mockResolvedValue({
        items: [{ id: 'shared', content: 'Still liked' }],
        has_more: false,
        next_cursor: null,
      })
      state.getSummary.mockResolvedValue({ likes: 1 })
      const wrapper = mountWithUnlikeDialog()
      await flushPromises()
      await wrapper.get('.unlike-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')

      transitionAuthSessionScope('user-a')
      await flushPromises()
      expect(state.apiDelete.mock.calls[0]?.[1].signal.aborted).toBe(true)
      if (outcome === 'resolve') pending.resolve()
      else pending.reject(new Error('Late unlike failure'))
      await flushPromises()

      expect(state.getMyLikes).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.comment-text').text()).toBe('Still liked')
      expect(wrapper.get('.unlike-btn').attributes('disabled')).toBeUndefined()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('normalizes liked comment history, routes to the post, and removes likes after confirm', async () => {
    state.getMyLikes.mockResolvedValue({
      items: [
        {
          comment_id: 10,
          liked_at: '2026-04-14T03:00:00.000Z',
          comment_content: 'Liked comment body',
          post_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478b010',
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

    const wrapper = mount(ProfileLikesTab, {
      props: {
        showHeader: false,
      },
      global: {
        mocks: {
          $t: (key: string) => key,
        },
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

    await flushPromises()

    expect(wrapper.text()).toContain('Liked comment body')
    expect(wrapper.text()).toContain('Liked post')
    expect(wrapper.text()).toContain('relative:2026-04-14T03:00:00.000Z')

    await wrapper.get('.post-link').trigger('click')
    expect(state.routerPush).toHaveBeenCalledWith('/post/0195fe30-6f9d-7f31-9e6f-c9a5c478b010')

    await wrapper.get('.unlike-btn').trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('true')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.apiDelete).toHaveBeenCalledWith(
      '10',
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        skipErrorToast: true,
      })
    )
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(state.toastStore.success).toHaveBeenCalledWith('profile.unlikeSuccess')
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it.each([
    { target: 'same item', index: 0 },
    { target: 'another item', index: 1 },
  ] as const)(
    'blocks a second unlike for the $target while the first request is pending and restores controls after completion',
    async ({ index }) => {
      const pending = Promise.withResolvers<void>()
      state.getMyLikes.mockResolvedValue({
        items: [
          {
            id: 'first-like',
            content: 'First liked comment',
            post_uuid: 'post-first',
            created_at: '2026-04-14T04:00:00.000Z',
          },
          {
            id: 'second-like',
            content: 'Second liked comment',
            post_uuid: 'post-second',
            created_at: '2026-04-14T05:00:00.000Z',
          },
        ],
        has_more: false,
        next_cursor: null,
      })
      state.getSummary.mockResolvedValue({ likes: 2 })
      state.apiDelete.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined)

      const wrapper = mountWithUnlikeDialog()
      await flushPromises()
      await wrapper.findAll('.unlike-btn')[0]!.trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')

      expect(wrapper.find('.confirm-dialog-confirm').exists()).toBe(false)
      expect(state.apiDelete).toHaveBeenCalledTimes(1)
      const requestSignal = state.apiDelete.mock.calls[0]?.[1]?.signal
      const buttons = wrapper.findAll('.unlike-btn')
      expect(buttons).toHaveLength(2)
      expect(buttons.every((button) => button.attributes('aria-disabled') === 'true')).toBe(true)

      await buttons[index]!.trigger('click')
      expect(wrapper.find('.confirm-dialog-confirm').exists()).toBe(false)
      expect(state.apiDelete).toHaveBeenCalledTimes(1)
      expect(requestSignal?.aborted).toBe(false)

      pending.resolve()
      await flushPromises()

      const remainingButtons = wrapper.findAll('.unlike-btn')
      expect(
        remainingButtons.every((button) => button.attributes('aria-disabled') === undefined)
      ).toBe(true)
      expect(state.toastStore.success).toHaveBeenCalledTimes(1)

      await remainingButtons[0]!.trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      await flushPromises()

      expect(state.apiDelete).toHaveBeenCalledTimes(2)
      expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    }
  )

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

    const wrapper = mount(ProfileLikesTab, {
      props: {
        showHeader: false,
      },
      global: {
        mocks: {
          $t: (key: string) => key,
        },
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

    await flushPromises()
    await wrapper.get('.unlike-btn').trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('true')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.toastStore.error).toHaveBeenCalledWith('common.error')
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
    expect(wrapper.get('.unlike-btn').attributes('disabled')).toBeUndefined()
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores an unlike request that settles after unmount (%s)',
    async (outcome) => {
      const pending = Promise.withResolvers<void>()
      state.getMyLikes.mockResolvedValue({
        items: [
          {
            id: 'pending-unlike',
            created_at: '2026-04-14T04:00:00.000Z',
            content: 'Pending unlike',
            post_uuid: 'post-pending-unlike',
          },
        ],
        has_more: false,
        next_cursor: null,
      })
      state.getSummary.mockResolvedValue({ likes: 1 })
      state.apiDelete.mockReturnValueOnce(pending.promise)

      const wrapper = mount(ProfileLikesTab, {
        props: { showHeader: false },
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

      await flushPromises()
      await wrapper.get('.unlike-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      await flushPromises()

      const config = state.apiDelete.mock.calls[0]?.[1]
      expect(config?.signal?.aborted).toBe(false)
      wrapper.unmount()
      expect(config?.signal?.aborted).toBe(false)

      if (outcome === 'resolve') {
        pending.resolve()
      } else {
        pending.reject(new Error('late unlike failure'))
      }
      await flushPromises()

      expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('refreshes the summary after unlike and ignores a superseded summary response', async () => {
    const staleSummary = Promise.withResolvers<LikesSummary>()
    state.getMyLikes.mockResolvedValue({
      items: [
        {
          id: 'summary-race-like',
          created_at: '2026-04-14T06:00:00.000Z',
          content: 'Summary race',
          post_uuid: 'post-summary-race',
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockReturnValueOnce(staleSummary.promise).mockResolvedValueOnce({ likes: 0 })
    state.apiDelete.mockResolvedValueOnce(undefined)

    const wrapper = mountWithUnlikeDialog()

    await flushPromises()
    await wrapper.get('.unlike-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(Reflect.get(wrapper.vm, 'total')).toBe(0)
    expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('empty')
    expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
    staleSummary.resolve({ likes: 99 })
    await flushPromises()
    expect(Reflect.get(wrapper.vm, 'total')).toBe(0)
    expect(state.toastStore.success).toHaveBeenCalledWith('profile.unlikeSuccess')
    wrapper.unmount()
  })

  describe('pagination retries', () => {
    const firstPage = {
      items: [{ id: 'first', content: 'First' }],
      has_more: true,
      next_cursor: 'next',
    }

    beforeEach(() => {
      state.getMyLikes.mockResolvedValue(firstPage)
      state.getSummary.mockResolvedValue({ likes: 2 })
    })

    async function unlikeLastVisibleComment() {
      const wrapper = mountWithUnlikeDialog()
      await flushPromises()
      state.apiDelete.mockResolvedValueOnce(undefined)
      state.getSummary.mockResolvedValueOnce({ likes: 1 })
      await wrapper.get('.unlike-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      await flushPromises()
      return wrapper
    }

    it('keeps pagination available after unliking the last visible comment', async () => {
      const wrapper = await unlikeLastVisibleComment()
      expect(wrapper.find('.comment-text').exists()).toBe(false)
      expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
      state.getMyLikes.mockRejectedValueOnce(new Error('Page failed')).mockResolvedValueOnce({
        items: [{ id: 'second', content: 'Second' }],
        has_more: false,
        next_cursor: null,
      })

      const button = wrapper.get('.load-more-section-stub')
      await button.trigger('click')
      await flushPromises()
      expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
      expect(button.attributes('data-error')).toBe('en:journal.browse.moreRetryHint')
      await button.trigger('click')
      await flushPromises()

      expect(state.getMyLikes.mock.calls.slice(1).map(([options]) => options)).toEqual([
        { limit: 20, cursor: 'next' },
        { limit: 20, cursor: 'next' },
      ])
      expect(wrapper.get('.comment-text').text()).toBe('Second')
      expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
    })

    it('can refresh and resume paging after unliking the last visible comment', async () => {
      const wrapper = await unlikeLastVisibleComment()
      state.getMyLikes.mockRejectedValueOnce(new Error('Refresh failed')).mockResolvedValueOnce({
        items: [{ id: 'second', content: 'Second' }],
        has_more: false,
        next_cursor: null,
      })

      pageSize.value = 30
      await flushPromises()
      expect(state.getMyLikes.mock.lastCall?.[0]).toEqual({ limit: 30, cursor: null })
      expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
      const button = wrapper.get('.load-more-section-stub')
      expect(button.attributes('data-error')).toBeUndefined()
      await button.trigger('click')
      await flushPromises()

      expect(state.getMyLikes.mock.lastCall?.[0]).toEqual({ limit: 30, cursor: 'next' })
      expect(wrapper.get('.comment-text').text()).toBe('Second')
    })

    it('keeps initial failures in the list error state', async () => {
      state.getMyLikes.mockRejectedValueOnce(new Error('Initial load failed'))
      const wrapper = mountWithUnlikeDialog()
      await flushPromises()

      expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('error')
      expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
    })

    it('keeps loaded likes and retries a failed page from the same cursor', async () => {
      const wrapper = mountWithUnlikeDialog()
      await flushPromises()
      const retry = Promise.withResolvers<unknown>()
      state.getMyLikes
        .mockRejectedValueOnce(new Error('Page failed'))
        .mockReturnValueOnce(retry.promise)
      const button = wrapper.get('.load-more-section-stub')
      await button.trigger('click')
      await flushPromises()

      expect(wrapper.get('.comment-text').text()).toBe('First')
      expect(button.attributes('data-error')).toBe('en:journal.browse.moreRetryHint')
      expect(button.attributes('disabled')).toBeUndefined()

      await button.trigger('click')
      expect(button.attributes('data-error')).toBeUndefined()
      expect(button.attributes('disabled')).toBe('')
      expect(state.getMyLikes.mock.calls.slice(1).map(([options]) => options)).toEqual([
        { limit: 20, cursor: 'next' },
        { limit: 20, cursor: 'next' },
      ])

      retry.resolve({ items: [{ id: 'second', content: 'Second' }], has_more: false })
      await flushPromises()
      expect(wrapper.findAll('.comment-text').map((item) => item.text())).toEqual([
        'First',
        'Second',
      ])
      expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
    })

    it.each(['resolve', 'reject'] as const)(
      'hides pagination during refresh and ignores an old page that %ss later',
      async (outcome) => {
        const wrapper = mountWithUnlikeDialog()
        await flushPromises()
        const older = Promise.withResolvers<typeof firstPage>()
        const refresh = Promise.withResolvers<typeof firstPage>()
        state.getMyLikes.mockReturnValueOnce(older.promise).mockReturnValueOnce(refresh.promise)
        await wrapper.get('.load-more-section-stub').trigger('click')
        const config: RequestConfig | undefined = state.getMyLikes.mock.calls[1]?.[1]
        pageSize.value = 30
        await nextTick()

        expect(config?.signal?.aborted).toBe(true)
        expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
        expect(Reflect.get(wrapper.vm, 'isLoadingMore')).toBe(false)
        refresh.resolve({
          items: [{ id: 'current', content: 'Current' }],
          has_more: true,
          next_cursor: 'current-next',
        })
        await flushPromises()
        if (outcome === 'resolve') older.resolve(firstPage)
        else older.reject(new Error('Aborted page failed'))
        await flushPromises()

        const button = wrapper.get('.load-more-section-stub')
        expect(button.attributes('data-error')).toBeUndefined()
        expect(wrapper.findAll('.comment-text').map((item) => item.text())).toEqual(['Current'])
        await button.trigger('click')
        expect(state.getMyLikes.mock.lastCall?.[0]).toEqual({ limit: 30, cursor: 'current-next' })
      }
    )

    it('clears a failed page on session change', async () => {
      const wrapper = mountWithUnlikeDialog()
      await flushPromises()
      state.getMyLikes.mockRejectedValueOnce(new Error('Page failed'))
      await wrapper.get('.load-more-section-stub').trigger('click')
      await flushPromises()
      expect(wrapper.get('.load-more-section-stub').attributes('data-error')).toBeTruthy()

      transitionAuthSessionScope('user-b')
      authState.user = { id: 'user-b' }
      await flushPromises()

      expect(wrapper.get('.load-more-section-stub').attributes('data-error')).toBeUndefined()
    })
  })

  it('continues from the loaded cursor with the new page size after a failed refresh', async () => {
    state.getMyLikes
      .mockResolvedValueOnce({
        items: [{ id: 'first', content: 'First' }],
        has_more: true,
        next_cursor: 'next',
      })
      .mockRejectedValueOnce(new Error('Refresh failed'))
      .mockResolvedValueOnce({
        items: [{ id: 'second', content: 'Second' }],
        has_more: false,
        next_cursor: null,
      })
    state.getSummary.mockResolvedValue({ likes: 2 })
    const wrapper = mountWithUnlikeDialog()
    await flushPromises()

    pageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.comment-text').text()).toBe('First')
    expect(wrapper.get('.load-more-section-stub').attributes('data-error')).toBeUndefined()

    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()
    expect(state.getMyLikes.mock.calls.map(([options]) => options)).toEqual([
      { limit: 20, cursor: null },
      { limit: 30, cursor: null },
      { limit: 30, cursor: 'next' },
    ])
    expect(wrapper.findAll('.comment-text').map((item) => item.text())).toEqual(['First', 'Second'])
  })

  it.each([
    { read: 'reload', removed: true },
    { read: 'pagination', removed: true },
    { read: 'reload', removed: false },
  ])(
    'reconciles an overlapping $read with an unlike (removed: $removed)',
    async ({ read, removed }) => {
      const first = { comment_id: 10, comment_content: 'First', liked_at: '2026-04-14T03:00:00Z' }
      const page = { items: [first], has_more: true, next_cursor: 'next' }
      const pending = Promise.withResolvers<typeof page>()
      state.getMyLikes.mockResolvedValueOnce(page).mockReturnValueOnce(pending.promise)
      state.getSummary.mockResolvedValue({ likes: 12 })
      if (removed) state.apiDelete.mockResolvedValueOnce(undefined)
      else state.apiDelete.mockRejectedValueOnce(new Error('Unlike failed'))
      const wrapper = mountWithUnlikeDialog()
      await flushPromises()

      if (read === 'reload') pageSize.value = 30
      else await wrapper.get('.load-more-section-stub').trigger('click')
      await nextTick()
      expect(state.getMyLikes).toHaveBeenCalledTimes(2)
      await wrapper.get('.unlike-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      await flushPromises()
      expect(wrapper.find('.comment-text').exists()).toBe(!removed)

      pending.resolve({
        items: [first, { ...first, comment_id: 11, comment_content: 'Second' }],
        has_more: true,
        next_cursor: 'after-overlap',
      })
      await flushPromises()
      const texts = () => wrapper.findAll('.comment-text').map((item) => item.text())
      expect(texts()).toEqual(removed ? ['Second'] : ['First', 'Second'])

      state.getMyLikes.mockResolvedValueOnce({ items: [], has_more: false, next_cursor: null })
      await wrapper.get('.load-more-section-stub').trigger('click')
      await flushPromises()
      expect(state.getMyLikes.mock.calls[2]?.[0]).toEqual({
        limit: pageSize.value,
        cursor: 'after-overlap',
      })
      expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)

      state.getMyLikes.mockResolvedValueOnce(page)
      pageSize.value = 40
      await flushPromises()
      expect(texts()).toEqual(['First'])
    }
  )

  it.each(['content', 'comment_content'] as const)(
    'updates the rendered %s for the same liked comment after a page-size reset',
    async (contentField) => {
      const comment = {
        comment_id: 10,
        liked_at: '2026-04-14T03:00:00.000Z',
        [contentField]: 'Original liked comment',
        post_id: 'post-liked',
      }
      const page = { items: [comment], has_more: false, next_cursor: null }
      state.getMyLikes.mockResolvedValueOnce(page).mockResolvedValueOnce({
        ...page,
        items: [{ ...comment, [contentField]: 'Updated liked comment' }],
      })
      state.getSummary.mockResolvedValue({ likes: 1 })
      const wrapper = mount(ProfileLikesTab, {
        props: { showHeader: false },
        global: {
          mocks: { $t: (key: string) => key },
          stubs: { AsyncComponentWrapper: true },
        },
      })
      await flushPromises()
      const row = wrapper.get('.timeline-item').element
      expect(wrapper.get('.comment-text').text()).toBe('Original liked comment')

      pageSize.value = 30
      await flushPromises()

      expect(wrapper.get('.timeline-item').element).toBe(row)
      expect(wrapper.get('.comment-text').text()).toBe('Updated liked comment')
    }
  )

  describe('known counts around unlike and summary requests', () => {
    const firstComment: MyLikeHistoryItem = {
      comment_id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478b001'),
      liked_at: '2026-04-14T05:00:00.000Z',
      comment_content: 'First liked comment',
    }
    const remainingComment: MyLikeHistoryItem = {
      comment_id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478b002'),
      liked_at: '2026-04-14T06:00:00.000Z',
      comment_content: 'Remaining liked comment',
    }
    const firstPage: CursorCollectionResponse<MyLikeHistoryItem> = {
      items: [firstComment, remainingComment],
      has_more: true,
      next_cursor: 'next-liked-page',
    }

    beforeEach(() => {
      state.getMyLikes.mockResolvedValue(firstPage)
      state.getSummary.mockResolvedValue({ likes: 40 })
    })

    it('keeps the confirmed total when a reset finishes before the unlike response', async () => {
      const pendingUnlike = Promise.withResolvers<void>()
      const finalSummary = Promise.withResolvers<LikesSummary>()
      let writeStarted = false
      let writeSettled = false
      state.apiDelete.mockImplementationOnce(async () => {
        writeStarted = true
        await pendingUnlike.promise
        writeSettled = true
      })
      state.getSummary.mockImplementation(async () => {
        if (writeSettled) return finalSummary.promise
        return { likes: writeStarted ? 39 : 40 }
      })
      const wrapper = mountWithUnlikeDialog()
      await flushPromises()
      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')

      await wrapper.get('.unlike-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      state.getMyLikes.mockResolvedValueOnce({
        items: [remainingComment],
        has_more: true,
        next_cursor: 'after-reset',
      } satisfies CursorCollectionResponse<MyLikeHistoryItem>)
      pageSize.value = 30
      await flushPromises()

      expect(wrapper.findAll('.comment-text').map((item) => item.text())).toEqual([
        'Remaining liked comment',
      ])
      expect(state.getMyLikes).toHaveBeenLastCalledWith(
        { limit: 30, cursor: null },
        { signal: expect.any(AbortSignal), skipErrorToast: true }
      )
      expect.soft(state.getSummary).toHaveBeenCalledTimes(1)
      expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')
      expect(state.getStats).not.toHaveBeenCalled()
      expect(state.apiDelete).toHaveBeenCalledExactlyOnceWith(firstComment.comment_id, {
        signal: expect.any(AbortSignal),
        skipErrorToast: true,
      })
      expect(state.apiDelete.mock.calls[0]?.[1].signal.aborted).toBe(false)

      pendingUnlike.resolve()
      await flushPromises()

      expect.soft(state.getSummary).toHaveBeenCalledTimes(2)
      expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('39')
      expect(wrapper.get('.comment-text').text()).toBe('Remaining liked comment')
      expect(wrapper.find('.unlike-btn[aria-disabled="true"]').exists()).toBe(false)
      finalSummary.reject(new Error('Final summary unavailable'))
      await flushPromises()

      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('39')
      expect(state.apiDelete).toHaveBeenCalledTimes(1)
      expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('profile.unlikeSuccess')
      expect(state.toastStore.error).not.toHaveBeenCalled()
    })

    it.each(['summary', 'stats'] as const)(
      'resumes a cancelled %s read after unliking fails',
      async (stage) => {
        const pendingCount = Promise.withResolvers<LikesSummary>()
        const pendingUnlike = Promise.withResolvers<void>()
        let refreshing = false
        let writeSettled = false
        state.getSummary.mockImplementation(async () => {
          if (!refreshing || writeSettled) return { likes: 40 }
          return stage === 'summary' ? pendingCount.promise : {}
        })
        state.getStats.mockImplementation(() => pendingCount.promise)
        state.apiDelete.mockImplementationOnce(async () => {
          try {
            await pendingUnlike.promise
          } finally {
            writeSettled = true
          }
        })
        const wrapper = mountWithUnlikeDialog()
        await flushPromises()
        refreshing = true
        pageSize.value = 30
        await flushPromises()
        const previousConfig =
          stage === 'summary'
            ? state.getSummary.mock.lastCall?.[0]
            : state.getStats.mock.lastCall?.[0]
        expect(previousConfig).toEqual({ signal: expect.any(AbortSignal), skipErrorToast: true })
        expect(previousConfig?.signal?.aborted).toBe(false)

        await wrapper.get('.unlike-btn').trigger('click')
        await wrapper.get('.confirm-dialog-confirm').trigger('click')
        expect(previousConfig?.signal?.aborted).toBe(true)
        pendingCount.resolve({ likes: 999 })
        await flushPromises()
        expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')

        pendingUnlike.reject(new Error('Unlike failed'))
        await flushPromises()

        expect.soft(state.getSummary).toHaveBeenCalledTimes(3)
        expect(state.getStats).toHaveBeenCalledTimes(stage === 'stats' ? 1 : 0)
        expect.soft(state.getSummary.mock.lastCall?.[0]?.signal).not.toBe(previousConfig?.signal)
        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')
        expect(wrapper.findAll('.comment-text').map((item) => item.text())).toEqual([
          'First liked comment',
          'Remaining liked comment',
        ])
        expect(state.apiDelete).toHaveBeenCalledTimes(1)
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).toHaveBeenCalledTimes(1)
      }
    )

    it.each(['missing count', 'failure', 'zero count'] as const)(
      'keeps the known count through pending fallback stats and handles %s',
      async (outcome) => {
        const pendingStats = Promise.withResolvers<LikesSummary>()
        const wrapper = mountWithUnlikeDialog()
        await flushPromises()
        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')
        state.getSummary.mockResolvedValue({})
        state.getStats.mockReturnValueOnce(pendingStats.promise)
        pageSize.value = 30
        await flushPromises()

        expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')
        expect(state.getSummary).toHaveBeenCalledTimes(2)
        expect(state.getStats).toHaveBeenCalledExactlyOnceWith(state.getSummary.mock.lastCall?.[0])
        if (outcome === 'failure') pendingStats.reject(new Error('Fallback stats unavailable'))
        else pendingStats.resolve(outcome === 'zero count' ? { likes: 0 } : {})
        await flushPromises()

        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe(
          outcome === 'zero count' ? '0' : '40'
        )
        expect(state.getMyLikes).toHaveBeenLastCalledWith(
          { limit: 30, cursor: null },
          { signal: expect.any(AbortSignal), skipErrorToast: true }
        )
        expect(state.apiDelete).not.toHaveBeenCalled()
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )

    it.each(['missing count', 'failure'] as const)(
      'uses the loaded row count when no count has been known and fallback stats return %s',
      async (outcome) => {
        state.getSummary.mockResolvedValue({})
        if (outcome === 'failure')
          state.getStats.mockRejectedValueOnce(new Error('Stats unavailable'))
        else state.getStats.mockResolvedValueOnce({})
        const wrapper = mountWithUnlikeDialog()
        await flushPromises()

        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('2')
        expect(wrapper.findAll('.comment-text')).toHaveLength(2)
        expect(state.getSummary).toHaveBeenCalledTimes(1)
        expect(state.getStats).toHaveBeenCalledTimes(1)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )
  })

  it.each(['failure', 'missing count'] as const)(
    'updates the unknown total after a page size reset when the next count ends with %s',
    async (outcome) => {
      const comments: MyLikeHistoryItem[] = [1, 2, 3, 4].map((index) => ({
        comment_id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478b00' + index),
        liked_at: '2026-04-14T05:00:00.000Z',
        comment_content: 'Liked comment ' + index,
      }))
      state.getMyLikes.mockResolvedValueOnce({
        items: comments.slice(0, 2),
        has_more: true,
        next_cursor: 'initial-next-page',
      } satisfies CursorCollectionResponse<MyLikeHistoryItem>)
      state.getSummary.mockRejectedValueOnce(new Error('Initial summary unavailable'))
      state.getStats.mockResolvedValue({})
      const wrapper = mountWithUnlikeDialog()
      await flushPromises()
      expect(wrapper.findAll('.comment-text')).toHaveLength(2)
      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('2')

      const pendingSummary = Promise.withResolvers<LikesSummary>()
      state.getSummary.mockReturnValueOnce(pendingSummary.promise)
      state.getMyLikes.mockResolvedValueOnce({
        items: comments,
        has_more: true,
        next_cursor: 'after-reset',
      } satisfies CursorCollectionResponse<MyLikeHistoryItem>)
      pageSize.value = 30
      await flushPromises()

      expect(state.getMyLikes).toHaveBeenCalledTimes(2)
      expect(state.getMyLikes).toHaveBeenLastCalledWith(
        { limit: 30, cursor: null },
        { signal: expect.any(AbortSignal), skipErrorToast: true }
      )
      expect(wrapper.findAll('.comment-text').map((item) => item.text())).toEqual([
        'Liked comment 1',
        'Liked comment 2',
        'Liked comment 3',
        'Liked comment 4',
      ])
      expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('4')
      expect(state.getSummary).toHaveBeenCalledTimes(2)
      expect(state.getStats).not.toHaveBeenCalled()

      if (outcome === 'failure') pendingSummary.reject(new Error('Current summary unavailable'))
      else pendingSummary.resolve({})
      await flushPromises()

      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('4')
      expect(wrapper.findAll('.comment-text')).toHaveLength(4)
      expect(state.getSummary).toHaveBeenCalledTimes(2)
      expect(state.getStats).toHaveBeenCalledTimes(outcome === 'missing count' ? 1 : 0)
      expect(state.apiDelete).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  describe('summary requests', () => {
    beforeEach(() => {
      state.getMyLikes.mockResolvedValue({
        items: [
          {
            id: 'summary-like',
            content: 'Summary like',
            created_at: '2026-04-14T03:00:00.000Z',
            post_uuid: 'post-summary',
          },
        ],
        has_more: true,
        next_cursor: 'summary-next',
      })
      state.getSummary.mockResolvedValue({ likes: 12 })
    })

    function mountLikesTab() {
      return mount(ProfileLikesTab, {
        props: { showHeader: false },
        global: {
          mocks: { $t: (key: string) => key },
          stubs: { AsyncComponentWrapper: true },
        },
      })
    }

    describe.each(['page size reset', 'unmount'] as const)('after %s', (transition) => {
      it.each([
        { stage: 'summary', outcome: 'count' },
        { stage: 'summary', outcome: 'failure' },
        { stage: 'stats', outcome: 'count' },
        { stage: 'stats', outcome: 'failure' },
      ] as const)('ignores the old $stage request with $outcome', async ({ stage, outcome }) => {
        const pending = Promise.withResolvers<LikesSummary>()
        if (stage === 'summary') {
          state.getSummary.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ likes: 12 })
        } else {
          state.getSummary.mockResolvedValueOnce({}).mockResolvedValueOnce({ likes: 12 })
          state.getStats.mockReturnValueOnce(pending.promise)
        }

        const wrapper = mountLikesTab()
        await flushPromises()
        const config =
          stage === 'summary'
            ? state.getSummary.mock.calls[0]?.[0]
            : state.getStats.mock.calls[0]?.[0]
        const initialSummaryCalls = state.getSummary.mock.calls.length

        if (transition === 'page size reset') {
          pageSize.value = 30
          await nextTick()
          await flushPromises()
        } else {
          wrapper.unmount()
        }

        const publishedTotal: unknown = Reflect.get(wrapper.vm, 'total')
        expect.soft(config?.signal?.aborted).toBe(true)
        expect(publishedTotal).toBe(transition === 'page size reset' ? 12 : null)

        if (outcome === 'failure') {
          pending.reject(new Error('Old request failed'))
        } else {
          pending.resolve(stage === 'summary' ? { likes: 99 } : { likes: 99 })
        }
        await flushPromises()

        expect(Reflect.get(wrapper.vm, 'total')).toBe(publishedTotal)
        expect(state.getSummary).toHaveBeenCalledTimes(
          transition === 'page size reset' ? initialSummaryCalls + 1 : initialSummaryCalls
        )
        expect(state.getStats).toHaveBeenCalledTimes(stage === 'stats' ? 1 : 0)
        expect(config?.signal?.aborted).toBe(true)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      })
    })
  })
})
