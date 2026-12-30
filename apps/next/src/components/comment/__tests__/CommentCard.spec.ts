import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive, shallowRef, toRefs } from 'vue'
import { routeLocationKey } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Comment, CommentAttachment } from '@/types'
import { commentTreeContextKey } from '../commentTreeContext'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  likeComment: vi.fn(),
  unlikeComment: vi.fn(),
  favoriteComment: vi.fn(),
  unfavoriteComment: vi.fn(),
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
    data: () => ({ content: '' }),
    methods: {
      focus: state.replyFormFocus,
      setContent(this: { content: string }, text: string) {
        state.replyFormSetContent(text)
        this.content = text
      },
    },
    template: `
      <div class="comment-form-stub">
        <span class="reply-to-user">{{ replyToUsername }}</span>
        <textarea v-model="content" />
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

import CommentCard from '../CommentCard.vue'

function createComment(overrides: Record<string, unknown> = {}): Comment {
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
  readSignal = shallowRef<AbortSignal>(),
  attachToBody = false,
  route = reactive({ name: 'post-detail', params: { id: 'post-1' }, hash: '' }),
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
        [routeLocationKey as symbol]: route,
        [commentTreeContextKey as symbol]: {
          get readSignal() {
            return readSignal.value
          },
          onDeleted,
          onReplySubmitted,
        },
      },
      mocks: {
        $t: (key: string) => key,
      },
    },
  })
  return { wrapper, onDeleted, onReplySubmitted }
}

function createReplies(count: number) {
  return Array.from({ length: count }, (_, index) =>
    createComment({
      id: `reply-${index + 1}`,
      parent_id: 'comment-1',
      content: `Reply ${index + 1}`,
    })
  )
}

describe('CommentCard', () => {
  beforeEach(() => {
    state.authStore.user = {
      id: 'viewer-1',
      is_admin: false,
      roles: [],
    }
    state.authStore.isAuthenticated = true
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

  it('shows the body and gallery without actions or replies in a shared preview', () => {
    const { wrapper } = mountCommentCard({
      props: { sharedPreview: true },
      comment: createComment({
        replies: createReplies(1),
        images: [{ id: 'image-1', url: '/full.png', thumbnail_url: '/thumb.png' }],
      }),
    })
    expect(wrapper.text()).toContain('comment.sharedPreview')
    expect(wrapper.get('.comment-copy').text()).toBe('Hello world')
    expect(wrapper.get('.comment-gallery__image').attributes('src')).toBe('/thumb.png')
    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.find('.replies-section').exists()).toBe(false)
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
    expect(wrapper.find('.comment-gallery__image').attributes('src')).toBe('/thumb.png')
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

  it.each([undefined, null])('keeps a reply readable when its author is %s', async (user) => {
    const { wrapper } = mountCommentCard({
      comment: createComment({ parent_id: 'root-1', user }),
      props: { depth: 1, rootId: 'root-1' },
    })
    const author = () => wrapper.get('.comment-item-shell-stub').attributes('author')
    expect(wrapper.get('.comment-copy').text()).toBe('Hello world')
    expect(author()).toBe('—')
    await wrapper.get('.menu-btn').trigger('click')
    expect(wrapper.find('.menu-item.danger').exists()).toBe(false)
    await wrapper.get('.action-btn:not([aria-pressed])').trigger('click')
    await flushPromises()
    const draft = () => wrapper.get<HTMLTextAreaElement>('.comment-form-stub textarea')
    expect(draft().element.value).toBe('')

    await draft().setValue('My reply')
    await wrapper.setProps({ comment: createComment({ parent_id: 'root-1' }) })
    expect(author()).toBe('alice')
    expect(draft().element.value).toBe('My reply')
  })

  it('prefills a nested reply only when opening the form and keeps the draft on refocus', async () => {
    const { wrapper, onReplySubmitted } = mountCommentCard({
      attachToBody: true,
      comment: createComment({ parent_id: 'root-1' }),
      props: {
        depth: 1,
        rootId: 'root-1',
      },
    })

    const reply = wrapper.get('.action-btn:not([aria-pressed])')
    await reply.trigger('click')
    await flushPromises()

    const draft = () => wrapper.get<HTMLTextAreaElement>('.comment-form-stub textarea')
    expect(draft().element.value).toBe('@alice ')
    expect(state.replyFormFocus).toHaveBeenCalledTimes(1)

    await draft().setValue('My reply')
    await reply.trigger('click')
    await flushPromises()
    expect(draft().element.value).toBe('My reply')
    expect(state.replyFormFocus).toHaveBeenCalledTimes(2)

    await wrapper.get('.cancel-reply-btn').trigger('click')
    await reply.trigger('click')
    await flushPromises()
    expect(draft().element.value).toBe('@alice ')

    draft().element.focus()
    await wrapper.get('.submit-reply-btn').trigger('click')
    await flushPromises()

    expect(wrapper.find('.comment-form-stub').exists()).toBe(false)
    expect(document.activeElement).toBe(reply.element)
    expect(onReplySubmitted).toHaveBeenCalledWith('root-1')
  })

  it('returns focus to reply on cancel and keeps reply disabled for guests', async () => {
    const { wrapper } = mountCommentCard({ attachToBody: true })
    const reply = wrapper.get('.action-btn:not([aria-pressed])')

    expect(reply.attributes('aria-expanded')).toBe('false')
    await reply.trigger('click')
    await flushPromises()
    expect(reply.attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('.comment-form-stub').exists()).toBe(true)

    const cancel = wrapper.get<HTMLButtonElement>('.cancel-reply-btn')
    cancel.element.focus()
    await cancel.trigger('click')
    await flushPromises()
    expect(wrapper.find('.comment-form-stub').exists()).toBe(false)
    expect(reply.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(reply.element)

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

  async function clickFavorite(wrapper: ReturnType<typeof mountCommentCard>['wrapper']) {
    await wrapper.get('.menu-btn').trigger('click')
    await wrapper.get('.menu-item:first-child').trigger('click')
  }

  it.each([
    ['likeComment', 'comment.error.likeFailed'],
    ['unlikeComment', 'comment.error.unlikeFailed'],
    ['favoriteComment', 'comment.error.favoriteFailed'],
    ['unfavoriteComment', 'comment.error.unfavoriteFailed'],
  ] as const)('reports %s failure once and allows a retry', async (action, error) => {
    const { wrapper } = mountCommentCard({
      comment: createComment({
        is_liked: action === 'unlikeComment',
        is_favorited: action === 'unfavoriteComment',
      }),
    })
    const click = () =>
      action === 'likeComment' || action === 'unlikeComment'
        ? wrapper.get('[aria-pressed]').trigger('click')
        : clickFavorite(wrapper)
    state[action].mockResolvedValueOnce({ success: false, error })
    await click()
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith(error)
    expect(state.toastStore.success).not.toHaveBeenCalled()
    await click()
    await flushPromises()
    expect(state[action]).toHaveBeenCalledTimes(2)
    expect(state.toastStore.error).toHaveBeenCalledTimes(1)
    expect(state.toastStore.success).toHaveBeenCalledTimes(action === 'favoriteComment' ? 1 : 0)
  })

  it('blocks duplicate requests independently and ignores aborted feedback', async () => {
    const like = Promise.withResolvers<{ success: boolean }>()
    const favorite = Promise.withResolvers<{ success: boolean; error: string }>()
    state.likeComment.mockReturnValueOnce(like.promise)
    state.favoriteComment.mockReturnValueOnce(favorite.promise)
    const { wrapper } = mountCommentCard()
    const button = wrapper.get('[aria-pressed]')
    await button.trigger('click')
    await button.trigger('click')
    await clickFavorite(wrapper)
    await clickFavorite(wrapper)
    expect(state.likeComment).toHaveBeenCalledTimes(1)
    expect(state.favoriteComment).toHaveBeenCalledTimes(1)
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(wrapper.get('.menu-item:first-child').attributes('disabled')).toBeDefined()

    favorite.resolve({ success: false, error: 'aborted' })
    like.resolve({ success: true })
    await flushPromises()
    expect(button.attributes('aria-disabled')).toBeUndefined()
    expect(wrapper.get('.menu-item:first-child').attributes('disabled')).toBeUndefined()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('keeps the new viewer’s pending action when the previous one completes', async () => {
    const old = Promise.withResolvers<{ success: boolean }>()
    const current = Promise.withResolvers<{ success: boolean }>()
    state.favoriteComment.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    const { wrapper } = mountCommentCard()
    await clickFavorite(wrapper)
    state.authStore.user.id = 'viewer-2'
    await clickFavorite(wrapper)
    expect(state.favoriteComment).toHaveBeenCalledTimes(2)
    old.resolve({ success: true })
    await flushPromises()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    await wrapper.get('.menu-btn').trigger('click')
    expect(wrapper.get('.menu-item:first-child').attributes('disabled')).toBeDefined()
    current.resolve({ success: true })
    await flushPromises()
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.favoriteSuccess')
  })

  it.each(['unmount', 'comment'] as const)('ignores a late like error after %s', async (change) => {
    const pending = Promise.withResolvers<{ success: boolean; error: string }>()
    state.likeComment.mockReturnValueOnce(pending.promise)
    const { wrapper } = mountCommentCard()
    await wrapper.get('[aria-pressed]').trigger('click')
    if (change === 'unmount') wrapper.unmount()
    else await wrapper.setProps({ comment: createComment({ id: 'next' }) })
    pending.resolve({ success: false, error: 'comment.error.likeFailed' })
    await flushPromises()
    expect(state.toastStore.error).not.toHaveBeenCalled()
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

  async function openDelete(wrapper: ReturnType<typeof mountCommentCard>['wrapper']) {
    await wrapper.get('.menu-btn').trigger('click')
    await wrapper.get('.menu-item.danger').trigger('click')
  }

  it('prevents another delete confirmation while pending and lets a failed deletion retry', async () => {
    state.authStore.user.id = 'author-1'
    const deletion = Promise.withResolvers<{ success: boolean }>()
    state.deleteComment.mockReturnValueOnce(deletion.promise)
    const { wrapper, onDeleted } = mountCommentCard()
    await openDelete(wrapper)
    await wrapper.get('.confirm-delete-btn').trigger('click')
    await openDelete(wrapper)
    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(false)
    expect(wrapper.get('.menu-item.danger').attributes('disabled')).toBeDefined()
    deletion.resolve({ success: false })
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('comment.error.deleteFailed')
    await wrapper.get('.menu-item.danger').trigger('click')
    await wrapper.get('.confirm-delete-btn').trigger('click')
    await flushPromises()
    expect(state.deleteComment).toHaveBeenCalledTimes(2)
    expect(onDeleted).toHaveBeenCalledExactlyOnceWith('comment-1')
  })

  it('closes stale delete confirmations and checks the viewer can still delete at confirmation', async () => {
    state.authStore.user.is_admin = true
    const { wrapper } = mountCommentCard()
    await openDelete(wrapper)
    await wrapper.setProps({ comment: createComment({ id: 'next' }) })
    expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(false)
    await openDelete(wrapper)
    state.authStore.user.is_admin = false
    await wrapper.get('.confirm-delete-btn').trigger('click')
    expect(state.deleteComment).not.toHaveBeenCalled()
  })

  it.each(['user', 'logout', 'comment', 'post', 'unmount'] as const)(
    'ignores a late deletion result after a change of %s',
    async (change) => {
      state.authStore.user.id = 'author-1'
      const pending = Promise.withResolvers<{ success: boolean }>()
      state.deleteComment.mockReturnValueOnce(pending.promise)
      const { wrapper, onDeleted } = mountCommentCard()
      await openDelete(wrapper)
      await wrapper.get('.confirm-delete-btn').trigger('click')
      if (change === 'user') state.authStore.user.id = 'viewer-2'
      else if (change === 'logout') state.authStore.isAuthenticated = false
      else if (change === 'comment')
        await wrapper.setProps({ comment: createComment({ id: 'new' }) })
      else if (change === 'post') await wrapper.setProps({ postId: 'other-post' })
      else wrapper.unmount()
      pending.resolve({ success: change !== 'user' && change !== 'post' })
      await flushPromises()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(onDeleted).not.toHaveBeenCalled()
    }
  )

  it('does not release a newer deletion when an earlier request settles', async () => {
    state.authStore.user.id = 'author-1'
    const old = Promise.withResolvers<{ success: boolean }>()
    const current = Promise.withResolvers<{ success: boolean }>()
    state.deleteComment.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    const { wrapper, onDeleted } = mountCommentCard()
    await openDelete(wrapper)
    await wrapper.get('.confirm-delete-btn').trigger('click')
    await wrapper.setProps({ comment: createComment({ id: 'next' }) })
    await openDelete(wrapper)
    await wrapper.get('.confirm-delete-btn').trigger('click')
    old.resolve({ success: true })
    await flushPromises()
    await wrapper.get('.menu-btn').trigger('click')
    expect(wrapper.get('.menu-item.danger').attributes('disabled')).toBeDefined()
    expect(onDeleted).not.toHaveBeenCalled()
    current.resolve({ success: true })
    await flushPromises()
    expect(onDeleted).toHaveBeenCalledExactlyOnceWith('next')
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.deleteSuccess')
  })

  it('submits reports successfully and surfaces report failures', async () => {
    const { wrapper } = mountCommentCard()

    await wrapper.find('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item')[2]!.trigger('click')
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)
    const labels = wrapper.findAll<HTMLLabelElement>('.report-label')
    expect(labels[0]!.element.control).toBe(wrapper.get('select').element)
    expect(labels[1]!.element.control).toBe(wrapper.get('textarea').element)

    await wrapper.findAll('.button-stub')[1]!.trigger('click')
    await flushPromises()
    expect(state.reportComment).toHaveBeenCalledWith('comment-1', 'spam', undefined, {
      signal: expect.any(AbortSignal),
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
  })

  async function openReport(wrapper: ReturnType<typeof mountCommentCard>['wrapper']) {
    await wrapper.get('.menu-btn').trigger('click')
    await wrapper.findAll('.menu-item')[2]!.trigger('click')
  }

  it.each(['account change', 'comment change', 'submission'])(
    'starts a fresh report after %s',
    async (change) => {
      const { wrapper } = mountCommentCard()
      await openReport(wrapper)
      await wrapper.get('select').setValue('other')
      await wrapper.get('textarea').setValue('Earlier details')

      if (change === 'account change') {
        await wrapper.get('.button-stub').trigger('click')
        state.authStore.user.id = 'viewer-2'
      } else if (change === 'comment change') {
        await wrapper.setProps({ comment: createComment({ id: 'new' }) })
      } else {
        await wrapper.findAll('.button-stub')[1]!.trigger('click')
      }
      await flushPromises()
      expect(wrapper.find('.dialog-stub').exists()).toBe(false)
      await openReport(wrapper)
      expect(wrapper.get('select').element.value).toBe('spam')
      expect(wrapper.get('textarea').element.value).toBe('')
    }
  )

  it('locks the submitted fields until a report fails and keeps cancellation available', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.reportComment.mockReturnValueOnce(pending.promise)
    const { wrapper } = mountCommentCard()
    await openReport(wrapper)
    const reason = wrapper.get('select')
    const description = wrapper.get('textarea')
    await reason.setValue('other')
    await description.setValue('Details')
    await wrapper.findAll('.button-stub')[1]!.trigger('click')
    expect(reason.element.disabled).toBe(true)
    expect(description.element.disabled).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('.button-stub').element.disabled).toBe(false)

    pending.resolve({ success: false })
    await flushPromises()
    expect(reason.element.disabled).toBe(false)
    expect(description.element.disabled).toBe(false)
    expect(reason.element.value).toBe('other')
    expect(description.element.value).toBe('Details')
  })

  it.each(['cancel', 'user', 'logout', 'comment', 'unmount'] as const)(
    'cancels pending report feedback on %s',
    async (change) => {
      const pending = Promise.withResolvers<{ success: boolean }>()
      let signal: AbortSignal | undefined
      state.reportComment.mockImplementationOnce(async (_id, _reason, _description, config) => {
        signal = config?.signal
        return pending.promise
      })
      const { wrapper } = mountCommentCard()
      await openReport(wrapper)
      await wrapper.findAll('.button-stub')[1]!.trigger('click')
      if (change === 'cancel') await wrapper.findAll('.button-stub')[0]!.trigger('click')
      else if (change === 'user') state.authStore.user.id = 'viewer-2'
      else if (change === 'logout') state.authStore.isAuthenticated = false
      else if (change === 'comment')
        await wrapper.setProps({ comment: createComment({ id: 'new' }) })
      else wrapper.unmount()
      await flushPromises()
      pending.resolve({ success: true })
      await flushPromises()
      expect(signal?.aborted).toBe(true)
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('preserves a reopened form when an old report completes', async () => {
    const oldReport = Promise.withResolvers<{ success: boolean }>()
    const currentReport = Promise.withResolvers<{ success: boolean }>()
    state.reportComment
      .mockReturnValueOnce(oldReport.promise)
      .mockReturnValueOnce(currentReport.promise)
    const { wrapper } = mountCommentCard()
    await openReport(wrapper)
    await wrapper.findAll('.button-stub')[1]!.trigger('click')
    await wrapper.findAll('.button-stub')[0]!.trigger('click')
    await openReport(wrapper)
    await wrapper.get('textarea').setValue('New report')
    await wrapper.findAll('.button-stub')[1]!.trigger('click')

    oldReport.resolve({ success: true })
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('New report')
    expect(wrapper.findAll('.button-stub')[1]!.attributes('disabled')).toBeDefined()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    currentReport.resolve({ success: true })
    await flushPromises()
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.reportSubmitted')
    expect(wrapper.find('.dialog-stub').exists()).toBe(false)
  })

  it('ignores a failed old report after the dialog is cancelled', async () => {
    const pending = Promise.withResolvers<{ success: boolean; error: string }>()
    state.reportComment.mockReturnValueOnce(pending.promise)
    const { wrapper } = mountCommentCard()
    await openReport(wrapper)
    await wrapper.findAll('.button-stub')[1]!.trigger('click')
    await wrapper.findAll('.button-stub')[0]!.trigger('click')
    pending.resolve({ success: false, error: 'comment.error.reportFailed' })
    await flushPromises()
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('opens the linked preview and focuses the new reply on the next manual page', async () => {
    const replies = createReplies(3)
    const comment = createComment({ reply_count: 3, replies: replies.slice(0, 2) })
    const route = reactive({
      name: 'post-detail',
      params: { id: 'post-1' },
      hash: '#comment-reply-2',
    })
    const { wrapper } = mountCommentCard({ comment, route, attachToBody: true })
    expect(wrapper.get('#comment-reply-2').text()).toContain('Reply 2')
    expect(state.fetchReplies).not.toHaveBeenCalled()
    const nextPage = Promise.withResolvers<{
      success: true
      nextCursor: null
      firstAddedId: string
    }>()
    state.fetchReplies.mockReturnValueOnce(nextPage.promise)
    const action = wrapper.get<HTMLButtonElement>('.show-replies-btn')
    expect(action.text()).toContain('comment.loadMoreReplies')
    action.element.focus()
    await action.trigger('click')
    await wrapper.setProps({ comment: { ...comment, replies } })
    nextPage.resolve({ success: true, nextCursor: null, firstAddedId: 'reply-3' })
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('#comment-reply-3').element)
  })

  it('opens only the matching reply group when the link changes', async () => {
    const route = reactive({
      name: 'post-detail',
      params: { id: 'other-post' },
      hash: '#comment-reply-1',
    })
    const { wrapper } = mountCommentCard({
      comment: createComment({ replies: createReplies(1) }),
      route,
    })
    expect(wrapper.find('#comment-reply-1').exists()).toBe(false)
    route.params.id = 'post-1'
    route.hash = '#comment-reply-10'
    await flushPromises()
    expect(wrapper.find('#comment-reply-1').exists()).toBe(false)

    route.hash = '#comment-reply-1'
    await flushPromises()
    expect(wrapper.get('#comment-reply-1').text()).toContain('Reply 1')
    expect(state.fetchReplies).not.toHaveBeenCalled()
  })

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

  it('restarts reply pagination when the comment list reloads its preview', async () => {
    const preview = createReplies(1)
    const comment = createComment({ reply_count: 4, replies: preview })
    const readSignal = shallowRef(new AbortController().signal)
    const previous = Promise.withResolvers<{ success: false; error: 'aborted' }>()
    const current = Promise.withResolvers<{ success: true; nextCursor: null; firstAddedId: null }>()
    state.fetchReplies
      .mockResolvedValueOnce({ success: true, nextCursor: 'old-page', firstAddedId: null })
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(current.promise)
    const { wrapper } = mountCommentCard({ comment, readSignal })
    const action = () => wrapper.get('.show-replies-btn')
    await action().trigger('click')
    await flushPromises()
    await action().trigger('click')
    const previousOptions = state.fetchReplies.mock.calls[1]?.[2] as {
      cursor: string
      signal: AbortSignal
    }
    expect(previousOptions.cursor).toBe('old-page')

    readSignal.value = new AbortController().signal
    await wrapper.setProps({ comment: { ...comment, replies: [...preview] } })
    expect(previousOptions.signal.aborted).toBe(true)
    await action().trigger('click')
    expect(state.fetchReplies.mock.calls[2]?.[2]?.cursor).toBeNull()
    expect(state.fetchReplies.mock.calls[2]?.[2]?.seenCursors.size).toBe(0)

    previous.resolve({ success: false, error: 'aborted' })
    await flushPromises()
    expect(action().text()).toContain('common.loading')
    current.resolve({ success: true, nextCursor: null, firstAddedId: null })
    await flushPromises()
    expect(wrapper.find('.show-replies-btn').exists()).toBe(false)
  })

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
    await wrapper.find('.select-stub').setValue('')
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
    state.fetchReplies.mockReset().mockImplementation(
      (_commentId: string, _postId: string, options: { signal: AbortSignal }) =>
        new Promise((resolve) => {
          options.signal.addEventListener('abort', () => resolve({ success: false }), {
            once: true,
          })
        })
    )

    const { wrapper: fetchWrapper } = mountCommentCard({
      comment: createComment({ id: 'comment-abort', reply_count: 1 }),
    })
    await fetchWrapper.find('.show-replies-btn').trigger('click')
    const requestOptions = state.fetchReplies.mock.calls[0]?.[2] as { signal: AbortSignal }
    fetchWrapper.unmount()

    expect(requestOptions.signal.aborted).toBe(true)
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
})
