import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { expect, it, onTestFinished, vi } from 'vitest'
import CommentList from '../CommentList.vue'

const { success, error, remove, post, uploadImage } = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  remove: vi.fn(),
  post: vi.fn(),
  uploadImage: vi.fn(),
}))

vi.mock('@/stores', async () => ({
  useCommentsStore: (await import('@/stores/comments')).useCommentsStore,
  useAuthStore: () => ({ user: ref({ id: 'reader' }), isAuthenticated: ref(true) }),
  useToastStore: () => ({ success, error }),
}))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => ({}),
  useRouter: () => ({}),
}))
vi.mock('@/composables/useUserAvatar', () => ({
  getUserAvatarUrl: () => null,
  useUserAvatar: () => ({ avatarUrl: null }),
}))
vi.mock('@/api/commentService', () => ({
  commentService: {
    validateImageFiles: () => ({ valid: true }),
    validateImageFile: () => ({ valid: true }),
    uploadImage,
  },
}))
vi.mock('@/api', () => ({
  apiClient: { delete: remove, post },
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

it('protects separate reply drafts sharing a parent when sorting, but allows a top-level draft', async () => {
  const wrapper = await mountThread()
  const newest = wrapper.get('.sort-btn')
  await wrapper.get('textarea').setValue('Top level')
  await wrapper.get('#comment-root .action-btn:not([aria-pressed])').trigger('click')
  await wrapper.get('#comment-root textarea').setValue('Root draft')
  await wrapper.get('#comment-reply .action-btn:not([aria-pressed])').trigger('click')
  await wrapper.get('#comment-reply textarea').setValue('Nested draft')
  await wrapper.get('#comment-root .form-actions button[type=button]').trigger('click')

  await newest.trigger('click')
  await flushPromises()
  expect(wrapper.get<HTMLTextAreaElement>('#comment-reply textarea').element.value).toBe(
    'Nested draft'
  )
  expect(newest.attributes('aria-pressed')).toBe('false')
  expect(newest.attributes('aria-disabled')).toBe('true')
  expect(newest.attributes('aria-description')).toBe('comment.sort.finishReply')
  expect(wrapper.get('.comment-thread-header').text()).toContain('comment.sort.finishReply')
  expect(post).not.toHaveBeenCalled()

  await wrapper.get('#comment-reply textarea').setValue('')
  expect(newest.attributes('aria-disabled')).toBeUndefined()
  await newest.trigger('click')
  await flushPromises()
  expect(newest.attributes('aria-pressed')).toBe('true')
  expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Top level')
})

async function mountImageReply() {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = () => 'blob:reply'
      static override revokeObjectURL = vi.fn()
    }
  )
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const wrapper = await mountThread()
  await wrapper.get('#comment-root .action-btn:not([aria-pressed])').trigger('click')
  await wrapper.get('#comment-root [aria-label="comment.toolbar.media"]').trigger('click')
  const input = wrapper.get('#comment-root input[type=file]')
  Object.defineProperty(input.element, 'files', {
    value: [new File(['image'], 'reply.png', { type: 'image/png' })],
  })
  await input.trigger('change')
  await flushPromises()
  return { wrapper, input }
}

it('preserves an image-only reply through a sort attempt until cancellation', async () => {
  const pending = Promise.withResolvers<{ id: string; url: string }>()
  uploadImage.mockReturnValueOnce(pending.promise)
  const { wrapper, input } = await mountImageReply()
  const newest = wrapper.get('.sort-btn')
  await newest.trigger('click')
  pending.resolve({ id: 'image', url: '/reply.png' })
  await flushPromises()
  expect(uploadImage).toHaveBeenCalledTimes(1)
  expect(wrapper.find('[aria-label="common.remove: reply.png"]').exists()).toBe(true)
  await newest.trigger('click')
  expect(wrapper.get('#comment-root input[type=file]').element).toBe(input.element)
  await wrapper.get('#comment-root .form-actions button[type=button]').trigger('click')
  await newest.trigger('click')
  expect(newest.attributes('aria-pressed')).toBe('true')
})

it.each([null, 'other'])('keeps the draft when a reply receipt names parent %s', async (parent) => {
  uploadImage.mockResolvedValueOnce({ id: 'image', url: '/reply.png' })
  const { wrapper } = await mountImageReply()
  post.mockResolvedValueOnce({
    id: 'wrong',
    parent_id: parent,
    content: 'Keep me',
    user: { id: 'reader', username: 'Reader' },
  })
  await wrapper.get('#comment-root textarea').setValue('Keep me')
  await wrapper.get('#comment-root form').trigger('submit')
  await flushPromises()

  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/posts/post/comments',
    { content: 'Keep me', image_ids: ['image'], parent_id: 'root' },
    expect.any(Object)
  )
  expect(error).toHaveBeenCalledExactlyOnceWith('comment.error.addUnconfirmed')
  expect(success).not.toHaveBeenCalled()
  expect(wrapper.get<HTMLTextAreaElement>('#comment-root textarea').element.value).toBe('Keep me')
  expect(wrapper.find('[aria-label="common.remove: reply.png"]').exists()).toBe(true)
  expect(wrapper.find('#comment-wrong').exists()).toBe(false)
  expect(wrapper.get('.comment-thread-header__count').text()).toBe('2')
  expect(wrapper.get('.sort-btn').attributes('aria-disabled')).toBe('true')
})

it('displays a compact reply receipt without inventing an author, mention or ownership', async () => {
  const wrapper = await mountThread()
  post.mockResolvedValueOnce({ id: 'sent', content: 'Delivered' })
  await wrapper.get('#comment-root .action-btn:not([aria-pressed])').trigger('click')
  await wrapper.get('#comment-root textarea').setValue('Delivered')
  await wrapper.get('#comment-root form').trigger('submit')
  await flushPromises()

  const card = wrapper.get('#comment-sent')
  expect(card.text()).toContain('Delivered')
  expect(card.text()).toContain('comment.unknownAuthor')
  expect(card.get('.action-btn[aria-pressed]').attributes('aria-pressed')).toBe('false')
  await card.get('.menu-btn').trigger('click')
  expect(card.find('.menu-item.danger').exists()).toBe(false)
  await card.get('.action-btn:not([aria-pressed])').trigger('click')
  await flushPromises()
  expect(card.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
})

it('allows sorting after a pending reply is sent', async () => {
  const pending = Promise.withResolvers<object>()
  post.mockReturnValueOnce(pending.promise)
  const wrapper = await mountThread()
  await wrapper.get('#comment-root .action-btn:not([aria-pressed])').trigger('click')
  await wrapper.get('#comment-root textarea').setValue('Send once')
  await wrapper.get('#comment-root form').trigger('submit')
  const newest = wrapper.get('.sort-btn')
  await newest.trigger('click')
  expect(newest.attributes('aria-pressed')).toBe('false')
  pending.resolve({
    id: 'new-reply',
    parent_id: 'root',
    content: 'Send once',
    user: { id: 'reader', username: 'Reader' },
    created_at: '2026-04-10T00:01:00.000Z',
  })
  await flushPromises()
  expect(post).toHaveBeenCalledTimes(1)
  expect(wrapper.get('#comment-new-reply').text()).toContain('Send once')
  await newest.trigger('click')
  expect(newest.attributes('aria-pressed')).toBe('true')
})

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
