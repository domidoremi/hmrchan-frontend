import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { expect, it, onTestFinished, vi } from 'vitest'
import CommentList from '../CommentList.vue'

const { success, deleteComment, createComment, uploadImage } = vi.hoisted(() => ({
  success: vi.fn(),
  deleteComment: vi.fn().mockResolvedValue(undefined),
  createComment: vi.fn(),
  uploadImage: vi.fn(),
}))

vi.mock('@/stores', async () => ({
  useCommentsStore: (await import('@/stores/comments')).useCommentsStore,
  useAuthStore: () => ({ user: ref({ id: 'reader' }), isAuthenticated: ref(true) }),
  useToastStore: () => ({ success }),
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
vi.mock('@/api/commentService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/commentService')>()),
  commentService: {
    validateImageFiles: () => ({ valid: true }),
    validateImageFile: () => ({ valid: true }),
    uploadImage,
  },
}))
vi.mock('@/api', () => ({
  commentService: {
    createComment,
    deleteComment,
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
  await wrapper
    .get(
      '#comment-root > .comment-card__shell > .comment-item-shell__frame > .comment-item-shell__reply .form-actions button[type=button]'
    )
    .trigger('click')

  await newest.trigger('click')
  await flushPromises()
  expect(wrapper.get<HTMLTextAreaElement>('#comment-reply textarea').element.value).toBe(
    'Nested draft'
  )
  expect(newest.attributes('aria-pressed')).toBe('false')
  expect(newest.attributes('aria-disabled')).toBe('true')
  expect(newest.attributes('aria-description')).toBe('comment.sort.finishReply')
  expect(wrapper.get('.comment-thread-header').text()).toContain('comment.sort.finishReply')
  expect(createComment).not.toHaveBeenCalled()

  await wrapper.get('#comment-reply textarea').setValue('')
  expect(newest.attributes('aria-disabled')).toBeUndefined()
  await newest.trigger('click')
  await flushPromises()
  expect(newest.attributes('aria-pressed')).toBe('true')
  expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Top level')
})

it('preserves an image-only reply through a sort attempt until cancellation', async () => {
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
  const pending = Promise.withResolvers<{ id: string; url: string }>()
  uploadImage.mockReturnValueOnce(pending.promise)
  const wrapper = await mountThread()
  await wrapper.get('#comment-root .action-btn:not([aria-pressed])').trigger('click')
  await wrapper.get('#comment-root [aria-label="comment.toolbar.media"]').trigger('click')
  const input = wrapper.get('#comment-root input[type=file]')
  Object.defineProperty(input.element, 'files', {
    value: [new File(['image'], 'reply.png', { type: 'image/png' })],
  })
  await input.trigger('change')
  await flushPromises()
  const newest = wrapper.get('.sort-btn')
  await newest.trigger('click')
  pending.resolve({ id: 'image', url: '/reply.png' })
  await flushPromises()
  expect(uploadImage).toHaveBeenCalledTimes(1)
  expect(wrapper.get('.sketch-uploader__name').text()).toBe('reply.png')
  expect(wrapper.find('.sketch-uploader__item [aria-label="common.remove"]').exists()).toBe(true)
  await newest.trigger('click')
  expect(wrapper.get('#comment-root input[type=file]').element).toBe(input.element)
  await wrapper.get('#comment-root .form-actions button[type=button]').trigger('click')
  await newest.trigger('click')
  expect(newest.attributes('aria-pressed')).toBe('true')
})

it('allows sorting after a pending reply is sent', async () => {
  const pending = Promise.withResolvers<object>()
  createComment.mockReturnValueOnce(pending.promise)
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
  expect(createComment).toHaveBeenCalledExactlyOnceWith(
    'post',
    { content: 'Send once', parent_id: 'root' },
    { skipErrorToast: true }
  )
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
  expect(deleteComment).toHaveBeenCalledExactlyOnceWith('root', { skipErrorToast: true })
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
  expect(deleteComment).toHaveBeenCalledExactlyOnceWith('reply', { skipErrorToast: true })
  expect(wrapper.get('.comment-thread-header__count').text()).toBe('1')
  expect(wrapper.find('#comment-reply').exists()).toBe(false)
  expect(wrapper.find('.replies-section').exists()).toBe(false)
  expect(success).toHaveBeenCalledExactlyOnceWith('comment.deleteSuccess')
})
