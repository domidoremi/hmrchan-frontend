import { flushPromises, mount } from '@vue/test-utils'
import { h, reactive, toRefs } from 'vue'
import { routeLocationKey } from 'vue-router'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Comment, CommentAttachment } from '@/types'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import {
  hasActiveUpdateBlockers,
  resetUpdateBlockersForTest,
} from '@/utils/app-update/updateBlockers'
import { commentTreeContextKey } from '../commentTreeContext'

const state = vi.hoisted(() => ({
  likeComment: vi.fn().mockResolvedValue({ success: true }),
  unlikeComment: vi.fn().mockResolvedValue({ success: true }),
  favoriteComment: vi.fn().mockResolvedValue({ success: true }),
  unfavoriteComment: vi.fn().mockResolvedValue({ success: true }),
  deleteComment: vi.fn().mockResolvedValue({ success: true }),
  reportComment: vi.fn().mockResolvedValue({ success: true }),
  fetchReplies: vi.fn().mockResolvedValue({ success: true }),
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
}))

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
    useCommentsStore: () => ({
      likeComment: state.likeComment,
      unlikeComment: state.unlikeComment,
      favoriteComment: state.favoriteComment,
      unfavoriteComment: state.unfavoriteComment,
      deleteComment: state.deleteComment,
      reportComment: state.reportComment,
      fetchReplies: state.fetchReplies,
    }),
    useToastStore: () => state.toastStore,
  }
})

vi.mock('@/utils/avatarPresentation', () => ({
  getAvatarFallbackLabel: vi.fn(() => 'A'),
}))

vi.mock('@/utils/user', () => ({
  getUserDisplayName: vi.fn((user: { username: string }) => user.username),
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

vi.mock('@/components/comment/shared/CommentItemShell.vue', () => ({
  default: {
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

vi.mock('../CommentForm.vue', () => ({
  default: {
    props: ['replyToUsername'],
    emits: ['cancel', 'submitted'],
    methods: {
      focus: state.replyFormFocus,
      setContent: state.replyFormSetContent,
    },
    template: `
      <div class="comment-form-stub">
        <span class="reply-to-user">{{ replyToUsername }}</span>
        <button type="button" class="cancel-reply-btn" @click="$emit('cancel')">cancel</button>
        <button type="button" class="submit-reply-btn" @click="$emit('submitted')">submit</button>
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

import CommentCard from '../CommentCard.vue'
import Button from '@/components/ui/Button.vue'
import Textarea from '@/components/ui/Textarea.vue'

function createComment(overrides: Partial<Comment> = {}): Comment {
  return {
    id: 'comment-1',
    parent_id: null,
    content: 'Hello world',
    created_at: '2026-04-14T00:00:00Z',
    like_count: 2,
    reply_count: 0,
    is_liked: false,
    is_favorited: false,
    is_thread_owner: false,
    images: [],
    replies: [],
    user: {
      id: 'author-1',
      username: 'alice',
      avatar_url: null,
      level: 'user',
    },
    ...overrides,
  }
}

function mountCommentCard({
  comment = createComment(),
  props = {},
  onDeleted = vi.fn(),
  onReplySubmitted = vi.fn(),
  attachToBody = false,
} = {}) {
  const wrapper = mount(CommentCard, {
    ...(attachToBody ? { attachTo: document.body } : {}),
    props: {
      comment,
      postId: 'post-1',
      ...props,
    },
    global: {
      directives: {
        clickOutside: {},
      },
      provide: {
        [commentTreeContextKey as symbol]: {
          onDeleted,
          onReplySubmitted,
        },
      },
      mocks: {
        $t: (key: string) => key,
      },
    },
  })
  if (attachToBody) onTestFinished(() => wrapper.unmount())

  return { wrapper, onDeleted, onReplySubmitted }
}

async function openReportDialog(wrapper: ReturnType<typeof mountCommentCard>['wrapper']) {
  await wrapper.get('.menu-btn').trigger('click')
  await wrapper.findAll('.menu-item').at(-1)!.trigger('click')
}

async function openDeleteDialog() {
  state.authStore.user.is_admin = true
  const card = mountCommentCard()
  await card.wrapper.get('.menu-btn').trigger('click')
  await card.wrapper.get('.menu-item.danger').trigger('click')
  return card
}

function createReplies(count: number) {
  return Array.from({ length: count }, (_, index) =>
    createComment({ id: `reply-${index + 1}`, content: `Reply ${index + 1}` })
  )
}

const favoriteActions = [
  { action: 'favoriteComment', favorited: false, error: 'comment.error.favoriteFailed' },
  { action: 'unfavoriteComment', favorited: true, error: 'comment.error.unfavoriteFailed' },
] as const

describe('CommentCard', () => {
  beforeEach(() => {
    resetUpdateBlockersForTest()
    state.authStore.user = {
      id: 'viewer-1',
      is_admin: false,
      roles: [],
    }
    state.authStore.isAuthenticated = true
    transitionAuthSessionScope('viewer-1')
    state.likeComment.mockReset().mockResolvedValue({ success: true })
    state.unlikeComment.mockReset().mockResolvedValue({ success: true })
    state.favoriteComment.mockReset().mockResolvedValue({ success: true })
    state.unfavoriteComment.mockReset().mockResolvedValue({ success: true })
    state.deleteComment.mockReset().mockResolvedValue({ success: true })
    state.reportComment.mockReset().mockResolvedValue({ success: true })
    state.fetchReplies.mockReset().mockResolvedValue({
      success: true,
      nextCursor: null,
      firstAddedId: null,
    })
    state.copyToClipboard.mockReset().mockResolvedValue(true)
    state.replyFormFocus.mockReset()
    state.replyFormSetContent.mockReset()
    state.toastStore.warning.mockReset()
    state.toastStore.error.mockReset()
    state.toastStore.success.mockReset()
  })

  it('renders badges, reply indicator, and gallery content branches', () => {
    const { wrapper } = mountCommentCard({
      comment: createComment({
        is_thread_owner: true,
        replied_to_user: { id: 'author-2', username: 'bob' },
        images: [{ id: 'image-1', url: '/full.png', thumbnail_url: '/thumb.png', filename: 'img' }],
        user: {
          id: 'author-1',
          username: 'alice',
          avatar_url: null,
          level: 'admin',
        },
      }),
    })

    expect(wrapper.text()).toContain('comment.threadOwner')
    expect(wrapper.text()).toContain('ADMIN')
    expect(wrapper.find('.reply-indicator').exists()).toBe(true)
    expect(wrapper.find('.comment-gallery__image').attributes('src')).toBe('/full.png')
  })

  it('keeps image fallback progress across interactions until attachments change', async () => {
    const image = { id: 'image-1', url: '/full.png', thumbnail_url: '/thumb.png' }
    const comment = createComment({ images: [image] })
    const { wrapper } = mountCommentCard({ comment })
    const selector = '.comment-gallery__image'

    await wrapper.get(selector).trigger('error')
    expect(wrapper.get(selector).attributes('src')).toBe('/thumb.png')
    const liked = { ...comment, is_liked: true }
    await wrapper.setProps({ comment: liked })
    expect(wrapper.get(selector).attributes('src')).toBe('/thumb.png')

    await wrapper.get(selector).trigger('error')
    expect(wrapper.find(selector).exists()).toBe(false)
    await wrapper.setProps({ comment: { ...liked, is_favorited: true } })
    expect(wrapper.find(selector).exists()).toBe(false)

    const images = [{ ...image, url: '/replacement.png' }]
    await wrapper.setProps({ comment: { ...liked, images } })
    expect(wrapper.get(selector).attributes('src')).toBe('/replacement.png')
  })

  it('drops unsafe backend-provided comment image URLs and falls back to a safe full image', () => {
    const { wrapper } = mountCommentCard({
      comment: createComment({
        images: [
          // Preserve the malformed backend attachment for this defensive test.
          {
            id: 'unsafe',
            url: 'javascript:alert(1)',
            thumbnail_url: null,
            filename: 'bad',
          } as unknown as CommentAttachment,
          { id: 'safe', url: '/full.png', thumbnail_url: 'data:text/html,bad', filename: 'ok' },
        ],
      }),
    })

    expect(wrapper.findAll('.comment-gallery__item')).toHaveLength(1)
    expect(wrapper.find('.comment-gallery__item').attributes('href')).toBe('/full.png')
    expect(wrapper.find('.comment-gallery__image').attributes('src')).toBe('/full.png')
  })

  it('opens the reply form, pre-fills mention for nested replies, and submits through the thread context', async () => {
    const { wrapper, onReplySubmitted } = mountCommentCard({
      comment: createComment(),
      props: {
        depth: 1,
        rootId: 'root-1',
      },
    })

    await wrapper.findAll('.action-btn')[1]!.trigger('click')
    await flushPromises()

    expect(wrapper.find('.comment-form-stub').exists()).toBe(true)
    expect(state.replyFormSetContent).toHaveBeenCalledWith('@alice ')
    expect(state.replyFormFocus).toHaveBeenCalled()

    await wrapper.find('.submit-reply-btn').trigger('click')
    await flushPromises()

    expect(wrapper.find('.comment-form-stub').exists()).toBe(false)
    expect(onReplySubmitted).toHaveBeenCalledWith('root-1')
  })

  it('keeps the nested reply draft when reopening its active form', async () => {
    const { wrapper } = mountCommentCard({ props: { depth: 1, rootId: 'root-1' } })
    const replyButton = wrapper.findAll('.action-btn')[1]!

    await replyButton.trigger('click')
    await flushPromises()
    expect(state.replyFormSetContent).toHaveBeenCalledExactlyOnceWith('@alice ')
    expect(state.replyFormFocus).toHaveBeenCalledTimes(1)

    await replyButton.trigger('click')
    await flushPromises()
    expect(state.replyFormSetContent).toHaveBeenCalledTimes(1)
    expect(state.replyFormFocus).toHaveBeenCalledTimes(2)

    await wrapper.find('.cancel-reply-btn').trigger('click')
    expect(wrapper.find('.comment-form-stub').exists()).toBe(false)

    await replyButton.trigger('click')
    await flushPromises()
    expect(state.replyFormSetContent).toHaveBeenCalledTimes(2)
    expect(state.replyFormSetContent).toHaveBeenLastCalledWith('@alice ')
    expect(state.replyFormFocus).toHaveBeenCalledTimes(3)
  })

  it.each([0, 1])('refocuses an open reply without overwriting it at depth %i', async (depth) => {
    const { wrapper } = mountCommentCard({ props: { depth, rootId: 'root-1' } })
    const reply = wrapper.get('.action-btn:not([aria-pressed])')
    const prefills = depth === 0 ? [] : [['@alice ']]
    await reply.trigger('click')
    await flushPromises()
    const form = wrapper.get('.comment-form-stub').element
    await reply.trigger('click')
    await flushPromises()
    expect(wrapper.get('.comment-form-stub').element).toBe(form)
    expect(state.replyFormFocus).toHaveBeenCalledTimes(2)
    expect(state.replyFormSetContent.mock.calls).toEqual(prefills)

    await wrapper.get('.cancel-reply-btn').trigger('click')
    expect(wrapper.find('.comment-form-stub').exists()).toBe(false)
    await reply.trigger('click')
    await flushPromises()
    expect(state.replyFormFocus).toHaveBeenCalledTimes(3)
    expect(state.replyFormSetContent.mock.calls).toEqual([...prefills, ...prefills])
  })

  it('closes the reply form on cancel and keeps reply disabled for unauthenticated users', async () => {
    const { wrapper } = mountCommentCard()

    await wrapper.findAll('.action-btn')[1]!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.comment-form-stub').exists()).toBe(true)

    await wrapper.find('.cancel-reply-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('.comment-form-stub').exists()).toBe(false)

    state.authStore.isAuthenticated = false
    const { wrapper: guestWrapper } = mountCommentCard()
    expect(guestWrapper.findAll('.action-btn')[1]!.attributes('disabled')).toBeDefined()
  })

  it('toggles likes between like and unlike branches', async () => {
    const { wrapper } = mountCommentCard()
    await wrapper.findAll('.action-btn')[0]!.trigger('click')
    expect(state.likeComment).toHaveBeenCalledWith('comment-1')

    const { wrapper: likedWrapper } = mountCommentCard({
      comment: createComment({ is_liked: true }),
    })
    await likedWrapper.findAll('.action-btn')[0]!.trigger('click')
    expect(state.unlikeComment).toHaveBeenCalledWith('comment-1')
  })

  it.each([
    { action: 'likeComment', liked: false, error: 'comment.error.likeFailed' },
    { action: 'unlikeComment', liked: true, error: 'comment.error.unlikeFailed' },
  ] as const)(
    'blocks duplicate $action requests and allows retry after failure',
    async ({ action, liked, error }) => {
      const pending = Promise.withResolvers<{ success: boolean; error: string }>()
      state[action].mockReturnValueOnce(pending.promise)
      const { wrapper } = mountCommentCard({ comment: createComment({ is_liked: liked }) })
      const like = wrapper.get('.action-btn[aria-pressed]')
      await Promise.all([like.trigger('click'), like.trigger('click')])
      expect(state[action]).toHaveBeenCalledExactlyOnceWith('comment-1')
      expect(like.attributes('disabled')).toBeDefined()

      pending.resolve({ success: false, error })
      await flushPromises()
      expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith(error)
      expect(like.attributes('aria-pressed')).toBe(String(liked))
      await like.trigger('click')
      expect(state[action]).toHaveBeenCalledTimes(2)
    }
  )

  it('keeps a new like pending when the previous session fails and ignores failures after unmount', async () => {
    const previous = Promise.withResolvers<{ success: boolean; error: string }>()
    const current = Promise.withResolvers<{ success: boolean; error: string }>()
    state.likeComment.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
    const { wrapper } = mountCommentCard()
    const like = wrapper.get('.action-btn[aria-pressed]')
    await like.trigger('click')
    transitionAuthSessionScope('viewer-2')
    transitionAuthSessionScope('viewer-1')
    await flushPromises()
    await like.trigger('click')
    expect(state.likeComment).toHaveBeenCalledTimes(2)

    const failure = { success: false, error: 'comment.error.likeFailed' }
    previous.resolve(failure)
    await flushPromises()
    expect(like.attributes('disabled')).toBeDefined()
    wrapper.unmount()
    current.resolve(failure)
    await flushPromises()
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('handles favorite and unfavorite actions for authenticated and guest users', async () => {
    const { wrapper } = mountCommentCard()
    await wrapper.find('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item')[0]!.trigger('click')
    expect(state.favoriteComment).toHaveBeenCalledWith('comment-1')
    expect(state.toastStore.success).toHaveBeenCalledWith('comment.favoriteSuccess')

    const { wrapper: favoritedWrapper } = mountCommentCard({
      comment: createComment({ is_favorited: true }),
    })
    await favoritedWrapper.find('.menu-btn').trigger('click')
    await favoritedWrapper.findAll('.menu-item')[0]!.trigger('click')
    expect(state.unfavoriteComment).toHaveBeenCalledWith('comment-1')

    state.authStore.isAuthenticated = false
    const { wrapper: guestWrapper } = mountCommentCard()
    await guestWrapper.find('.menu-btn').trigger('click')
    await guestWrapper.findAll('.menu-item')[0]!.trigger('click')
    expect(state.toastStore.warning).toHaveBeenCalledWith('comment.loginRequired')
  })

  it.each(favoriteActions)(
    'blocks duplicate $action requests and allows retry after failure',
    async ({ action, favorited, error }) => {
      const pending = Promise.withResolvers<{ success: boolean; error: string }>()
      state[action].mockReturnValueOnce(pending.promise)
      const { wrapper } = mountCommentCard({ comment: createComment({ is_favorited: favorited }) })

      await wrapper.get('.menu-btn').trigger('click')
      const favorite = wrapper.get('.menu-item')
      await Promise.all([favorite.trigger('click'), favorite.trigger('click')])
      expect(state[action]).toHaveBeenCalledExactlyOnceWith('comment-1')
      await wrapper.get('.menu-btn').trigger('click')
      const retry = wrapper.get('.menu-item')
      expect(retry.attributes('disabled')).toBeDefined()
      expect(wrapper.get('.action-btn[aria-pressed]').attributes('disabled')).toBeUndefined()

      pending.resolve({ success: false, error })
      await flushPromises()
      expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith(error)
      expect(state.toastStore.success).not.toHaveBeenCalled()
      await retry.trigger('click')
      expect(state[action]).toHaveBeenCalledTimes(2)
    }
  )

  it.each(
    favoriteActions.flatMap((action) =>
      (['account switch', 'same account return', 'unmount'] as const).flatMap((change) =>
        (['success', 'failure'] as const).map((outcome) => ({ ...action, change, outcome }))
      )
    )
  )(
    'ignores a stale $action $outcome after $change',
    async ({ action, favorited, error, change, outcome }) => {
      const pending = Promise.withResolvers<{ success: boolean; error?: string }>()
      state[action].mockReturnValueOnce(pending.promise)
      const { wrapper } = mountCommentCard({ comment: createComment({ is_favorited: favorited }) })
      await wrapper.find('.menu-btn').trigger('click')
      await wrapper.findAll('.menu-item')[0]!.trigger('click')
      expect(state[action]).toHaveBeenCalledExactlyOnceWith('comment-1')

      if (change === 'unmount') {
        wrapper.unmount()
      } else {
        transitionAuthSessionScope('viewer-2')
        if (change === 'same account return') transitionAuthSessionScope('viewer-1')
      }
      pending.resolve(outcome === 'success' ? { success: true } : { success: false, error })
      await flushPromises()

      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(state.toastStore.success).not.toHaveBeenCalled()
    }
  )

  it('notifies the pending post anchor with the mounted comment element', () => {
    const onAnchorMounted = vi.fn()
    const route = {
      name: 'post-detail',
      params: { id: 'post-1' },
      hash: '#comment-comment-1',
      meta: { onAnchorMounted },
    }
    const wrapper = mount(CommentCard, {
      attachTo: document.body,
      props: { comment: createComment(), postId: 'post-1' },
      global: {
        provide: { [routeLocationKey]: route },
        directives: { clickOutside: {} },
        mocks: { $t: (key: string) => key },
      },
    })
    onTestFinished(() => wrapper.unmount())
    expect(onAnchorMounted).toHaveBeenCalledExactlyOnceWith(
      wrapper.get('#comment-comment-1').element
    )
  })

  it('shares a direct comment link and reports copy failures', async () => {
    const { wrapper } = mountCommentCard()

    await wrapper.find('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item')[1]!.trigger('click')
    expect(state.copyToClipboard).toHaveBeenCalledWith(
      'http://localhost:3000/post/post-1#comment-comment-1'
    )
    expect(state.toastStore.success).toHaveBeenCalledWith('comment.shareSuccess')

    state.copyToClipboard.mockReset().mockResolvedValue(false)
    const { wrapper: failureWrapper } = mountCommentCard()
    await failureWrapper.find('.menu-btn').trigger('click')
    await failureWrapper.findAll('.menu-item')[1]!.trigger('click')
    expect(state.toastStore.error).toHaveBeenCalledWith('common.error')
  })

  it('deletes comments for authors and reports delete failures', async () => {
    state.authStore.user = {
      id: 'author-1',
      is_admin: false,
      roles: [],
    }
    const { wrapper, onDeleted } = mountCommentCard()

    await wrapper.find('.menu-btn').trigger('click')
    const deleteButton = wrapper.find('.menu-item.danger')
    expect(deleteButton.exists()).toBe(true)
    await deleteButton.trigger('click')
    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(true)

    await wrapper.find('.confirm-delete-btn').trigger('click')
    await flushPromises()
    expect(state.deleteComment).toHaveBeenCalledWith('post-1', 'comment-1')
    expect(state.toastStore.success).toHaveBeenCalledWith('comment.deleteSuccess')
    expect(onDeleted).toHaveBeenCalledWith('comment-1')

    state.deleteComment.mockReset().mockResolvedValue({ success: false })
    const { wrapper: failureWrapper } = mountCommentCard()
    await failureWrapper.find('.menu-btn').trigger('click')
    await failureWrapper.find('.menu-item.danger').trigger('click')
    await failureWrapper.find('.confirm-delete-btn').trigger('click')
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledWith('comment.error.deleteFailed')
  })

  it.each(['comment', 'post'])(
    'closes the delete confirmation after a %s change',
    async (change) => {
      const { wrapper } = await openDeleteDialog()
      if (change === 'comment')
        await wrapper.setProps({ comment: createComment({ id: 'comment-2' }) })
      else await wrapper.setProps({ postId: 'post-2' })
      expect(wrapper.find('.confirm-delete-btn').exists()).toBe(false)
      expect(state.deleteComment).not.toHaveBeenCalled()
      wrapper.unmount()
    }
  )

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
      expect(state.deleteComment).not.toHaveBeenCalled()
      expect(wrapper.find('.confirm-delete-btn').exists()).toBe(false)

      await wrapper.get('.menu-btn').trigger('click')
      await wrapper.get('.menu-item.danger').trigger('click')
      await wrapper.get('.confirm-delete-btn').trigger('click')
      expect(state.deleteComment).toHaveBeenCalledOnce()
      wrapper.unmount()
    }
  )

  it('blocks repeated delete confirmations while pending and allows retry after failure', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.deleteComment.mockReturnValueOnce(pending.promise)
    const { wrapper, onDeleted } = await openDeleteDialog()
    const confirm = wrapper.get('.confirm-delete-btn')
    await Promise.all([confirm.trigger('click'), confirm.trigger('click')])
    expect(state.deleteComment).toHaveBeenCalledExactlyOnceWith('post-1', 'comment-1')
    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(false)

    await wrapper.get('.menu-btn').trigger('click')
    const deleteButton = wrapper.get('.menu-item.danger')
    expect(deleteButton.attributes('disabled')).toBeDefined()
    pending.resolve({ success: false })
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('comment.error.deleteFailed')
    expect(onDeleted).not.toHaveBeenCalled()

    await deleteButton.trigger('click')
    await wrapper.get('.confirm-delete-btn').trigger('click')
    await flushPromises()
    expect(state.deleteComment).toHaveBeenCalledTimes(2)
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.deleteSuccess')
    expect(onDeleted).toHaveBeenCalledExactlyOnceWith('comment-1')
  })

  it.each(
    (['account switch', 'same account return'] as const).flatMap((change) =>
      (['success', 'failure'] as const).map((outcome) => ({ change, outcome }))
    )
  )('ignores a stale delete $outcome after $change', async ({ change, outcome }) => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.deleteComment.mockReturnValueOnce(pending.promise)
    const { wrapper, onDeleted } = await openDeleteDialog()
    await wrapper.get('.confirm-delete-btn').trigger('click')
    expect(state.deleteComment).toHaveBeenCalledExactlyOnceWith('post-1', 'comment-1')

    transitionAuthSessionScope('viewer-2')
    if (change === 'same account return') transitionAuthSessionScope('viewer-1')
    pending.resolve({ success: outcome === 'success' })
    await flushPromises()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()
    expect(onDeleted).not.toHaveBeenCalled()
  })

  it('ignores a delete failure after the card unmounts', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.deleteComment.mockReturnValueOnce(pending.promise)
    const { wrapper, onDeleted } = await openDeleteDialog()
    await wrapper.get('.confirm-delete-btn').trigger('click')
    expect(state.deleteComment).toHaveBeenCalledExactlyOnceWith('post-1', 'comment-1')

    wrapper.unmount()
    pending.resolve({ success: false })
    await flushPromises()
    expect(state.toastStore.error).not.toHaveBeenCalled()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(onDeleted).not.toHaveBeenCalled()
  })

  it('keeps the success toast when deleting removes the card before the call returns', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.deleteComment.mockReturnValueOnce(pending.promise)
    const { wrapper, onDeleted } = await openDeleteDialog()
    await wrapper.get('.confirm-delete-btn').trigger('click')
    wrapper.unmount()
    pending.resolve({ success: true })
    await flushPromises()
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.deleteSuccess')
    expect(state.toastStore.error).not.toHaveBeenCalled()
    expect(onDeleted).toHaveBeenCalledExactlyOnceWith('comment-1')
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
            comments.map((comment) => h(CommentCard, { comment, postId: 'post-1' }))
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
      const cards = wrapper.findAllComponents(CommentCard)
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

  it('protects the report after focus leaves the description until dismissal', async () => {
    const { wrapper } = mountCommentCard({ attachToBody: true })
    expect(hasActiveUpdateBlockers()).toBe(false)
    await wrapper.get('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item').at(-1)!.trigger('click')
    const description = wrapper.get<HTMLTextAreaElement>('textarea')
    description.element.focus()
    await description.setValue('Keep this report')
    const cancel = wrapper.get<HTMLButtonElement>('.dialog-stub .button-stub')
    cancel.element.focus()
    expect(document.activeElement).toBe(cancel.element)
    expect(hasActiveUpdateBlockers()).toBe(true)
    await cancel.trigger('click')
    expect(hasActiveUpdateBlockers()).toBe(false)
  })

  it('submits reports successfully and surfaces report failures', async () => {
    const { wrapper } = mountCommentCard()

    await wrapper.find('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item')[2]!.trigger('click')
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)

    await wrapper.findAll('.button-stub')[1]!.trigger('click')
    await flushPromises()
    expect(state.reportComment).toHaveBeenCalledWith('comment-1', 'spam', undefined, {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(state.toastStore.success).toHaveBeenCalledWith('comment.reportSubmitted')

    state.reportComment
      .mockReset()
      .mockResolvedValue({ success: false, error: 'comment.error.reportFailed' })
    const { wrapper: failureWrapper } = mountCommentCard()
    await failureWrapper.find('.menu-btn').trigger('click')
    await failureWrapper.findAll('.menu-item')[2]!.trigger('click')
    await failureWrapper.findAll('.button-stub')[1]!.trigger('click')
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledWith('comment.error.reportFailed')
    expect(hasActiveUpdateBlockers()).toBe(true)
    failureWrapper.unmount()
    expect(hasActiveUpdateBlockers()).toBe(false)
  })

  it.each(
    (['close and reopen', 'session change', 'owner change', 'unmount'] as const).flatMap((change) =>
      (['success', 'failure'] as const).map((outcome) => ({ change, outcome }))
    )
  )('ignores a stale report $outcome after $change', async ({ change, outcome }) => {
    const pending = Promise.withResolvers<{ success: boolean; error?: string }>()
    const replacement = Promise.withResolvers<{ success: boolean; error?: string }>()
    state.reportComment
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(replacement.promise)
    const { wrapper } = mountCommentCard()
    await wrapper.get('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item').at(-1)!.trigger('click')
    await wrapper.get('textarea').setValue('Original report')
    await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
    const signal = state.reportComment.mock.calls[0]?.[3]?.signal as AbortSignal | undefined

    if (change === 'unmount') wrapper.unmount()
    else {
      if (change === 'close and reopen') {
        const dialog = wrapper.findComponent({ name: 'Dialog' })
        dialog.vm.$emit('update:isOpen', false)
        dialog.vm.$emit('update:isOpen', true)
      } else if (change === 'session change') transitionAuthSessionScope('viewer-1')
      else state.authStore.user.id = 'viewer-2'
      await wrapper.get('textarea').setValue('New report draft')
      await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
    }

    pending.resolve({ success: outcome === 'success', error: 'Old report failed' })
    await flushPromises()
    expect(signal?.aborted).toBe(true)
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()
    if (change === 'unmount') return
    expect(state.reportComment).toHaveBeenCalledTimes(2)
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('New report draft')
    expect(wrapper.findAllComponents(Button).at(-1)!.props('loading')).toBe(true)
    replacement.resolve({ success: true })
    await flushPromises()
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.reportSubmitted')
    expect(wrapper.find('.dialog-stub').exists()).toBe(false)
    wrapper.unmount()
  })

  it.each(['comment', 'post', 'sign out'])(
    'clears a report draft and dismisses the dialog after a %s change',
    async (change) => {
      const { wrapper } = mountCommentCard()
      await openReportDialog(wrapper)
      await wrapper.get('select').setValue('other')
      await wrapper.get('textarea').setValue('Old report')
      if (change === 'comment') await wrapper.setProps({ comment: createComment({ id: 'other' }) })
      else if (change === 'post') await wrapper.setProps({ postId: 'other' })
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
    const { wrapper } = mountCommentCard()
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
    const { wrapper } = mountCommentCard()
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
    const { wrapper } = mountCommentCard()
    await openReportDialog(wrapper)
    await wrapper.get('textarea').setValue('Private report')
    const submit = wrapper.findAll('.button-stub').at(-1)!
    state.authStore.user.id = 'viewer-2'
    await submit.trigger('click')
    expect(state.reportComment).not.toHaveBeenCalled()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
    wrapper.unmount()
  })

  it('resets the reason and description before reusing the report dialog after success', async () => {
    const { wrapper } = mountCommentCard()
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
    const pending = Promise.withResolvers<{ success: boolean; error?: string }>()
    state.reportComment.mockReturnValueOnce(pending.promise)
    const { wrapper } = mountCommentCard()
    await wrapper.get('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item').at(-1)!.trigger('click')
    await wrapper.get('textarea').setValue('Keep this description')
    const submit = wrapper.findAll('.button-stub').at(-1)!
    await Promise.all([submit.trigger('click'), submit.trigger('click')])
    const requestsWhilePending = state.reportComment.mock.calls.length
    expect(hasActiveUpdateBlockers()).toBe(true)
    pending.resolve({ success: false, error: 'Report failed' })
    await flushPromises()

    expect(requestsWhilePending).toBe(1)
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('Report failed')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Keep this description')
    expect(hasActiveUpdateBlockers()).toBe(true)
    expect(wrapper.findAllComponents(Button).at(-1)!.props('loading')).toBe(false)
    await submit.trigger('click')
    await flushPromises()
    expect(state.reportComment).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.dialog-stub').exists()).toBe(false)
    expect(hasActiveUpdateBlockers()).toBe(false)
    wrapper.unmount()
  })

  it('keeps an unconfirmed report description open when the submitted report succeeds', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.reportComment.mockReturnValueOnce(pending.promise)
    const { wrapper } = mountCommentCard()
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

      pending.resolve({ success: true })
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
      expect(state.reportComment).toHaveBeenCalledTimes(2)
      expect(state.reportComment.mock.calls[1]?.[2]).toBe('Original description 新草稿')
      expect(wrapper.find('.dialog-stub').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['reason', 'description'] as const)(
    'preserves a newer report %s when the submitted report succeeds',
    async (field) => {
      const pending = Promise.withResolvers<{ success: boolean }>()
      state.reportComment.mockReturnValueOnce(pending.promise)
      const { wrapper } = mountCommentCard()
      await wrapper.get('.menu-btn').trigger('click')
      await wrapper.findAll('.menu-item').at(-1)!.trigger('click')
      await wrapper.get('textarea').setValue('Original description')
      await wrapper.findAll('.button-stub').at(-1)!.trigger('click')
      if (field === 'reason') await wrapper.get('select').setValue('other')
      else await wrapper.get('textarea').setValue('Updated description')
      pending.resolve({ success: true })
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

  it('completes a partial preview, retries the same cursor in place, and focuses newly loaded replies', async () => {
    const replies = createReplies(5)
    const first = Promise.withResolvers<{
      success: true
      nextCursor: string
      firstAddedId: string
    }>()
    const retry = Promise.withResolvers<{
      success: true
      nextCursor: null
      firstAddedId: string
    }>()
    const cursor = 'replies+/=opaque'
    state.fetchReplies
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ success: false, error: 'failed' })
      .mockReturnValueOnce(retry.promise)

    const comment = createComment({ reply_count: 5, replies: replies.slice(0, 3) })
    const { wrapper } = mountCommentCard({ comment, attachToBody: true })
    const action = () => wrapper.get<HTMLButtonElement>('.show-replies-btn')
    const button = action().element
    button.focus()
    expect(document.activeElement).toBe(button)
    await action().trigger('click')
    expect(state.fetchReplies).toHaveBeenCalledOnce()
    expect(state.fetchReplies.mock.calls[0]?.[2]?.cursor ?? null).toBeNull()
    expect(action().element).toBe(button)
    expect(document.activeElement).toBe(button)
    await action().trigger('click')
    expect(state.fetchReplies).toHaveBeenCalledOnce()

    await wrapper.setProps({ comment: { ...comment, replies: replies.slice(0, 4) } })
    first.resolve({ success: true, nextCursor: cursor, firstAddedId: 'reply-4' })
    await flushPromises()
    expect(wrapper.find('#comment-reply-4').exists()).toBe(true)
    expect(document.activeElement?.closest('#comment-reply-1')).not.toBeNull()
    expect(action().element).toBe(button)
    expect(action().text()).toContain('comment.loadMoreReplies')

    button.focus()
    await action().trigger('click')
    await flushPromises()
    expect(action().element).toBe(button)
    expect(action().text()).toContain('common.retry')
    expect(wrapper.get('.replies-section [role="status"]').text()).toContain(
      'comment.error.fetchRepliesFailed'
    )
    expect(wrapper.find('#comment-reply-4').exists()).toBe(true)
    expect(document.activeElement).toBe(button)
    expect(state.toastStore.error).not.toHaveBeenCalled()

    await action().trigger('click')
    expect(action().element).toBe(button)
    expect(state.fetchReplies).toHaveBeenCalledTimes(3)
    for (const index of [2, 3]) {
      expect(state.fetchReplies).toHaveBeenNthCalledWith(
        index,
        'comment-1',
        'post-1',
        expect.objectContaining({ cursor })
      )
    }

    await wrapper.setProps({ comment: { ...comment, replies } })
    retry.resolve({ success: true, nextCursor: null, firstAddedId: 'reply-5' })
    await flushPromises()
    expect(wrapper.find('.show-replies-btn').exists()).toBe(false)
    expect(document.activeElement?.closest('#comment-reply-5')).not.toBeNull()
  })

  it('keeps the preview and focuses its first reply after retrying an initial failure', async () => {
    const replies = createReplies(4)
    const comment = createComment({ reply_count: 4, replies: replies.slice(0, 3) })
    const retry = Promise.withResolvers<{
      success: true
      nextCursor: null
      firstAddedId: string
    }>()
    state.fetchReplies
      .mockResolvedValueOnce({ success: false, error: 'comment.error.fetchRepliesFailed' })
      .mockReturnValueOnce(retry.promise)

    const { wrapper } = mountCommentCard({ comment, attachToBody: true })
    const action = () => wrapper.get<HTMLButtonElement>('.show-replies-btn')
    const button = action().element
    button.focus()
    await action().trigger('click')
    await flushPromises()

    const firstReply = wrapper.get('#comment-reply-1').element
    expect(wrapper.findAll('.replies-list .comment-card')).toHaveLength(3)
    expect(action().element).toBe(button)
    expect(action().text()).toContain('common.retry')
    expect(document.activeElement).toBe(button)
    expect(wrapper.get('.replies-section [role="status"]').text()).toContain(
      'comment.error.fetchRepliesFailed'
    )

    await action().trigger('click')
    expect(state.fetchReplies).toHaveBeenCalledTimes(2)
    expect(state.fetchReplies.mock.calls[1]?.[2]?.cursor ?? null).toBeNull()
    expect(action().element).toBe(button)
    await wrapper.setProps({ comment: { ...comment, replies } })
    retry.resolve({ success: true, nextCursor: null, firstAddedId: 'reply-4' })
    await flushPromises()

    expect(wrapper.get('#comment-reply-1').element).toBe(firstReply)
    expect(wrapper.findAll('.replies-list .comment-card')).toHaveLength(4)
    expect(document.activeElement?.closest('.comment-card')?.id).toBe('comment-reply-1')
  })

  it.each([true, false])(
    'keeps replies reachable after submitting and only focuses terminal status when focus stayed on the action (%s)',
    async (keepActionFocus) => {
      const replies = createReplies(4)
      const terminal = Promise.withResolvers<{
        success: true
        nextCursor: null
        firstAddedId: null
      }>()
      state.fetchReplies
        .mockResolvedValueOnce({ success: true, nextCursor: 'terminal', firstAddedId: null })
        .mockReturnValueOnce(terminal.promise)
      const comment = createComment({ reply_count: 5, replies: replies.slice(0, 3) })
      const { wrapper } = mountCommentCard({ comment, attachToBody: true })

      await wrapper.findAll('.action-btn')[1]!.trigger('click')
      await wrapper.setProps({ comment: { ...comment, replies } })
      await wrapper.get('.submit-reply-btn').trigger('click')
      expect(wrapper.find('#comment-reply-4').exists()).toBe(true)
      expect(state.fetchReplies).not.toHaveBeenCalled()

      const action = () => wrapper.get<HTMLButtonElement>('.show-replies-btn')
      expect(action().text()).toContain('comment.loadMoreReplies')
      await action().trigger('click')
      await flushPromises()
      expect(action().text()).toContain('comment.loadMoreReplies')
      const button = action().element
      button.focus()
      await action().trigger('click')
      expect(state.fetchReplies).toHaveBeenLastCalledWith(
        'comment-1',
        'post-1',
        expect.objectContaining({ cursor: 'terminal' })
      )
      expect(document.activeElement).toBe(button)
      const other = wrapper.get<HTMLButtonElement>('.menu-btn').element
      if (!keepActionFocus) other.focus()

      terminal.resolve({ success: true, nextCursor: null, firstAddedId: null })
      await flushPromises()
      const status = wrapper.get('.replies-section [role="status"]')
      expect(wrapper.find('.show-replies-btn').exists()).toBe(false)
      expect(document.activeElement).toBe(keepActionFocus ? status.element : other)
    }
  )

  it('keeps an actionable entry and does not show an error when a reply request is aborted', async () => {
    state.fetchReplies.mockResolvedValueOnce({ success: false, error: 'aborted' })
    const { wrapper } = mountCommentCard({ comment: createComment({ reply_count: 1 }) })
    const button = wrapper.get('.show-replies-btn').element
    await wrapper.get('.show-replies-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('.show-replies-btn').element).toBe(button)
    expect(state.toastStore.error).not.toHaveBeenCalled()
    await wrapper.get('.show-replies-btn').trigger('click')
    expect(state.fetchReplies).toHaveBeenCalledTimes(2)
  })

  it('reuses preloaded replies without fetching again and ignores empty report reasons', async () => {
    const replies = [
      createComment({
        id: 'reply-1',
        content: 'reply 1',
        user: {
          id: 'reply-author-1',
          username: 'bob',
          avatar_url: null,
          level: 'user',
        },
      }),
      createComment({
        id: 'reply-2',
        content: 'reply 2',
        user: {
          id: 'reply-author-2',
          username: 'sam',
          avatar_url: null,
          level: 'user',
        },
      }),
    ]

    const { wrapper } = mountCommentCard({
      comment: createComment({
        id: 'comment-with-replies',
        reply_count: 2,
        replies,
      }),
    })

    await wrapper.find('.show-replies-btn').trigger('click')
    await flushPromises()
    expect(state.fetchReplies).not.toHaveBeenCalled()
    expect(wrapper.find('.replies-list').exists()).toBe(true)
    expect(wrapper.text()).toContain('reply 1')
    expect(wrapper.text()).toContain('reply 2')

    await wrapper.find('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item')[2]!.trigger('click')
    await wrapper.get('select').setValue('')
    await wrapper.findAll('.button-stub')[1]!.trigger('click')
    await flushPromises()
    expect(state.reportComment).not.toHaveBeenCalled()
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)
  })

  it('falls back to alternate counters, reports default failures, and uses the current comment id for root replies', async () => {
    // Legacy payloads intentionally omit the current counters and image list.
    const legacyComment = {
      ...createComment(),
      like_count: undefined,
      likes_count: 4,
      reply_count: undefined,
      replies_count: 2,
      images: undefined,
    }
    const { wrapper, onReplySubmitted } = mountCommentCard({
      comment: legacyComment as unknown as Comment,
    })

    expect(wrapper.find('.action-count').text()).toBe('4')
    expect(wrapper.find('.comment-gallery').exists()).toBe(false)
    expect(wrapper.find('.show-replies-btn').exists()).toBe(true)

    await wrapper.findAll('.action-btn')[1]!.trigger('click')
    await flushPromises()
    await wrapper.find('.submit-reply-btn').trigger('click')
    await flushPromises()
    expect(onReplySubmitted).toHaveBeenCalledWith('comment-1')

    state.reportComment.mockReset().mockResolvedValue({ success: false })
    await wrapper.find('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item')[2]!.trigger('click')
    await wrapper.findAll('.button-stub')[1]!.trigger('click')
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledWith('comment.error.reportFailed')
  })

  it('covers guest action guards and aborts pending reply fetches on unmount', async () => {
    state.authStore.isAuthenticated = false
    const { wrapper } = mountCommentCard()

    await (wrapper.vm as unknown as { handleLike: () => Promise<void> }).handleLike()
    ;(wrapper.vm as unknown as { handleReply: () => void }).handleReply()
    expect(state.toastStore.warning).toHaveBeenCalledWith('comment.loginRequired')
    expect(state.toastStore.warning).toHaveBeenCalledTimes(2)

    state.authStore.isAuthenticated = true
    const pendingFetch = Promise.withResolvers<{ success: boolean }>()
    state.fetchReplies
      .mockReset()
      .mockImplementation(
        (_commentId: string, _postId: string, options: { signal: AbortSignal }) => {
          options.signal.addEventListener('abort', () => pendingFetch.resolve({ success: false }))
          return pendingFetch.promise
        }
      )

    const { wrapper: fetchWrapper } = mountCommentCard({
      comment: createComment({ id: 'comment-abort', reply_count: 1 }),
    })
    await fetchWrapper.find('.show-replies-btn').trigger('click')
    const requestOptions = state.fetchReplies.mock.calls[0]?.[2] as { signal: AbortSignal }
    fetchWrapper.unmount()
    pendingFetch.resolve({ success: false })

    expect(requestOptions.signal.aborted).toBe(true)
  })
})
