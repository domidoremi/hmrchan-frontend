import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive, toRefs } from 'vue'
import { routeLocationKey } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { discussionCommentTreeContextKey } from '../discussionCommentTreeContext'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => {
  class MockApiError extends Error {}

  return {
    ApiError: MockApiError,
    discussionService: {
      getComments: vi.fn(),
      getCommentThread: vi.fn(),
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
    data: () => ({ content: '' }),
    methods: {
      focus: state.replyFormFocus,
      setContent(this: { content: string }, text: string) {
        this.content = text
      },
    },
    template: `
      <div class="discussion-comment-form-stub">
        <span class="reply-to-user">{{ replyToUsername }}</span>
        <textarea v-model="content" />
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
        <button type="button" class="confirm-delete-btn" @click="$emit('confirm'); $emit('update:isOpen', false)">confirm</button>
      </div>
    `,
  },
}))

vi.mock('@/components/ui/Dialog.vue', () => ({
  default: {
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
    template: '<button class="button-stub" :disabled="loading"><slot /></button>',
  },
}))

vi.mock('@/components/ui/Textarea.vue', () => ({
  default: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: `
      <textarea
        class="textarea-stub"
        :value="modelValue"
        @input="$emit('update:modelValue', $event.target.value)"
      />
    `,
  },
}))

vi.mock('@/components/ui/Select.vue', () => ({
  default: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: `
      <select
        class="select-stub"
        :value="modelValue"
        @change="$emit('update:modelValue', $event.target.value)"
      >
        <slot />
      </select>
    `,
  },
}))

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span class="animated-icon-stub" />' },
}))

import DiscussionCommentCard from '../DiscussionCommentCard.vue'
import DiscussionCommentList from '../DiscussionCommentList.vue'

function createComment(overrides: Record<string, unknown> = {}) {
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
  attachToBody = false,
} = {}) {
  const wrapper = mount(DiscussionCommentCard, {
    ...(attachToBody ? { attachTo: document.body } : {}),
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

describe('DiscussionCommentCard', () => {
  beforeEach(() => {
    state.authStore.user = {
      id: 'viewer-1',
      is_admin: false,
      roles: [],
    }
    state.authStore.isAuthenticated = true
    state.copyToClipboard.mockReset().mockResolvedValue(true)
    state.replyFormFocus.mockReset()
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

  it('refocuses an open nested reply without overwriting the draft', async () => {
    const { wrapper, context } = mountDiscussionCommentCard({
      attachToBody: true,
      props: {
        depth: 1,
        rootId: 'root-1',
      },
    })

    const reply = wrapper.get('.action-btn:not([aria-pressed])')
    const draft = () => wrapper.get<HTMLTextAreaElement>('.discussion-comment-form-stub textarea')
    await reply.trigger('click')
    await flushPromises()
    expect(draft().element.value).toBe('@alice ')
    expect(state.replyFormFocus).toHaveBeenCalledTimes(1)

    await draft().setValue('My reply')
    await reply.trigger('click')
    await flushPromises()
    expect(draft().element.value).toBe('My reply')
    expect(state.replyFormFocus).toHaveBeenCalledTimes(2)

    const cancel = wrapper.get<HTMLButtonElement>('.cancel-reply-btn')
    cancel.element.focus()
    await cancel.trigger('click')
    expect(document.activeElement).toBe(reply.element)
    await reply.trigger('click')
    await flushPromises()
    expect(draft().element.value).toBe('@alice ')

    const other = wrapper.get<HTMLButtonElement>('.menu-btn')
    other.element.focus()
    await wrapper.get('.submit-reply-btn').trigger('click')
    expect(wrapper.find('.discussion-comment-form-stub').exists()).toBe(false)
    expect(document.activeElement).toBe(other.element)
    expect(context.onReplySubmitted).toHaveBeenCalledWith({
      parentId: 'root-1',
      comment: expect.objectContaining({ id: 'discussion-reply-1' }),
    })
  })

  it('toggles likes and surfaces guest guards', async () => {
    const { wrapper, context } = mountDiscussionCommentCard()
    await wrapper.get('.action-btn[aria-pressed]').trigger('click')
    expect(state.discussionService.likeComment).toHaveBeenCalledWith('discussion-comment-1', {
      skipErrorToast: true,
    })
    expect(context.onLikeUpdated).toHaveBeenCalledWith({
      commentId: 'discussion-comment-1',
      isLiked: true,
      likeCount: 2,
    })

    state.authStore.isAuthenticated = false
    const { wrapper: guestWrapper } = mountDiscussionCommentCard()
    await (guestWrapper.vm as unknown as { handleLike: () => Promise<void> }).handleLike()
    ;(guestWrapper.vm as unknown as { handleReply: () => void }).handleReply()
    expect(state.toastStore.warning).toHaveBeenCalledWith('comment.loginRequired')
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
    expect(state.discussionService.deleteComment).toHaveBeenCalledWith('discussion-comment-1', {
      skipErrorToast: true,
    })
    expect(context.onDeleted).toHaveBeenCalledWith('discussion-comment-1')

    await wrapper.find('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item')[2]!.trigger('click')
    const labels = wrapper.findAll<HTMLLabelElement>('.report-label')
    expect(labels[0]!.element.control).toBe(wrapper.get('select').element)
    expect(labels[1]!.element.control).toBe(wrapper.get('textarea').element)
    await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
    await flushPromises()
    expect(state.discussionService.reportComment).toHaveBeenCalledWith(
      'discussion-comment-1',
      'spam',
      '',
      { skipErrorToast: true }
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

  it.each([false, true])(
    'submits only one reaction across repeated clicks and a reply update (liked: %s)',
    async (liked) => {
      const pending = Promise.withResolvers<void>()
      const action = liked
        ? state.discussionService.unlikeComment
        : state.discussionService.likeComment
      action.mockReturnValueOnce(pending.promise)
      const { wrapper, context } = mountDiscussionCommentCard({
        comment: createComment({ is_liked: liked }),
      })
      const like = wrapper.get('button[aria-pressed]')
      await Promise.all([like.trigger('click'), like.trigger('click')])
      await wrapper.setProps({ comment: createComment({ is_liked: liked, reply_count: 2 }) })
      expect(action).toHaveBeenCalledTimes(1)
      expect(like.attributes('aria-disabled')).toBe('true')
      pending.resolve()
      await flushPromises()
      expect(context.onLikeUpdated).toHaveBeenCalledExactlyOnceWith({
        commentId: 'discussion-comment-1',
        isLiked: !liked,
        likeCount: liked ? 0 : 2,
      })
      expect(like.attributes('aria-disabled')).toBeUndefined()
    }
  )

  async function openDelete(wrapper: ReturnType<typeof mountDiscussionCommentCard>['wrapper']) {
    await wrapper.get('.menu-btn').trigger('click')
    await wrapper.get('.menu-item.danger').trigger('click')
  }

  it('prevents reopening a pending deletion and allows a retry after failure', async () => {
    state.authStore.user.id = 'author-1'
    const pending = Promise.withResolvers<void>()
    state.discussionService.deleteComment.mockReturnValueOnce(pending.promise)
    const { wrapper, context } = mountDiscussionCommentCard()
    await openDelete(wrapper)
    await wrapper.get('.confirm-delete-btn').trigger('click')
    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(false)
    await openDelete(wrapper)
    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(false)
    expect(wrapper.get('.menu-item.danger').attributes('disabled')).toBeDefined()
    pending.reject(new state.ApiError('Try again'))
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('Try again')
    expect(context.onDeleted).not.toHaveBeenCalled()
    await wrapper.get('.menu-item.danger').trigger('click')
    await wrapper.get('.confirm-delete-btn').trigger('click')
    await flushPromises()
    expect(state.discussionService.deleteComment).toHaveBeenCalledTimes(2)
    expect(context.onDeleted).toHaveBeenCalledExactlyOnceWith('discussion-comment-1')
  })

  it('closes an old confirmation on account change and rechecks delete permission on confirm', async () => {
    state.authStore.user.is_admin = true
    const { wrapper } = mountDiscussionCommentCard()
    await openDelete(wrapper)
    state.authStore.user.id = 'viewer-2'
    await flushPromises()
    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(false)
    await openDelete(wrapper)
    state.authStore.user.is_admin = false
    await wrapper.get('.confirm-delete-btn').trigger('click')
    expect(state.discussionService.deleteComment).not.toHaveBeenCalled()
  })

  it.each(['user', 'logout', 'comment', 'discussion', 'unmount'] as const)(
    'lets sent reactions and deletion finish on %s and ignores their late results',
    async (change) => {
      state.authStore.user.id = 'author-1'
      const reaction = Promise.withResolvers<void>()
      const removal = Promise.withResolvers<void>()
      state.discussionService.likeComment.mockReturnValueOnce(reaction.promise)
      state.discussionService.deleteComment.mockReturnValueOnce(removal.promise)
      const { wrapper, context } = mountDiscussionCommentCard()
      await wrapper.get('button[aria-pressed]').trigger('click')
      await openDelete(wrapper)
      await wrapper.get('.confirm-delete-btn').trigger('click')
      if (change === 'user') state.authStore.user.id = 'viewer-2'
      else if (change === 'logout') state.authStore.isAuthenticated = false
      else if (change === 'comment')
        await wrapper.setProps({ comment: createComment({ id: 'new' }) })
      else if (change === 'discussion') await wrapper.setProps({ discussionId: 'other' })
      else wrapper.unmount()
      if (change === 'user' || change === 'unmount') {
        reaction.reject(new Error('Old like failed'))
        removal.reject(new state.ApiError('Old deletion failed'))
      } else {
        reaction.resolve()
        removal.resolve()
      }
      await flushPromises()
      expect(context.onLikeUpdated).not.toHaveBeenCalled()
      expect(context.onDeleted).not.toHaveBeenCalled()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(state.discussionService.likeComment.mock.calls[0]?.[1]).toEqual({
        skipErrorToast: true,
      })
      expect(state.discussionService.deleteComment.mock.calls[0]?.[1]).toEqual({
        skipErrorToast: true,
      })
    }
  )

  it('keeps a newer like locked after the old one resolves, then allows a failed like to retry', async () => {
    const old = Promise.withResolvers<void>()
    const current = Promise.withResolvers<void>()
    state.discussionService.likeComment
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise)
    const { wrapper, context } = mountDiscussionCommentCard()
    const like = wrapper.get('button[aria-pressed]')
    await like.trigger('click')
    state.authStore.user.id = 'viewer-2'
    await like.trigger('click')
    old.resolve()
    await flushPromises()
    await like.trigger('click')
    expect(state.discussionService.likeComment).toHaveBeenCalledTimes(2)
    expect(context.onLikeUpdated).not.toHaveBeenCalled()
    current.reject(new state.ApiError('Like failed'))
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('Like failed')
    await like.trigger('click')
    await flushPromises()
    expect(context.onLikeUpdated).toHaveBeenCalledTimes(1)
  })

  async function openReport(wrapper: ReturnType<typeof mountDiscussionCommentCard>['wrapper']) {
    await wrapper.get('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item').at(-1)!.trigger('click')
  }

  it.each(['account change', 'comment change', 'submission'])(
    'starts a fresh report after %s',
    async (change) => {
      const { wrapper } = mountDiscussionCommentCard()
      await openReport(wrapper)
      await wrapper.get('select').setValue('other')
      await wrapper.get('textarea').setValue('Earlier details')

      if (change === 'account change') {
        await wrapper.get('.button-stub').trigger('click')
        state.authStore.user.id = 'viewer-2'
      } else if (change === 'comment change') {
        await wrapper.setProps({ comment: createComment({ id: 'new' }) })
      } else {
        await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
      }
      await flushPromises()
      expect(wrapper.find('.dialog-stub').exists()).toBe(false)
      await openReport(wrapper)
      expect(wrapper.get('select').element.value).toBe('spam')
      expect(wrapper.get('textarea').element.value).toBe('')
    }
  )

  it('locks the submitted fields until a report fails and keeps cancellation available', async () => {
    const pending = Promise.withResolvers<void>()
    state.discussionService.reportComment.mockReturnValueOnce(pending.promise)
    const { wrapper } = mountDiscussionCommentCard()
    await openReport(wrapper)
    const reason = wrapper.get('select')
    const description = wrapper.get('textarea')
    await reason.setValue('other')
    await description.setValue('Details')
    await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
    expect(reason.element.disabled).toBe(true)
    expect(description.element.disabled).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('.button-stub').element.disabled).toBe(false)

    pending.reject(new state.ApiError('Try again'))
    await flushPromises()
    expect(reason.element.disabled).toBe(false)
    expect(description.element.disabled).toBe(false)
    expect(reason.element.value).toBe('other')
    expect(description.element.value).toBe('Details')
  })

  it.each(['cancel', 'user', 'logout', 'comment', 'unmount'] as const)(
    'cancels pending report feedback on %s',
    async (change) => {
      const pending = Promise.withResolvers<void>()
      let signal: AbortSignal | undefined
      state.discussionService.reportComment.mockImplementationOnce(
        async (_id, _reason, _description, config) => {
          signal = config?.signal
          await pending.promise
        }
      )
      const { wrapper } = mountDiscussionCommentCard()
      await openReport(wrapper)
      await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
      if (change === 'cancel') await wrapper.findAll('.button-stub')[0]!.trigger('click')
      else if (change === 'user') state.authStore.user.id = 'viewer-2'
      else if (change === 'logout') state.authStore.isAuthenticated = false
      else if (change === 'comment')
        await wrapper.setProps({ comment: createComment({ id: 'new' }) })
      else wrapper.unmount()
      await flushPromises()
      pending.resolve()
      await flushPromises()
      expect(signal).toBeUndefined()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('preserves a reopened form and its pending request when an old report succeeds', async () => {
    const oldReport = Promise.withResolvers<void>()
    const currentReport = Promise.withResolvers<void>()
    state.discussionService.reportComment
      .mockReturnValueOnce(oldReport.promise)
      .mockReturnValueOnce(currentReport.promise)
    const { wrapper } = mountDiscussionCommentCard()
    await openReport(wrapper)
    await wrapper.get('textarea').setValue('Old report')
    await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
    await wrapper.findAll('.button-stub')[0]!.trigger('click')
    await openReport(wrapper)
    await wrapper.get('textarea').setValue('New report')
    await wrapper.findAll('.button-stub').at(-1)!.trigger('click')

    oldReport.resolve()
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('New report')
    expect(wrapper.findAll('.button-stub').at(-1)!.attributes('disabled')).toBeDefined()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    currentReport.resolve()
    await flushPromises()
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.reportSubmitted')
    expect(wrapper.find('.dialog-stub').exists()).toBe(false)
  })

  it('ignores an old report failure after cancel and allows a current failure to retry', async () => {
    const oldReport = Promise.withResolvers<void>()
    state.discussionService.reportComment.mockReturnValueOnce(oldReport.promise)
    const { wrapper } = mountDiscussionCommentCard()
    await openReport(wrapper)
    await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
    await wrapper.findAll('.button-stub')[0]!.trigger('click')
    oldReport.reject(new state.ApiError('Old report failed'))
    await flushPromises()
    expect(state.toastStore.error).not.toHaveBeenCalled()

    state.discussionService.reportComment.mockRejectedValueOnce(new state.ApiError('Try again'))
    await openReport(wrapper)
    await wrapper.get('textarea').setValue('Keep draft')
    await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('Try again')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Keep draft')
    expect(wrapper.findAll('.button-stub').at(-1)!.attributes('disabled')).toBeUndefined()
    await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
    await flushPromises()
    expect(state.toastStore.success).toHaveBeenCalledWith('comment.reportSubmitted')
  })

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
          {
            id: 'reply-cached',
            content: 'cached reply',
            created_at: '2026-04-14T00:00:00Z',
            user: { id: 'reply-author', username: 'eve', avatar_url: null },
          },
        ],
      }),
    })
    await cachedWrapper.find('.show-replies-btn').trigger('click')
    await flushPromises()
    expect(state.discussionService.getCommentReplies).not.toHaveBeenCalled()

    const pendingFetch = Promise.withResolvers<ReturnType<typeof createComment>[]>()
    state.discussionService.getCommentReplies.mockImplementationOnce(async () => ({
      items: await pendingFetch.promise,
      has_more: false,
      next_cursor: null,
    }))

    const { wrapper: fetchWrapper, context: fetchContext } = mountDiscussionCommentCard({
      comment: createComment({ id: 'discussion-abort', reply_count: 1 }),
    })
    await fetchWrapper.find('.show-replies-btn').trigger('click')
    const requestOptions = state.discussionService.getCommentReplies.mock.calls[0]?.[2] as {
      signal: AbortSignal
    }
    fetchWrapper.unmount()
    pendingFetch.resolve([createComment({ id: 'late-reply' })])
    await flushPromises()

    expect(requestOptions.signal.aborted).toBe(true)
    expect(fetchContext.onRepliesLoaded).not.toHaveBeenCalled()
  })

  it('suppresses a second deletion while the first is pending', async () => {
    state.authStore.user.id = 'author-1'
    const pending = Promise.withResolvers<void>()
    state.discussionService.deleteComment.mockReturnValueOnce(pending.promise)
    const { wrapper, context } = mountDiscussionCommentCard()

    await wrapper.get('.menu-btn').trigger('click')
    await wrapper.get('.menu-item.danger').trigger('click')
    await wrapper.get('.confirm-delete-btn').trigger('click')
    expect(wrapper.find('.confirm-delete-btn').exists()).toBe(false)

    await wrapper.get('.menu-btn').trigger('click')
    const deleteAction = wrapper.get('.menu-item.danger')
    await deleteAction.trigger('click')
    const duplicateConfirmation = wrapper.find('.confirm-delete-btn')
    if (duplicateConfirmation.exists()) await duplicateConfirmation.trigger('click')
    expect(state.discussionService.deleteComment).toHaveBeenCalledTimes(1)
    expect(deleteAction.attributes('disabled')).toBeDefined()
    expect(wrapper.get('.comment-delete-status').text()).toBe('common.loading')
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(context.onDeleted).not.toHaveBeenCalled()

    pending.resolve()
    await flushPromises()

    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.deleteSuccess')
    expect(context.onDeleted).toHaveBeenCalledExactlyOnceWith('discussion-comment-1')
    expect(wrapper.get('.comment-delete-status').text()).toBe('')
    wrapper.unmount()
  })
  it('only retries a failed deletion after another explicit confirmation', async () => {
    state.authStore.user.id = 'author-1'
    const pending = Promise.withResolvers<void>()
    state.discussionService.deleteComment.mockReturnValueOnce(pending.promise)
    const { wrapper, context } = mountDiscussionCommentCard()

    await wrapper.get('.menu-btn').trigger('click')
    await wrapper.get('.menu-item.danger').trigger('click')
    await wrapper.get('.confirm-delete-btn').trigger('click')
    pending.reject(new state.ApiError('delete failed'))
    await flushPromises()

    expect(state.discussionService.deleteComment).toHaveBeenCalledTimes(1)
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('delete failed')
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(context.onDeleted).not.toHaveBeenCalled()
    expect(wrapper.get('.comment-delete-status').text()).toBe('')

    await wrapper.get('.menu-btn').trigger('click')
    await wrapper.get('.menu-item.danger').trigger('click')
    expect(state.discussionService.deleteComment).toHaveBeenCalledTimes(1)
    await wrapper.get('.confirm-delete-btn').trigger('click')
    await flushPromises()

    expect(state.discussionService.deleteComment).toHaveBeenCalledTimes(2)
    expect(state.discussionService.deleteComment).toHaveBeenLastCalledWith('discussion-comment-1', {
      skipErrorToast: true,
    })
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.deleteSuccess')
    expect(context.onDeleted).toHaveBeenCalledExactlyOnceWith('discussion-comment-1')
    wrapper.unmount()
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

  function reply(id: string, overrides: Record<string, unknown> = {}) {
    return createComment({ id, content: id, ...overrides })
  }

  async function mountList(replyCount: number, replies: ReturnType<typeof createComment>[] = []) {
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
    return { root, replyIds }
  }

  beforeEach(() => {
    state.authStore.isAuthenticated = true
    state.authStore.user = { id: 'viewer-1', is_admin: false, roles: [] }
    state.discussionService.getComments.mockReset()
    state.discussionService.getCommentThread.mockReset()
    state.discussionService.getCommentReplies.mockReset()
    state.discussionService.likeComment.mockReset().mockResolvedValue(undefined)
    state.discussionService.unlikeComment.mockReset().mockResolvedValue(undefined)
    state.discussionService.deleteComment.mockReset().mockResolvedValue(undefined)
  })

  afterEach(() => {
    unmountList?.()
    unmountList = undefined
  })

  const discussionId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
  const sharedId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'

  async function mountSharedDiscussion(page = replyPage([reply('first')], 'next')) {
    state.discussionService.getComments.mockResolvedValueOnce(page)
    const route = reactive({
      name: 'discussion-detail',
      params: { id: discussionId },
      hash: `#comment-${sharedId}`,
    })
    const wrapper = mount(DiscussionCommentList, {
      props: { discussionId },
      global: {
        directives: { clickOutside: {} },
        mocks: { $t: (key: string) => key },
        provide: { [routeLocationKey as symbol]: route },
      },
    })
    unmountList = () => wrapper.unmount()
    await flushPromises()
    return wrapper
  }

  it('shows a read-only shared root until the normal discussion page contains it', async () => {
    const target = reply(sharedId, { discussion_id: discussionId, reply_count: 2 })
    state.discussionService.getCommentThread.mockResolvedValueOnce({
      discussion_id: discussionId,
      root_comment: target,
      thread: [],
    })
    const wrapper = await mountSharedDiscussion()
    expect(state.discussionService.getCommentThread).toHaveBeenCalledExactlyOnceWith(
      discussionId,
      sharedId,
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )
    const preview = wrapper.get(`#comment-${sharedId}`)
    expect(preview.text()).toContain('comment.sharedPreview')
    expect(preview.find('button').exists()).toBe(false)
    expect(wrapper.get('header').attributes('count')).toBe('1')
    state.discussionService.getComments.mockResolvedValueOnce(replyPage([target]))
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.findAll(`#comment-${sharedId}`)).toHaveLength(1)
    expect(wrapper.find(`#comment-${sharedId} .menu-btn`).exists()).toBe(true)
    expect(wrapper.get('header').attributes('count')).toBe('2')
    expect(wrapper.text()).not.toContain('comment.sharedPreview')
  })

  it('omits the empty state when only the shared discussion comment is visible', async () => {
    state.discussionService.getCommentThread.mockResolvedValueOnce({
      discussion_id: discussionId,
      thread: [reply(sharedId, { discussion_id: discussionId })],
    })
    const wrapper = await mountSharedDiscussion(replyPage([]))
    expect(wrapper.get(`#comment-${sharedId}`).text()).toContain('comment.sharedPreview')
    expect(wrapper.find('.empty-state').exists()).toBe(false)
  })

  it('ignores the previous viewer’s pending thread after an account change', async () => {
    const previous = Promise.withResolvers<unknown>()
    state.discussionService.getCommentThread
      .mockReturnValueOnce(previous.promise)
      .mockResolvedValueOnce({ discussion_id: discussionId, thread: [] })
    const wrapper = await mountSharedDiscussion()
    const signal = state.discussionService.getCommentThread.mock.calls[0]![2].signal as AbortSignal
    state.authStore.user.id = 'viewer-2'
    await flushPromises()
    expect(signal.aborted).toBe(true)
    previous.resolve({
      discussion_id: discussionId,
      thread: [reply(sharedId, { discussion_id: discussionId })],
    })
    await flushPromises()
    expect(wrapper.find('.linked-comment-preview').exists()).toBe(false)
    expect(wrapper.get(`#comment-${sharedId}`).text()).toContain('comment.sharedUnavailable')
  })

  it.each(['wrong discussion', 'mismatched item', 'failed request'])(
    'keeps the discussion available when the linked preview has a %s',
    async (failure) => {
      if (failure === 'failed request') {
        state.discussionService.getCommentThread.mockRejectedValueOnce(new Error('unavailable'))
      } else {
        state.discussionService.getCommentThread.mockResolvedValueOnce({
          discussion_id: failure === 'wrong discussion' ? 'other' : discussionId,
          thread: [
            reply(sharedId, {
              discussion_id: failure === 'mismatched item' ? 'other' : discussionId,
            }),
          ],
        })
      }
      const wrapper = await mountSharedDiscussion()
      expect(wrapper.text()).toContain('comment.sharedUnavailable')
      expect(wrapper.find('.linked-comment-preview').exists()).toBe(false)
      expect(wrapper.get('#comment-first').text()).toContain('first')
      expect(wrapper.find('.load-more-btn').exists()).toBe(true)
    }
  )

  it('reveals only the linked discussion reply without fetching a page or moving focus', async () => {
    state.discussionService.getComments.mockResolvedValueOnce(
      replyPage([
        createComment({ id: 'first', replies: [reply('unrelated')] }),
        createComment({ id: 'second', reply_count: 2, replies: [reply('linked')] }),
      ])
    )
    const route = reactive({
      name: 'discussion-detail',
      params: { id: 'discussion-1' },
      hash: '#comments',
    })
    const wrapper = mount(DiscussionCommentList, {
      attachTo: document.body,
      props: { discussionId: 'discussion-1' },
      global: {
        directives: { clickOutside: {} },
        mocks: { $t: (key: string) => key },
        provide: { [routeLocationKey as symbol]: route },
      },
    })
    unmountList = () => wrapper.unmount()
    await flushPromises()
    expect(wrapper.find('#comment-linked').exists()).toBe(false)
    const other = wrapper.get<HTMLButtonElement>('#comment-first .show-replies-btn').element
    other.focus()
    route.hash = '#comment-linked'
    await flushPromises()

    expect(wrapper.get('#comment-linked').text()).toContain('linked')
    expect(wrapper.find('#comment-unrelated').exists()).toBe(false)
    expect(wrapper.get('#comment-second .load-more-replies').text()).toContain(
      'comment.loadMoreReplies'
    )
    expect(document.activeElement).toBe(other)
    expect(state.discussionService.getCommentReplies).not.toHaveBeenCalled()
  })

  it('focuses the first preloaded reply when expanding without a request', async () => {
    const { root } = await mountList(1, [reply('cached')])
    const action = root.get<HTMLButtonElement>('.show-replies-btn')
    action.element.focus()
    await action.trigger('click')
    await flushPromises()

    expect(state.discussionService.getCommentReplies).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(root.get('#comment-cached').element)
  })

  it('focuses newly visible replies and keeps focus on the action for duplicate pages', async () => {
    state.discussionService.getCommentReplies
      .mockResolvedValueOnce(replyPage([reply('a')], 'second'))
      .mockResolvedValueOnce(replyPage([reply('a')], 'third'))
      .mockResolvedValueOnce(replyPage([reply('a'), reply('b')]))
    const { root } = await mountList(2)
    const action = root.get<HTMLButtonElement>('.show-replies-btn')
    action.element.focus()
    await action.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(root.get('#comment-a').element)
    expect(root.get('.reply-status[role="status"]').text()).toBe('comment.repliesPagination.loaded')

    action.element.focus()
    await action.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(action.element)
    expect(root.get('.reply-status[role="status"]').text()).toBe(
      'comment.repliesPagination.unchanged'
    )

    await action.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(root.get('#comment-b').element)
    expect(root.get('.reply-status[role="status"]').text()).toBe(
      'comment.repliesPagination.finished'
    )
  })

  it.each([true, false])(
    'announces an empty last page and respects moved focus (%s)',
    async (moved) => {
      const pending = Promise.withResolvers<ReturnType<typeof replyPage>>()
      state.discussionService.getCommentReplies.mockReturnValueOnce(pending.promise)
      const { root } = await mountList(1)
      const action = root.get<HTMLButtonElement>('.show-replies-btn')
      const menu = root.get<HTMLButtonElement>('.menu-btn')
      action.element.focus()
      await action.trigger('click')
      if (moved) menu.element.focus()
      pending.resolve(replyPage([]))
      await flushPromises()

      const status = root.get('.reply-status[role="status"]')
      expect(status.text()).toBe('comment.repliesPagination.empty')
      expect(status.classes()).not.toContain('sr-only')
      expect(document.activeElement).toBe(moved ? menu.element : status.element)
    }
  )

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
      { limit: 20, cursor: nextCursor },
      expect.any(Object)
    )
    expect(replyIds()).toEqual(['comment-reply-a', 'comment-reply-c', 'comment-discussion-reply-1'])
    expect(root.props('comment').reply_count).toBe(3)
    expect(root.find('.load-more-replies').exists()).toBe(false)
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
    expect(state.discussionService.deleteComment).toHaveBeenCalledWith(
      'reply-a',
      expect.any(Object)
    )

    const like = root.get('#comment-reply-b button[aria-pressed]')
    await like.trigger('click')
    await flushPromises()
    expect(like.attributes('aria-pressed')).toBe('true')
    await like.trigger('click')
    await flushPromises()
    expect(state.discussionService.unlikeComment).toHaveBeenCalledWith('reply-b', {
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
      { limit: 20, cursor: lastCursor },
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
    const status = root.get('.reply-status[role="status"][id]')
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
      { limit: 20, cursor: null },
      expect.any(Object)
    )
    expect(root.get('#comment-reply-a').text()).toContain('reply-a')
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
      { limit: 20, cursor },
      expect.any(Object)
    )
    expect(replyIds()).toEqual(['comment-reply-a', 'comment-reply-b'])
    expect(root.find('.load-more-replies').exists()).toBe(false)
  })
})
