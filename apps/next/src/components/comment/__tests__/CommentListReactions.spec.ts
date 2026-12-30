import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { ref } from 'vue'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { commentService } from '@/api'
import { useCommentsStore } from '@/stores/comments'
import type { Comment } from '@/types'
import CommentList from '../CommentList.vue'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('@/api', () => ({
  commentService: {
    getPostComments: vi.fn(),
    deleteComment: vi.fn().mockResolvedValue(undefined),
    likeComment: vi.fn().mockResolvedValue(undefined),
    favoriteComment: vi.fn(),
  },
}))

vi.mock('@/stores', async () => ({
  useCommentsStore: (await import('@/stores/comments')).useCommentsStore,
  useAuthStore: () => ({ user: ref({ id: 'viewer' }), isAuthenticated: ref(true) }),
  useToastStore: () => toast,
}))

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))

enableAutoUnmount(afterEach)

async function renderThread() {
  toast.success.mockClear()
  toast.error.mockClear()
  const pinia = createPinia()
  onTestFinished(() => disposePinia(pinia))
  const root: Comment = {
    id: 'root',
    content: 'Root comment',
    parent_id: null,
    user: { id: 'viewer', username: 'reader' },
    created_at: '2026-04-10T00:00:00Z',
    like_count: 5,
    reply_count: 0,
    is_liked: false,
    is_favorited: false,
  }
  const reply = { ...root, id: 'reply', parent_id: root.id, content: 'Nested reply' }
  vi.mocked(commentService.getPostComments).mockResolvedValueOnce({
    items: [{ ...root, reply_count: 1, replies: [reply] }],
    has_more: false,
  })
  const wrapper = mount(CommentList, {
    props: { postId: 'post' },
    global: {
      plugins: [pinia],
      directives: { clickOutside: {} },
      stubs: {
        AnimatedIcon: true,
        CommentForm: true,
        teleport: true,
        Dialog: true,
        DraftLeaveGuard: true,
      },
    },
  })
  await flushPromises()
  await wrapper.get('.show-replies-btn').trigger('click')
  return { wrapper, store: useCommentsStore(pinia) }
}

describe('CommentList reactions', () => {
  it.each(['root', 'reply'])('updates the visible like button on the %s', async (id) => {
    const { wrapper } = await renderThread()
    const button = () => wrapper.get(`#comment-${id} .action-btn[aria-pressed]`)
    expect(button().get('.action-count').text()).toBe('5')
    await button().trigger('click')
    await flushPromises()
    expect(button().attributes('aria-pressed')).toBe('true')
    expect(button().get('.action-count').text()).toBe('6')
  })

  async function deleteFromMenu(
    wrapper: Awaited<ReturnType<typeof renderThread>>['wrapper'],
    id: string
  ) {
    const card = wrapper.get(`#comment-${id}`)
    await card.get('.menu-btn').trigger('click')
    await card.get('.menu-item.danger').trigger('click')
    await card.get('.confirm-dialog__btn:last-child').trigger('click')
  }

  it.each(['root', 'reply'])(
    'shows one success when deleting the %s unmounts its card',
    async (id) => {
      const { wrapper } = await renderThread()
      expect(wrapper.get('#comment-reply .comment-copy').text()).toBe('Nested reply')
      await deleteFromMenu(wrapper, id)
      await flushPromises()
      expect(commentService.deleteComment).toHaveBeenCalledWith(id, { skipErrorToast: true })
      expect(wrapper.find(`#comment-${id}`).exists()).toBe(false)
      expect(wrapper.text()).not.toContain('Nested reply')
      expect(toast.success).toHaveBeenCalledExactlyOnceWith('comment.deleteSuccess')
    }
  )

  it.each(['navigation', 'session reset', 'unmount'])(
    'ignores delete feedback after %s',
    async (change) => {
      const pending = Promise.withResolvers<void>()
      vi.mocked(commentService.deleteComment).mockReturnValueOnce(pending.promise)
      const { wrapper, store } = await renderThread()
      await deleteFromMenu(wrapper, 'reply')
      if (change === 'unmount') wrapper.unmount()
      else {
        vi.mocked(commentService.getPostComments).mockResolvedValueOnce({
          items: [],
          has_more: false,
        })
        if (change === 'navigation') await wrapper.setProps({ postId: 'next' })
        else store.clearAllComments()
        await flushPromises()
      }
      if (change === 'navigation') pending.reject(new Error('Old deletion failed'))
      else pending.resolve()
      await flushPromises()
      expect(toast.error).not.toHaveBeenCalled()
      expect(toast.success).not.toHaveBeenCalled()
    }
  )

  it('updates a menu reopened while the favorite request was pending', async () => {
    const pending = Promise.withResolvers<void>()
    vi.mocked(commentService.favoriteComment).mockReturnValueOnce(pending.promise)
    const { wrapper } = await renderThread()
    const menu = wrapper.get('#comment-reply .menu-btn')
    await menu.trigger('click')
    await wrapper.get('.menu-item').trigger('click')
    await menu.trigger('click')
    expect(wrapper.get('.menu-item').text()).toBe('post.favorite')
    pending.resolve()
    await flushPromises()
    expect(wrapper.get('.menu-item').text()).toBe('post.unfavorite')
  })
})
