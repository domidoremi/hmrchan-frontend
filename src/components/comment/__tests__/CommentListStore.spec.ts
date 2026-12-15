import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { expect, it, onTestFinished, vi } from 'vitest'
import CommentList from '../CommentList.vue'

const { success, remove } = vi.hoisted(() => ({ success: vi.fn(), remove: vi.fn() }))

vi.mock('@/stores', async () => ({
  useCommentsStore: (await import('@/stores/comments')).useCommentsStore,
  useAuthStore: () => ({ user: ref({ id: 'reader' }), isAuthenticated: ref(true) }),
  useToastStore: () => ({ success }),
}))
vi.mock('@/composables/useUserAvatar', () => ({ getUserAvatarUrl: () => null }))
vi.mock('@/api', () => ({
  apiClient: { delete: remove },
  commentService: {
    likeComment: vi.fn(),
    unlikeComment: vi.fn(),
    getPostComments: async (_postId: string, { cursor }: { cursor?: string }) => {
      const fields = {
        user: { id: 'reader', username: 'Reader' },
        created_at: '2026-04-10T00:00:00.000Z',
        like_count: 0,
        is_liked: false,
      }
      if (cursor === 'page-2') {
        return { items: [{ ...fields, id: 'next', content: 'Next' }], has_more: false }
      }
      const reply = { ...fields, id: 'reply', content: 'Reply', parent_id: 'root' }
      return {
        items: [{ ...fields, id: 'root', content: 'Root', replies: [reply] }],
        has_more: true,
        next_cursor: 'page-2',
      }
    },
  },
}))

async function mountThread() {
  const pinia = createPinia()
  const wrapper = mount(CommentList, {
    props: { postId: 'post' },
    global: {
      plugins: [
        pinia,
        createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false }),
      ],
      directives: { clickOutside: () => {} },
      stubs: {
        AnimatedIcon: true,
        Avatar: true,
        CommentForm: true,
        Dialog: true,
        ConfirmDialog: {
          props: ['isOpen'],
          template: `<button v-if="isOpen" class="confirm" @click="$emit('confirm')" />`,
        },
      },
    },
  })
  onTestFinished(() => {
    wrapper.unmount()
    disposePinia(pinia)
    vi.clearAllMocks()
  })
  await flushPromises()
  await wrapper.get('.show-replies-btn').trigger('click')
  return wrapper
}

it.each(['root', 'reply'])('updates the %s like button and count in place', async (id) => {
  const wrapper = await mountThread()
  const button = wrapper.get(`#comment-${id} .action-btn[aria-pressed]`)
  expect(button.attributes('aria-pressed')).toBe('false')
  await button.trigger('click')
  await flushPromises()
  expect(button.attributes('aria-pressed')).toBe('true')
  expect(button.get('.action-count').text()).toBe('1')
  await button.trigger('click')
  await flushPromises()
  expect(button.attributes('aria-pressed')).toBe('false')
  expect(button.find('.action-count').exists()).toBe(false)
})

it('loads the next thread after deleting the only visible root and its replies', async () => {
  const wrapper = await mountThread()
  await wrapper.get('#comment-root .menu-btn').trigger('click')
  await wrapper.get('#comment-root .menu-item.danger').trigger('click')
  await wrapper.get('#comment-root .confirm').trigger('click')
  await flushPromises()
  expect(remove).toHaveBeenCalledExactlyOnceWith('/comments/root', { skipErrorToast: true })
  expect(wrapper.find('#comment-root').exists()).toBe(false)
  expect(wrapper.find('.empty-state').exists()).toBe(false)
  await wrapper.get('.load-more-btn').trigger('click')
  await flushPromises()
  expect(wrapper.get('#comment-next').text()).toContain('Next')
  expect(wrapper.get('.comment-thread-header__count').text()).toBe('1')
  expect(wrapper.find('.load-more-btn').exists()).toBe(false)
})

it('removes the last expanded reply and updates the thread count on confirmation', async () => {
  const wrapper = await mountThread()
  expect(wrapper.get('.comment-thread-header__count').text()).toBe('2')
  await wrapper.get('#comment-reply .menu-btn').trigger('click')
  await wrapper.get('#comment-reply .menu-item.danger').trigger('click')
  await wrapper.get('#comment-reply .confirm').trigger('click')
  await flushPromises()
  expect(remove).toHaveBeenCalledExactlyOnceWith('/comments/reply', { skipErrorToast: true })
  expect(wrapper.get('.comment-thread-header__count').text()).toBe('1')
  expect(wrapper.find('#comment-reply').exists()).toBe(false)
  expect(wrapper.find('.replies-section').exists()).toBe(false)
  expect(success).toHaveBeenCalledExactlyOnceWith('comment.deleteSuccess')
})
