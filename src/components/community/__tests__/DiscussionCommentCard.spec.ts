import { flushPromises, mount } from '@vue/test-utils'
import { h, reactive, toRefs } from 'vue'
import { routeLocationKey } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiscussionComment } from '@/api/discussionService'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import {
  hasActiveUpdateBlockers,
  resetUpdateBlockersForTest,
} from '@/utils/app-update/updateBlockers'
import { discussionCommentTreeContextKey } from '../discussionCommentTreeContext'

const state = vi.hoisted(() => {
  class MockApiError extends Error {}

  return {
    ApiError: MockApiError,
    discussionService: {
      getComments: vi.fn(),
      likeComment: vi.fn().mockResolvedValue(undefined),
      unlikeComment: vi.fn().mockResolvedValue(undefined),
      deleteComment: vi.fn().mockResolvedValue(undefined),
      reportComment: vi.fn().mockResolvedValue(undefined),
      getCommentReplies: vi
        .fn()
        .mockResolvedValue({ items: [], has_more: false, next_cursor: null }),
    },
    copyToClipboard: vi.fn().mockResolvedValue(true),
    replyFormFocus: vi.fn(),
    replyFormSetContent: vi.fn(),
    authStore: {
      user: {
        id: 'viewer-1',
        is_admin: false,
        roles: [],
      },
      isAuthenticated: true,
    },
    toastStore: {
      warning: vi.fn(),
      error: vi.fn(),
      success: vi.fn(),
    },
  }
})

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('pinia', () => ({
  storeToRefs: <T extends object>(store: T) => toRefs(store),
}))

vi.mock('@/stores', () => {
  const authStore = reactive(state.authStore)
  state.authStore = authStore as typeof state.authStore
  return {
    useAuthStore: () => authStore,
    useToastStore: () => state.toastStore,
  }
})

vi.mock('@/api', () => ({
  discussionService: state.discussionService,
  ApiError: state.ApiError,
}))

vi.mock('@/utils/avatarPresentation', () => ({
  getAvatarFallbackLabel: vi.fn(() => 'A'),
}))

vi.mock('@/composables/useUserAvatar', () => ({
  getUserAvatarUrl: vi.fn(() => '/avatar.png'),
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: vi.fn(() => 'just now'),
}))

vi.mock('@/utils/modernAPIs', () => ({
  copyToClipboard: state.copyToClipboard,
}))

vi.mock('@/components/comment/shared', () => ({
  CommentThreadHeader: { template: '<header />' },
  CommentItemShell: {
    template: `
      <div class="comment-item-shell-stub">
        <slot name="badges" />
        <slot name="menu" />
        <slot />
        <slot name="actions" />
        <slot name="reply" />
        <slot name="replies" />
      </div>
    `,
  },
}))

vi.mock('../DiscussionCommentForm.vue', () => ({
  default: {
    props: ['replyToUsername'],
    emits: ['cancel', 'submitted'],
    methods: {
      focus: state.replyFormFocus,
      setContent: state.replyFormSetContent,
    },
    template: `
      <div class="discussion-comment-form-stub">
        <span class="reply-to-user">{{ replyToUsername }}</span>
        <button type="button" class="cancel-reply-btn" @click="$emit('cancel')">cancel</button>
        <button
          type="button"
          class="submit-reply-btn"
          @click="$emit('submitted', {
            id: 'discussion-reply-1',
            content: 'reply',
            created_at: '2026-04-14T00:00:00Z',
            user: { id: 'viewer-1', username: 'moderator', avatar_url: null }
          })"
        >
          submit
        </button>
      </div>
    `,
  },
}))

vi.mock('@/components/ui/Badge.vue', () => ({
  default: { template: '<span class="badge-stub"><slot /></span>' },
}))

vi.mock('@/components/ui/ConfirmDialog.vue', () => ({
  default: {
    props: ['isOpen'],
    emits: ['update:isOpen', 'confirm'],
    template: `
      <div v-if="isOpen" class="confirm-dialog-stub">
        <button
          type="button"
          class="confirm-delete-btn"
          @click="$emit('confirm'); $emit('update:isOpen', false)"
        >confirm</button>
      </div>
    `,
  },
}))

vi.mock('@/components/ui/Dialog.vue', () => ({
  default: {
    name: 'Dialog',
    props: ['isOpen'],
    emits: ['update:isOpen'],
    template: `
      <div v-if="isOpen" class="dialog-stub">
        <slot />
        <slot name="footer" />
      </div>
    `,
  },
}))

vi.mock('@/components/ui/Button.vue', () => ({
  default: {
    props: ['loading'],
    template: '<button class="button-stub"><slot /></button>',
  },
}))

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span class="animated-icon-stub" />' },
}))

import DiscussionCommentCard from '../DiscussionCommentCard.vue'
import DiscussionCommentList from '../DiscussionCommentList.vue'
import Button from '@/components/ui/Button.vue'
import Textarea from '@/components/ui/Textarea.vue'

function createComment(overrides: Partial<DiscussionComment> = {}): DiscussionComment {
  return {
    id: 'discussion-comment-1',
    discussion_id: 'discussion-1',
    content: 'Discussion hello',
    created_at: '2026-04-14T00:00:00Z',
    like_count: 1,
    reply_count: 0,
    is_liked: false,
    is_pinned: false,
    is_featured: false,
    replies: [],
    user: {
      id: 'author-1',
      username: 'alice',
      avatar_url: null,
    },
    ...overrides,
  }
}

function createContext() {
  return {
    onDeleted: vi.fn(),
    onLikeUpdated: vi.fn(),
    onRepliesLoaded: vi.fn(),
    onReplySubmitted: vi.fn(),
  }
}

function mountDiscussionCommentCard({
  comment = createComment(),
  props = {},
  context = createContext(),
} = {}) {
  const wrapper = mount(DiscussionCommentCard, {
    props: {
      comment,
      discussionId: 'discussion-1',
      ...props,
    },
    global: {
      directives: {
        clickOutside: {},
      },
      provide: {
        [discussionCommentTreeContextKey as symbol]: context,
      },
      mocks: {
        $t: (key: string) => key,
      },
    },
  })

  return { wrapper, context }
}

async function openReportDialog(wrapper: ReturnType<typeof mountDiscussionCommentCard>['wrapper']) {
  await wrapper.get('.menu-btn').trigger('click')
  await wrapper.findAll('.menu-item').at(-1)!.trigger('click')
}

async function openDeleteDialog() {
  state.authStore.user.is_admin = true
  const card = mountDiscussionCommentCard()
  await card.wrapper.get('.menu-btn').trigger('click')
  await card.wrapper.get('.menu-item.danger').trigger('click')
  return card
}

const likeActions = [
  { action: 'likeComment', initiallyLiked: false, confirmedCount: 5 },
  { action: 'unlikeComment', initiallyLiked: true, confirmedCount: 3 },
] as const

describe('DiscussionCommentCard', () => {
  beforeEach(() => {
    resetUpdateBlockersForTest()
    state.authStore.user = {
      id: 'viewer-1',
      is_admin: false,
      roles: [],
    }
    state.authStore.isAuthenticated = true
    transitionAuthSessionScope('viewer-1')
    state.copyToClipboard.mockReset().mockResolvedValue(true)
    state.replyFormFocus.mockReset()
    state.replyFormSetContent.mockReset()
    state.toastStore.warning.mockReset()
    state.toastStore.error.mockReset()
    state.toastStore.success.mockReset()
    state.discussionService.likeComment.mockReset().mockResolvedValue(undefined)
    state.discussionService.unlikeComment.mockReset().mockResolvedValue(undefined)
    state.discussionService.deleteComment.mockReset().mockResolvedValue(undefined)
    state.discussionService.reportComment.mockReset().mockResolvedValue(undefined)
    state.discussionService.getCommentReplies
      .mockReset()
      .mockResolvedValue({ items: [], has_more: false, next_cursor: null })
  })

  it('renders badges and omits removed moderation menu actions', async () => {
    state.authStore.user = {
      id: 'author-1',
      is_admin: false,
      roles: [],
    }

    const { wrapper } = mountDiscussionCommentCard({
      comment: createComment({
        is_pinned: true,
        is_featured: true,
      }),
      props: {
        discussionAuthorId: 'author-1',
      },
    })

    await wrapper.find('.menu-btn').trigger('click')
    const menuTexts = wrapper.findAll('.menu-item').map((item) => item.text())

    expect(wrapper.text()).toContain('comment.threadOwner')
    expect(wrapper.text()).toContain('comment.pinned')
    expect(wrapper.text()).toContain('comment.featured')
    expect(wrapper.findAll('.menu-item')).toHaveLength(3)
    expect(menuTexts.some((text) => text.includes('comment.pin'))).toBe(false)
    expect(menuTexts.some((text) => text.includes('comment.feature'))).toBe(false)
  })

  it('toggles likes, opens reply form, and surfaces guest guards', async () => {
    const { wrapper, context } = mountDiscussionCommentCard({
      props: {
        depth: 1,
        rootId: 'root-1',
      },
    })

    await wrapper.findAll('.action-btn')[0]!.trigger('click')
    expect(state.discussionService.likeComment).toHaveBeenCalledWith('discussion-comment-1', {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(context.onLikeUpdated).toHaveBeenCalledWith({
      commentId: 'discussion-comment-1',
      isLiked: true,
      likeCount: 2,
    })

    await wrapper.findAll('.action-btn')[1]!.trigger('click')
    await flushPromises()
    expect(state.replyFormSetContent).toHaveBeenCalledWith('@alice ')
    expect(state.replyFormFocus).toHaveBeenCalled()

    await wrapper.find('.submit-reply-btn').trigger('click')
    await flushPromises()
    expect(context.onReplySubmitted).toHaveBeenCalledWith({
      parentId: 'root-1',
      comment: expect.objectContaining({ id: 'discussion-reply-1' }),
    })

    state.authStore.isAuthenticated = false
    const { wrapper: guestWrapper } = mountDiscussionCommentCard()
    await (guestWrapper.vm as unknown as { handleLike: () => Promise<void> }).handleLike()
    ;(guestWrapper.vm as unknown as { handleReply: () => void }).handleReply()
    await flushPromises()
    expect(state.toastStore.warning).toHaveBeenCalledWith('comment.loginRequired')
    expect(guestWrapper.find('.discussion-comment-form-stub').exists()).toBe(false)
  })

  it('refocuses an open nested reply and only prefills the mention on a fresh form', async () => {
    const { wrapper } = mountDiscussionCommentCard({ props: { depth: 1, rootId: 'root-1' } })
    const reply = wrapper.get('.action-btn:not([aria-pressed])')
    await reply.trigger('click')
    await flushPromises()
    const form = wrapper.get('.discussion-comment-form-stub').element
    await reply.trigger('click')
    await flushPromises()
    expect(wrapper.get('.discussion-comment-form-stub').element).toBe(form)
    expect(state.replyFormSetContent).toHaveBeenCalledExactlyOnceWith('@alice ')
    expect(state.replyFormFocus).toHaveBeenCalledTimes(2)

    await wrapper.get('.cancel-reply-btn').trigger('click')
    expect(wrapper.find('.discussion-comment-form-stub').exists()).toBe(false)
    await reply.trigger('click')
    await flushPromises()
    expect(state.replyFormSetContent).toHaveBeenNthCalledWith(2, '@alice ')
    expect(state.replyFormFocus).toHaveBeenCalledTimes(3)
  })

  it.each(likeActions)(
    'keeps the refreshed count when a pending $action is already reflected in the comment',
    async ({ action, initiallyLiked, confirmedCount }) => {
      const pending = Promise.withResolvers<void>()
      state.discussionService[action].mockReturnValueOnce(pending.promise)
      const { wrapper, context } = mountDiscussionCommentCard({
        comment: createComment({ is_liked: initiallyLiked, like_count: 4, likes_count: 4 }),
      })
      await wrapper.get('button[aria-pressed]').trigger('click')
      await wrapper.setProps({
        comment: createComment({
          is_liked: !initiallyLiked,
          like_count: confirmedCount,
          likes_count: confirmedCount,
        }),
      })
      pending.resolve()
      await flushPromises()

      expect(context.onLikeUpdated).toHaveBeenCalledExactlyOnceWith({
        commentId: 'discussion-comment-1',
        isLiked: !initiallyLiked,
        likeCount: confirmedCount,
      })
      wrapper.unmount()
    }
  )

  it.each(likeActions)(
    'sends a single $action while the button is waiting',
    async ({ action, initiallyLiked }) => {
      const pending = Promise.withResolvers<void>()
      state.discussionService[action].mockReturnValueOnce(pending.promise)
      const { wrapper, context } = mountDiscussionCommentCard({
        comment: createComment({ is_liked: initiallyLiked }),
      })
      const button = wrapper.get<HTMLButtonElement>('button[aria-pressed]')
      await Promise.all([button.trigger('click'), button.trigger('click')])
      const disabledWhilePending = button.element.disabled
      pending.resolve()
      await flushPromises()

      expect(disabledWhilePending).toBe(true)
      expect(state.discussionService[action]).toHaveBeenCalledExactlyOnceWith(
        'discussion-comment-1',
        { signal: expect.any(AbortSignal), skipErrorToast: true }
      )
      expect(context.onLikeUpdated).toHaveBeenCalledTimes(1)
      expect(button.element.disabled).toBe(false)
      wrapper.unmount()
    }
  )

  it.each(likeActions)(
    'allows retrying a current $action failure',
    async ({ action, initiallyLiked }) => {
      const pending = Promise.withResolvers<void>()
      state.discussionService[action].mockReturnValueOnce(pending.promise)
      const { wrapper, context } = mountDiscussionCommentCard({
        comment: createComment({ is_liked: initiallyLiked }),
      })
      const button = wrapper.get<HTMLButtonElement>('button[aria-pressed]')
      await button.trigger('click')
      pending.reject(new state.ApiError('Request failed'))
      await flushPromises()

      expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('Request failed')
      expect(context.onLikeUpdated).not.toHaveBeenCalled()
      expect(button.element.disabled).toBe(false)
      await button.trigger('click')
      await flushPromises()
      expect(state.discussionService[action]).toHaveBeenCalledTimes(2)
      expect(context.onLikeUpdated).toHaveBeenCalledTimes(1)
      wrapper.unmount()
    }
  )

  it.each(
    likeActions.flatMap((action) =>
      (['account switch', 'same account return', 'unmount', 'different comment'] as const).flatMap(
        (change) =>
          (['success', 'failure'] as const).map((outcome) => ({ ...action, change, outcome }))
      )
    )
  )(
    'ignores a stale $action $outcome after $change',
    async ({ action, initiallyLiked, change, outcome }) => {
      const pending = Promise.withResolvers<void>()
      state.discussionService[action].mockReturnValueOnce(pending.promise)
      const { wrapper, context } = mountDiscussionCommentCard({
        comment: createComment({ is_liked: initiallyLiked }),
      })
      await wrapper.get('button[aria-pressed]').trigger('click')
      const signal = state.discussionService[action].mock.calls[0]?.[1]?.signal as
        AbortSignal | undefined

      if (change === 'unmount') wrapper.unmount()
      else if (change === 'different comment') {
        await wrapper.setProps({ comment: createComment({ id: 'another-comment' }) })
      } else {
        transitionAuthSessionScope('viewer-2')
        if (change === 'same account return') transitionAuthSessionScope('viewer-1')
      }
      if (outcome === 'success') pending.resolve()
      else pending.reject(new Error('Request failed'))
      await flushPromises()

      expect(context.onLikeUpdated).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(signal?.aborted).toBe(true)
      if (change !== 'unmount') wrapper.unmount()
    }
  )

  it('closes the delete confirmation when the target changes', async () => {
    const { wrapper } = await openDeleteDialog()
    expect(wrapper.find('.confirm-delete-btn').exists()).toBe(true)
    await wrapper.setProps({ comment: createComment({ id: 'another-comment' }) })
    expect(wrapper.find('.confirm-delete-btn').exists()).toBe(false)
    expect(state.discussionService.deleteComment).not.toHaveBeenCalled()
  })

  it.each(['new session', 'owner', 'lost role', 'signed out'])(
    'rejects a stale delete confirmation after %s even before the dialog rerenders',
    async (change) => {
      const { wrapper } = await openDeleteDialog()
      const confirm = wrapper.get('.confirm-delete-btn')
      if (change === 'new session') transitionAuthSessionScope('viewer-1')
      else if (change === 'owner') state.authStore.user.id = 'viewer-2'
      else if (change === 'lost role') {
        state.authStore.user.is_admin = false
        state.authStore.user.is_admin = true
      } else {
        state.authStore.isAuthenticated = false
        state.authStore.isAuthenticated = true
      }
      await confirm.trigger('click')
      expect(state.discussionService.deleteComment).not.toHaveBeenCalled()
      expect(wrapper.find('.confirm-delete-btn').exists()).toBe(false)

      await wrapper.get('.menu-btn').trigger('click')
      await wrapper.get('.menu-item.danger').trigger('click')
      await wrapper.get('.confirm-delete-btn').trigger('click')
      expect(state.discussionService.deleteComment).toHaveBeenCalledOnce()
      wrapper.unmount()
    }
  )

  it('prevents repeated deletion until a failed request can be retried', async () => {
    const pending = Promise.withResolvers<void>()
    state.discussionService.deleteComment.mockReturnValueOnce(pending.promise)
    const { wrapper, context } = await openDeleteDialog()
    const confirm = wrapper.get('.confirm-delete-btn')
    await Promise.all([confirm.trigger('click'), confirm.trigger('click')])
    expect
      .soft(state.discussionService.deleteComment)
      .toHaveBeenCalledExactlyOnceWith('discussion-comment-1', { signal: expect.any(AbortSignal) })

    await wrapper.get('.menu-btn').trigger('click')
    const retry = wrapper.get('.menu-item.danger')
    expect(retry.attributes('disabled')).toBeDefined()
    pending.reject(new Error('Request failed'))
    await flushPromises()
    expect(context.onDeleted).not.toHaveBeenCalled()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('comment.error.deleteFailed')

    await retry.trigger('click')
    await wrapper.get('.confirm-delete-btn').trigger('click')
    await flushPromises()
    expect(state.discussionService.deleteComment).toHaveBeenCalledTimes(2)
    expect(context.onDeleted).toHaveBeenCalledExactlyOnceWith('discussion-comment-1')
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.deleteSuccess')
  })

  it.each(
    (['same account return', 'unmount', 'different comment'] as const).flatMap((change) =>
      (['success', 'failure'] as const).map((outcome) => ({ change, outcome }))
    )
  )('ignores a stale deletion $outcome after $change', async ({ change, outcome }) => {
    const pending = Promise.withResolvers<void>()
    state.discussionService.deleteComment.mockReturnValueOnce(pending.promise)
    const { wrapper, context } = await openDeleteDialog()
    await wrapper.get('.confirm-delete-btn').trigger('click')
    expect(state.discussionService.deleteComment).toHaveBeenCalledTimes(1)
    const signal = state.discussionService.deleteComment.mock.calls[0]?.[1]?.signal as
      AbortSignal | undefined
    expect.soft(signal?.aborted).toBe(false)
    if (change === 'unmount') wrapper.unmount()
    else if (change === 'different comment') {
      await wrapper.setProps({ comment: createComment({ id: 'another-comment' }) })
    } else {
      transitionAuthSessionScope('viewer-2')
      transitionAuthSessionScope('viewer-1')
    }
    expect.soft(signal?.aborted).toBe(true)
    if (outcome === 'success') pending.resolve()
    else pending.reject(new state.ApiError('delete failed'))
    await flushPromises()
    expect(context.onDeleted).not.toHaveBeenCalled()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()
    if (change !== 'unmount') wrapper.unmount()
  })

  it('associates report labels with unique native controls across card instances', async () => {
    const comments = [
      createComment({ id: 'report-comment-1' }),
      createComment({ id: 'report-comment-2' }),
    ]
    const wrapper = mount(
      {
        setup: () => () =>
          h(
            'div',
            comments.map((comment) =>
              h(DiscussionCommentCard, { comment, discussionId: 'discussion-1' })
            )
          ),
      },
      {
        attachTo: document.body,
        global: {
          directives: { clickOutside: {} },
          mocks: { $t: (key: string) => key },
        },
      }
    )

    try {
      const cards = wrapper.findAllComponents(DiscussionCommentCard)
      expect(cards).toHaveLength(2)
      const controlIds: string[] = []
      for (const card of cards) {
        await card.get('.menu-btn').trigger('click')
        await card.findAll('.menu-item').at(-1)!.trigger('click')
        const dialog = card.get('.dialog-stub')
        const reason = dialog.get<HTMLSelectElement>('select').element
        const description = dialog.get<HTMLTextAreaElement>('textarea').element
        const labels = dialog.findAll<HTMLLabelElement>('label')
        expect(labels).toHaveLength(2)
        expect(reason.id).not.toBe('')
        expect(description.id).not.toBe('')
        expect(labels[0]!.element.control).toBe(reason)
        expect(labels[1]!.element.control).toBe(description)
        expect(Array.from(reason.labels ?? [])).toEqual([labels[0]!.element])
        expect(Array.from(description.labels ?? [])).toEqual([labels[1]!.element])
        controlIds.push(reason.id, description.id)
      }
      expect(new Set(controlIds).size).toBe(4)

      const firstCard = cards[0]!
      await firstCard.get('.dialog-stub .button-stub').trigger('click')
      expect(firstCard.find('.dialog-stub').exists()).toBe(false)
      await firstCard.get('.menu-btn').trigger('click')
      await firstCard.findAll('.menu-item').at(-1)!.trigger('click')
      const reopened = firstCard.get('.dialog-stub')
      const reason = reopened.get<HTMLSelectElement>('select').element
      const description = reopened.get<HTMLTextAreaElement>('textarea').element
      expect([reason.id, description.id]).toEqual(controlIds.slice(0, 2))
      const labels = reopened.findAll<HTMLLabelElement>('label')
      expect(labels[0]!.element.control).toBe(reason)
      expect(labels[1]!.element.control).toBe(description)
    } finally {
      wrapper.unmount()
    }
  })

  it('shares, deletes, reports, and propagates request failures', async () => {
    state.authStore.user = {
      id: 'author-1',
      is_admin: false,
      roles: [],
    }

    const { wrapper, context } = mountDiscussionCommentCard()

    await wrapper.find('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item')[1]!.trigger('click')
    expect(state.copyToClipboard).toHaveBeenCalledWith(
      'http://localhost:3000/community/discussions/discussion-1#comment-discussion-comment-1'
    )
    expect(state.toastStore.success).toHaveBeenCalledWith('comment.shareSuccess')

    await wrapper.find('.menu-btn').trigger('click')
    await wrapper.find('.menu-item.danger').trigger('click')
    await wrapper.find('.confirm-delete-btn').trigger('click')
    await flushPromises()
    expect
      .soft(state.discussionService.deleteComment)
      .toHaveBeenCalledWith('discussion-comment-1', { signal: expect.any(AbortSignal) })
    expect
      .soft(state.discussionService.deleteComment.mock.calls[0]?.[1]?.signal?.aborted)
      .toBe(false)
    expect(context.onDeleted).toHaveBeenCalledWith('discussion-comment-1')

    await wrapper.find('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item')[2]!.trigger('click')
    await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
    await flushPromises()
    expect(state.discussionService.reportComment).toHaveBeenCalledWith(
      'discussion-comment-1',
      'spam',
      '',
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )

    state.discussionService.deleteComment
      .mockReset()
      .mockRejectedValue(new state.ApiError('delete failed'))
    const { wrapper: deleteFailureWrapper } = mountDiscussionCommentCard({
      comment: createComment({ id: 'discussion-delete-failure' }),
    })
    await deleteFailureWrapper.find('.menu-btn').trigger('click')
    await deleteFailureWrapper.find('.menu-item.danger').trigger('click')
    await deleteFailureWrapper.find('.confirm-delete-btn').trigger('click')
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledWith('delete failed')
  })

  it.each(
    (['close and reopen', 'session change', 'owner change', 'unmount'] as const).flatMap((change) =>
      (['success', 'failure'] as const).map((outcome) => ({ change, outcome }))
    )
  )('ignores a stale report $outcome after $change', async ({ change, outcome }) => {
    const pending = Promise.withResolvers<void>()
    const replacement = Promise.withResolvers<void>()
    state.discussionService.reportComment
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(replacement.promise)
    const { wrapper } = mountDiscussionCommentCard()
    await wrapper.get('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item').at(-1)!.trigger('click')
    await wrapper.get('textarea').setValue('Original report')
    await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
    const signal = state.discussionService.reportComment.mock.calls[0]?.[3]?.signal as
      AbortSignal | undefined

    if (change === 'unmount') wrapper.unmount()
    else {
      if (change === 'close and reopen') {
        const dialog = wrapper.findComponent({ name: 'Dialog' })
        // Emit both transitions before Vue renders the reopened dialog.
        dialog.vm.$emit('update:isOpen', false)
        dialog.vm.$emit('update:isOpen', true)
      } else if (change === 'session change') transitionAuthSessionScope('viewer-1')
      else state.authStore.user.id = 'viewer-2'
      await wrapper.get('textarea').setValue('New report draft')
      await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
    }

    if (outcome === 'success') pending.resolve()
    else pending.reject(new state.ApiError('Old report failed'))
    await flushPromises()

    expect(signal?.aborted).toBe(true)
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()
    if (change === 'unmount') return
    expect(state.discussionService.reportComment).toHaveBeenCalledTimes(2)
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('New report draft')
    expect(wrapper.findAllComponents(Button).at(-1)!.props('loading')).toBe(true)
    replacement.resolve()
    await flushPromises()
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.reportSubmitted')
    expect(wrapper.find('.dialog-stub').exists()).toBe(false)
    wrapper.unmount()
  })

  it('protects an open report until the dialog closes or the card unmounts', async () => {
    const { wrapper } = mountDiscussionCommentCard()
    expect(hasActiveUpdateBlockers()).toBe(false)
    const openReport = async () => {
      await wrapper.get('.menu-btn').trigger('click')
      await wrapper.findAll('.menu-item').at(-1)!.trigger('click')
    }
    await openReport()
    await wrapper.get('textarea').setValue('Keep this report')
    expect(hasActiveUpdateBlockers()).toBe(true)
    await wrapper.get('.dialog-stub .button-stub').trigger('click')
    expect(hasActiveUpdateBlockers()).toBe(false)
    await openReport()
    expect(hasActiveUpdateBlockers()).toBe(true)
    wrapper.unmount()
    expect(hasActiveUpdateBlockers()).toBe(false)
  })

  it.each(['comment', 'discussion', 'sign out'])(
    'clears a report draft and dismisses the dialog after a %s change',
    async (change) => {
      const { wrapper } = mountDiscussionCommentCard()
      await openReportDialog(wrapper)
      await wrapper.get('select').setValue('other')
      await wrapper.get('textarea').setValue('Old report')
      if (change === 'comment') await wrapper.setProps({ comment: createComment({ id: 'other' }) })
      else if (change === 'discussion') await wrapper.setProps({ discussionId: 'other' })
      else {
        state.authStore.isAuthenticated = false
        state.authStore.isAuthenticated = true
        await wrapper.vm.$nextTick()
      }
      expect(wrapper.find('.dialog-stub').exists()).toBe(false)
      await openReportDialog(wrapper)
      expect(wrapper.get<HTMLSelectElement>('select').element.value).toBe('spam')
      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
      wrapper.unmount()
    }
  )

  it('discards a closed report only when its owner changes', async () => {
    const { wrapper } = mountDiscussionCommentCard()
    await openReportDialog(wrapper)
    await wrapper.get('select').setValue('other')
    await wrapper.get('textarea').setValue('Private report')
    await wrapper.get('.dialog-stub .button-stub').trigger('click')
    transitionAuthSessionScope('viewer-1')
    await openReportDialog(wrapper)
    expect(wrapper.get<HTMLSelectElement>('select').element.value).toBe('other')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Private report')
    await wrapper.get('.dialog-stub .button-stub').trigger('click')
    state.authStore.user.id = 'viewer-2'
    await openReportDialog(wrapper)
    expect(wrapper.get<HTMLSelectElement>('select').element.value).toBe('spam')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
    wrapper.unmount()
  })

  it('isolates unfinished report composition when the viewer changes', async () => {
    const { wrapper } = mountDiscussionCommentCard()
    await openReportDialog(wrapper)
    await wrapper.get('select').setValue('other')
    const original = wrapper.get<HTMLTextAreaElement>('textarea')
    await original.trigger('compositionstart')
    original.element.value = '未提交的举报'
    await original.trigger('input')
    state.authStore.user.id = 'viewer-2'
    await wrapper.vm.$nextTick()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
    await original.trigger('compositionend')
    expect(wrapper.getComponent(Textarea).props('modelValue')).toBe('')
    expect(wrapper.get<HTMLSelectElement>('select').element.value).toBe('spam')
    wrapper.unmount()
  })

  it('rejects a report click from the previous viewer before the dialog rerenders', async () => {
    const { wrapper } = mountDiscussionCommentCard()
    await openReportDialog(wrapper)
    await wrapper.get('textarea').setValue('Private report')
    const submit = wrapper.findAll('.button-stub').at(-1)!
    state.authStore.user.id = 'viewer-2'
    await submit.trigger('click')
    expect(state.discussionService.reportComment).not.toHaveBeenCalled()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
    wrapper.unmount()
  })

  it('resets the reason and description before reusing the report dialog after success', async () => {
    const { wrapper } = mountDiscussionCommentCard()
    await openReportDialog(wrapper)
    await wrapper.get('select').setValue('other')
    await wrapper.get('textarea').setValue('Completed report')
    await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
    await flushPromises()
    await openReportDialog(wrapper)
    expect(wrapper.get<HTMLSelectElement>('select').element.value).toBe('spam')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
    wrapper.unmount()
  })

  it('deduplicates a pending report and allows retry after a current failure', async () => {
    const pending = Promise.withResolvers<void>()
    state.discussionService.reportComment.mockReturnValueOnce(pending.promise)
    const { wrapper } = mountDiscussionCommentCard()
    await wrapper.get('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item').at(-1)!.trigger('click')
    await wrapper.get('textarea').setValue('Keep this description')
    const submit = wrapper.findAll('.button-stub').at(-1)!
    await Promise.all([submit.trigger('click'), submit.trigger('click')])
    const requestsWhilePending = state.discussionService.reportComment.mock.calls.length
    expect(hasActiveUpdateBlockers()).toBe(true)
    pending.reject(new state.ApiError('Report failed'))
    await flushPromises()

    expect(requestsWhilePending).toBe(1)
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('Report failed')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Keep this description')
    expect(hasActiveUpdateBlockers()).toBe(true)
    expect(wrapper.findAllComponents(Button).at(-1)!.props('loading')).toBe(false)
    await submit.trigger('click')
    await flushPromises()
    expect(state.discussionService.reportComment).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.dialog-stub').exists()).toBe(false)
    expect(hasActiveUpdateBlockers()).toBe(false)
    wrapper.unmount()
  })

  it('keeps an unconfirmed report description open when the submitted report succeeds', async () => {
    const pending = Promise.withResolvers<void>()
    state.discussionService.reportComment.mockReturnValueOnce(pending.promise)
    const { wrapper } = mountDiscussionCommentCard()
    try {
      await wrapper.get('.menu-btn').trigger('click')
      await wrapper.findAll('.menu-item').at(-1)!.trigger('click')
      await wrapper.get('textarea').setValue('Original description')
      await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
      const description = wrapper.get<HTMLTextAreaElement>('textarea')
      await description.trigger('compositionstart')
      description.element.value = 'Original description 新草稿'
      description.element.dispatchEvent(
        new InputEvent('input', {
          data: '新草稿',
          inputType: 'insertCompositionText',
          isComposing: true,
          bubbles: true,
        })
      )
      await wrapper.vm.$nextTick()
      expect(wrapper.getComponent(Textarea).props('modelValue')).toBe('Original description')

      pending.resolve()
      await flushPromises()

      expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.reportSubmitted')
      expect(wrapper.find('.dialog-stub').exists()).toBe(true)
      expect(wrapper.get('textarea').element).toBe(description.element)
      expect(description.element.value).toBe('Original description 新草稿')
      expect(wrapper.findAllComponents(Button).at(-1)!.props('loading')).toBe(false)

      await description.trigger('compositionend')
      expect(wrapper.getComponent(Textarea).props('modelValue')).toBe('Original description 新草稿')
      await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
      await flushPromises()
      expect(state.discussionService.reportComment).toHaveBeenCalledTimes(2)
      expect(state.discussionService.reportComment.mock.calls[1]?.[2]).toBe(
        'Original description 新草稿'
      )
      expect(wrapper.find('.dialog-stub').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['reason', 'description'] as const)(
    'preserves a newer report %s when the submitted report succeeds',
    async (field) => {
      const pending = Promise.withResolvers<void>()
      state.discussionService.reportComment.mockReturnValueOnce(pending.promise)
      const { wrapper } = mountDiscussionCommentCard()
      await wrapper.get('.menu-btn').trigger('click')
      await wrapper.findAll('.menu-item').at(-1)!.trigger('click')
      await wrapper.get('textarea').setValue('Original description')
      await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
      if (field === 'reason') await wrapper.get('select').setValue('other')
      else await wrapper.get('textarea').setValue('Updated description')
      pending.resolve()
      await flushPromises()

      expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.reportSubmitted')
      expect(wrapper.find('.dialog-stub').exists()).toBe(true)
      expect(wrapper.get<HTMLSelectElement>('select').element.value).toBe(
        field === 'reason' ? 'other' : 'spam'
      )
      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe(
        field === 'description' ? 'Updated description' : 'Original description'
      )
      expect(wrapper.findAllComponents(Button).at(-1)!.props('loading')).toBe(false)
      wrapper.unmount()
    }
  )

  it('loads replies, appends more replies, reuses preloaded replies, and aborts on unmount', async () => {
    state.discussionService.getCommentReplies
      .mockReset()
      .mockResolvedValueOnce({
        items: [
          {
            id: 'reply-1',
            content: 'first',
            created_at: '2026-04-14T00:00:00Z',
            user: { id: 'u', username: 'bob', avatar_url: null },
          },
        ],
        has_more: true,
        next_cursor: 'cursor-2',
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: 'reply-2',
            content: 'second',
            created_at: '2026-04-14T00:00:00Z',
            user: { id: 'u2', username: 'sam', avatar_url: null },
          },
        ],
        has_more: false,
        next_cursor: null,
      })

    const { wrapper, context } = mountDiscussionCommentCard({
      comment: createComment({ reply_count: 2 }),
    })
    await wrapper.find('.show-replies-btn').trigger('click')
    await flushPromises()
    expect(context.onRepliesLoaded).toHaveBeenCalledWith({
      commentId: 'discussion-comment-1',
      replies: expect.any(Array),
      append: false,
    })

    await wrapper.find('.load-more-replies').trigger('click')
    await flushPromises()
    expect(context.onRepliesLoaded).toHaveBeenLastCalledWith({
      commentId: 'discussion-comment-1',
      replies: expect.any(Array),
      append: true,
    })

    state.discussionService.getCommentReplies.mockReset()
    const { wrapper: cachedWrapper } = mountDiscussionCommentCard({
      comment: createComment({
        id: 'discussion-comment-cached',
        reply_count: 1,
        replies: [
          createComment({
            id: 'reply-cached',
            content: 'cached reply',
            created_at: '2026-04-14T00:00:00Z',
            user: { id: 'reply-author', username: 'eve', avatar_url: null },
          }),
        ],
      }),
    })
    await cachedWrapper.find('.show-replies-btn').trigger('click')
    await flushPromises()
    expect(state.discussionService.getCommentReplies).not.toHaveBeenCalled()

    const pendingFetch = Promise.withResolvers<{
      items: never[]
      has_more: boolean
      next_cursor: null
    }>()
    state.discussionService.getCommentReplies.mockImplementation(
      (_commentId: string, _query: unknown, options: { signal: AbortSignal }) => {
        options.signal.addEventListener('abort', () =>
          pendingFetch.resolve({ items: [], has_more: false, next_cursor: null })
        )
        return pendingFetch.promise
      }
    )

    const { wrapper: fetchWrapper } = mountDiscussionCommentCard({
      comment: createComment({ id: 'discussion-abort', reply_count: 1 }),
    })
    await fetchWrapper.find('.show-replies-btn').trigger('click')
    const requestOptions = state.discussionService.getCommentReplies.mock.calls[0]?.[2] as {
      signal: AbortSignal
    }
    fetchWrapper.unmount()
    pendingFetch.resolve({ items: [], has_more: false, next_cursor: null })

    expect(requestOptions.signal.aborted).toBe(true)
  })
})

describe('DiscussionCommentCard reply pagination with its list', () => {
  let unmountList: (() => void) | undefined

  function replyPage(items: ReturnType<typeof createComment>[], nextCursor?: string) {
    return {
      items,
      has_more: nextCursor !== undefined,
      ...(nextCursor && { next_cursor: nextCursor }),
    }
  }

  function reply(id: string, overrides: Partial<DiscussionComment> = {}) {
    return createComment({ id, content: id, ...overrides })
  }

  async function mountList(replyCount: number, replies: DiscussionComment[] = []) {
    state.discussionService.getComments.mockResolvedValueOnce(
      replyPage([createComment({ reply_count: replyCount, replies })])
    )
    const wrapper = mount(DiscussionCommentList, {
      attachTo: document.body,
      props: { discussionId: 'discussion-1' },
      global: { directives: { clickOutside: {} }, mocks: { $t: (key: string) => key } },
    })
    unmountList = () => wrapper.unmount()
    await flushPromises()

    const root = wrapper.getComponent(DiscussionCommentCard)
    const replyIds = () =>
      root.findAll('.replies-list .discussion-comment-card').map((card) => card.attributes('id'))
    return { wrapper, root, replyIds }
  }

  beforeEach(() => {
    state.authStore.isAuthenticated = true
    state.authStore.user = { id: 'viewer-1', is_admin: false, roles: [] }
    state.discussionService.getComments.mockReset()
    state.discussionService.getCommentReplies.mockReset()
    state.discussionService.likeComment.mockReset().mockResolvedValue(undefined)
    state.discussionService.unlikeComment.mockReset().mockResolvedValue(undefined)
    state.discussionService.deleteComment.mockReset().mockResolvedValue(undefined)
  })

  afterEach(() => {
    unmountList?.()
    unmountList = undefined
  })

  it.each(['discussion-1', 'discussion-2'])(
    'notifies only the current discussion when a shared comment arrives on %s',
    async (id) => {
      const page = Promise.withResolvers<ReturnType<typeof replyPage>>()
      state.discussionService.getComments.mockReturnValueOnce(page.promise)
      const onAnchorMounted = vi.fn()
      const route = {
        name: 'discussion-detail',
        params: { id },
        hash: '#comment-shared',
        meta: { onAnchorMounted },
      }
      const wrapper = mount(DiscussionCommentList, {
        attachTo: document.body,
        props: { discussionId: 'discussion-1' },
        global: {
          provide: { [routeLocationKey]: route },
          directives: { clickOutside: {} },
          mocks: { $t: (key: string) => key },
        },
      })
      unmountList = () => wrapper.unmount()
      expect(onAnchorMounted).not.toHaveBeenCalled()
      page.resolve(replyPage([reply('shared')]))
      await flushPromises()

      const card = wrapper.get('#comment-shared').element
      expect(onAnchorMounted.mock.calls).toEqual(id === 'discussion-1' ? [[card]] : [])
    }
  )

  it('preserves reply reading and likes without reopening forms after a discussion closes', async () => {
    state.discussionService.getCommentReplies
      .mockResolvedValueOnce(replyPage([reply('a')], 'next'))
      .mockResolvedValueOnce(replyPage([reply('b')]))
    const { wrapper, root, replyIds } = await mountList(2)
    const replyButton = '.action-btn:not([aria-pressed])'
    await root.get('.show-replies-btn').trigger('click')
    await flushPromises()
    await root.get(replyButton).trigger('click')
    await root.get('#comment-a').get(replyButton).trigger('click')
    expect(root.findAll('.discussion-comment-form-stub')).toHaveLength(2)

    await wrapper.setProps({ closed: true })
    expect(wrapper.find('.discussion-comment-form-stub').exists()).toBe(false)
    expect(root.find(replyButton).exists()).toBe(false)
    await root.get('.load-more-replies').trigger('click')
    await flushPromises()
    expect(replyIds()).toEqual(['comment-a', 'comment-b'])
    expect(root.find(replyButton).exists()).toBe(false)
    const like = root.get('#comment-b button[aria-pressed]')
    await like.trigger('click')
    await flushPromises()
    expect(like.attributes('aria-pressed')).toBe('true')

    await wrapper.setProps({ closed: false })
    expect(root.findAll(replyButton)).toHaveLength(3)
    expect(root.find('.discussion-comment-form-stub').exists()).toBe(false)
    expect(wrapper.find('.discussion-comment-form-stub').exists()).toBe(true)
  })

  it('deduplicates equivalent UUIDs in preloaded replies before expanding', async () => {
    const id = '019AB001-0000-7000-8000-000000000003'
    const { root, replyIds } = await mountList(1, [reply(id), reply(id.toLowerCase())])
    await root.get('.show-replies-btn').trigger('click')
    await flushPromises()
    expect(replyIds()).toEqual(['comment-' + id])
    expect(state.discussionService.getCommentReplies).not.toHaveBeenCalled()
  })

  it('focuses the first preloaded reply on expansion', async () => {
    const { root } = await mountList(2, [reply('a'), reply('b')])
    const button = root.get<HTMLButtonElement>('.show-replies-btn')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(root.get('#comment-a').element)
    expect(state.discussionService.getCommentReplies).not.toHaveBeenCalled()
  })

  it.each([false, true])('focuses new replies unless focus moved (%s)', async (moved) => {
    const page = Promise.withResolvers<ReturnType<typeof replyPage>>()
    state.discussionService.getCommentReplies
      .mockResolvedValueOnce(replyPage([reply('a')], 'next'))
      .mockReturnValueOnce(page.promise)
    const { root } = await mountList(3)
    const button = root.get<HTMLButtonElement>('.show-replies-btn')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(root.get('#comment-a').element)

    const more = root.get<HTMLButtonElement>('.load-more-replies')
    const other = root.get<HTMLButtonElement>('.menu-btn')
    more.element.focus()
    await more.trigger('click')
    if (moved) other.element.focus()
    page.resolve(replyPage([reply('a'), reply('b'), reply('c')]))
    await flushPromises()
    expect(document.activeElement).toBe(moved ? other.element : root.get('#comment-b').element)
  })

  it('keeps focus on an unchanged page then focuses completion on the final overlap', async () => {
    state.discussionService.getCommentReplies
      .mockResolvedValueOnce(replyPage([reply('a')], 'second'))
      .mockResolvedValueOnce(replyPage([reply('a')], 'last'))
      .mockResolvedValueOnce(replyPage([reply('a')]))
    const { root } = await mountList(1)
    await root.get('.show-replies-btn').trigger('click')
    await flushPromises()
    const more = root.get<HTMLButtonElement>('.load-more-replies')
    more.element.focus()
    await more.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(more.element)
    const status = root.get('[role="status"]')
    expect(status.text()).toBe('comment.repliesPagination.unchanged')
    await more.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(status.element)
    expect(status.text()).toBe('comment.repliesPagination.finished')
    expect(status.classes()).not.toContain('sr-only')
  })

  it('focuses an empty reply status when the first page has no replies', async () => {
    state.discussionService.getCommentReplies.mockResolvedValueOnce(replyPage([]))
    const { root } = await mountList(1)
    const button = root.get<HTMLButtonElement>('.show-replies-btn')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    const status = root.get('[role="status"]')
    expect(document.activeElement).toBe(status.element)
    expect(status.text()).toBe('comment.repliesPagination.empty')
    expect(status.classes()).not.toContain('sr-only')
  })

  it('keeps a submitted reply through the first page, then places its server echo in page order', async () => {
    const first = Promise.withResolvers<ReturnType<typeof replyPage>>()
    const nextCursor = 'opaque+/= 2?%'
    state.discussionService.getCommentReplies
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(
        replyPage([
          reply('reply-c', { created_at: '2026-04-13T23:59:59Z' }),
          reply('discussion-reply-1', {
            content: 'reply',
            user: { id: 'viewer-1', username: 'moderator', avatar_url: null },
          }),
        ])
      )
    const { root, replyIds } = await mountList(1)

    await root.get('.show-replies-btn').trigger('click')
    await root.get('.action-btn:not([aria-pressed])').trigger('click')
    await root.get('.submit-reply-btn').trigger('click')
    expect(root.props('comment').reply_count).toBe(2)

    first.resolve(replyPage([reply('reply-a', { created_at: '2026-04-13T23:59:58Z' })], nextCursor))
    await flushPromises()
    expect(replyIds()).toEqual(['comment-reply-a', 'comment-discussion-reply-1'])
    expect(root.props('comment').reply_count).toBe(2)

    await root.get('.load-more-replies').trigger('click')
    await flushPromises()
    expect(state.discussionService.getCommentReplies).toHaveBeenNthCalledWith(
      2,
      'discussion-comment-1',
      { limit: 20, cursor: nextCursor, discussionId: 'discussion-1' },
      expect.any(Object)
    )
    expect(replyIds()).toEqual(['comment-reply-a', 'comment-reply-c', 'comment-discussion-reply-1'])
    expect(root.props('comment').reply_count).toBe(3)
    expect(root.find('.load-more-replies').exists()).toBe(false)
  })

  it('ignores equivalent deleted and visible reply UUIDs on an overlapping page', async () => {
    const removed = '019AB001-0000-7000-8000-000000000003'
    const kept = '019AB001-0000-7000-8000-000000000004'
    state.discussionService.getCommentReplies
      .mockResolvedValueOnce(replyPage([reply(removed), reply(kept)], 'next'))
      .mockResolvedValueOnce(replyPage([reply(removed.toLowerCase()), reply(kept.toLowerCase())]))
    const { root, replyIds } = await mountList(2)
    await root.get('.show-replies-btn').trigger('click')
    await flushPromises()
    state.authStore.user = { id: 'viewer-1', is_admin: true, roles: [] }
    const card = root.get('#comment-' + removed)
    await card.get('.menu-btn').trigger('click')
    await card.get('.menu-item.danger').trigger('click')
    await card.get('.confirm-delete-btn').trigger('click')
    await flushPromises()
    expect(replyIds()).toEqual(['comment-' + kept])
    const more = root.get<HTMLButtonElement>('.load-more-replies')
    more.element.focus()
    await more.trigger('click')
    await flushPromises()
    expect(replyIds()).toEqual(['comment-' + kept])
    expect(root.props('comment').reply_count).toBe(1)
    expect(document.activeElement).toBe(root.get('[role="status"]').element)
  })

  it('does not restore deleted replies or roll back like state when a continuation arrives', async () => {
    const second = Promise.withResolvers<ReturnType<typeof replyPage>>()
    const nextCursor = 'opaque+/= second'
    const lastCursor = 'opaque+/= third'
    state.discussionService.getCommentReplies
      .mockResolvedValueOnce(replyPage([reply('reply-a'), reply('reply-b')], nextCursor))
      .mockReturnValueOnce(second.promise)
      .mockResolvedValueOnce(replyPage([reply('reply-d')]))
    const { root, replyIds } = await mountList(4)

    await root.get('.show-replies-btn').trigger('click')
    await flushPromises()
    const removed = root.get('#comment-reply-a')
    state.authStore.user = { id: 'viewer-1', is_admin: true, roles: [] }
    await removed.get('.menu-btn').trigger('click')
    await root.get('.load-more-replies').trigger('click')
    await removed.get('.menu-item.danger').trigger('click')
    await removed.get('.confirm-delete-btn').trigger('click')
    await flushPromises()
    expect.soft(state.discussionService.deleteComment).toHaveBeenCalledWith('reply-a', {
      signal: expect.any(AbortSignal),
    })

    const like = root.get('#comment-reply-b button[aria-pressed]')
    await like.trigger('click')
    await flushPromises()
    expect(like.attributes('aria-pressed')).toBe('true')
    await like.trigger('click')
    await flushPromises()
    expect(state.discussionService.unlikeComment).toHaveBeenCalledWith('reply-b', {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(like.attributes('aria-pressed')).toBe('false')
    expect(root.props('comment').reply_count).toBe(3)

    second.resolve(
      replyPage(
        [reply('reply-a'), reply('reply-b', { is_liked: true, like_count: 2 }), reply('reply-c')],
        lastCursor
      )
    )
    await flushPromises()
    expect(replyIds()).toEqual(['comment-reply-b', 'comment-reply-c'])
    expect(root.get('#comment-reply-b button[aria-pressed]').attributes('aria-pressed')).toBe(
      'false'
    )
    expect(root.get('#comment-reply-b .action-count').text()).toBe('1')
    expect(root.props('comment').reply_count).toBe(3)

    await root.get('.load-more-replies').trigger('click')
    await flushPromises()
    expect(state.discussionService.getCommentReplies).toHaveBeenNthCalledWith(
      3,
      'discussion-comment-1',
      { limit: 20, cursor: lastCursor, discussionId: 'discussion-1' },
      expect.any(Object)
    )
    expect(replyIds()).toEqual(['comment-reply-b', 'comment-reply-c', 'comment-reply-d'])
  })

  it('offers a visible retry for a failed first read and uses the first-page cursor again', async () => {
    state.discussionService.getCommentReplies
      .mockRejectedValueOnce(new state.ApiError('Replies are unavailable'))
      .mockResolvedValueOnce(replyPage([reply('reply-a')]))
    const { root } = await mountList(1)
    const button = root.get<HTMLButtonElement>('.show-replies-btn')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()

    const retry = root.get<HTMLButtonElement>('.show-replies-btn')
    const status = root.get('[role="status"]')
    expect(retry.text()).toBe('common.retry')
    expect(retry.isVisible()).toBe(true)
    expect(retry.element).toBe(button.element)
    expect(document.activeElement).toBe(retry.element)
    expect(retry.attributes('aria-describedby')).toBe(status.attributes('id'))
    expect(status.text()).toBe('comment.error.fetchRepliesFailed')
    expect(retry.attributes('disabled')).toBeUndefined()
    expect(retry.attributes('aria-disabled')).not.toBe('true')
    await retry.trigger('click')
    await flushPromises()
    expect(state.discussionService.getCommentReplies).toHaveBeenNthCalledWith(
      2,
      'discussion-comment-1',
      { limit: 20, cursor: null, discussionId: 'discussion-1' },
      expect.any(Object)
    )
    expect(root.get('#comment-reply-a').text()).toContain('reply-a')
    expect(document.activeElement).toBe(root.get('#comment-reply-a').element)
  })

  it('discards a looping continuation and retries with the last valid cursor', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof replyPage>>()
    const cursor = 'opaque+/= next'
    state.discussionService.getCommentReplies
      .mockResolvedValueOnce(replyPage([reply('reply-a')], cursor))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(replyPage([reply('reply-b')]))
    const { root, replyIds } = await mountList(2)
    await root.get('.show-replies-btn').trigger('click')
    await flushPromises()

    const button = root.get<HTMLButtonElement>('.load-more-replies')
    button.element.focus()
    await button.trigger('click')
    expect(button.attributes('aria-disabled')).toBe('true')
    await button.trigger('click')
    expect(state.discussionService.getCommentReplies).toHaveBeenCalledTimes(2)

    pending.resolve(replyPage([reply('discarded')], cursor))
    await flushPromises()
    expect(document.activeElement).toBe(button.element)
    expect(button.text()).toBe('common.retry')
    expect(replyIds()).toEqual(['comment-reply-a'])

    await button.trigger('click')
    await flushPromises()
    expect(state.discussionService.getCommentReplies).toHaveBeenNthCalledWith(
      3,
      'discussion-comment-1',
      { limit: 20, cursor, discussionId: 'discussion-1' },
      expect.any(Object)
    )
    expect(replyIds()).toEqual(['comment-reply-a', 'comment-reply-b'])
    expect(root.find('.load-more-replies').exists()).toBe(false)
  })
})
