import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, expect, it, vi } from 'vitest'
import CommentForm from '../CommentForm.vue'

const { addComment, deleteImage, error } = vi.hoisted(() => ({
  addComment: vi.fn().mockResolvedValue({ success: true }),
  deleteImage: vi.fn<(id: string) => Promise<void>>(),
  error: vi.fn(),
}))

vi.mock('vue-router', () => ({ useRoute: () => ({}), useRouter: () => ({}) }))
vi.mock('@/composables/useUserAvatar', () => ({ useUserAvatar: () => ({ avatarUrl: null }) }))
vi.mock('@/utils/app-update/updateBlockers', () => ({ useUpdateBlocker: vi.fn() }))
vi.mock('@/stores', () => ({
  useAuthStore: () => ({
    user: ref({ id: 'reader', username: 'Alice' }),
    isAuthenticated: ref(true),
  }),
  useCommentsStore: () => ({ addComment }),
  useToastStore: () => ({ error, success: vi.fn() }),
}))
vi.mock('@/api/commentService', () => ({
  commentService: {
    validateImageFiles: () => ({ valid: true }),
    validateImageFile: () => ({ valid: true }),
    uploadImage: async (file: File) => ({ id: `remote-${file.name}` }),
    deleteImage,
  },
}))

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  deleteImage.mockReset()
})

it.each(['failure', 'success'])(
  'waits for the last image deletion (%s) before submitting the remaining images',
  async (outcome) => {
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = () => 'blob:preview'
        static override revokeObjectURL = vi.fn()
      }
    )
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    deleteImage.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const wrapper = mount(CommentForm, {
      props: { postId: 'post' },
      global: {
        plugins: [
          createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false }),
        ],
        stubs: { AnimatedIcon: true, Avatar: true },
      },
    })
    await wrapper.get('textarea').setValue('My comment')
    await wrapper.get('[aria-label="comment.toolbar.media"]').trigger('click')
    const input = wrapper.get('input[type=file]')
    Object.defineProperty(input.element, 'files', {
      value: ['a.png', 'b.png', 'keep.png'].map(
        (name) => new File(['image'], name, { type: 'image/png' })
      ),
    })
    await input.trigger('change')
    await flushPromises()

    const submit = wrapper.get<HTMLButtonElement>('button[type=submit]')
    expect(submit.element.disabled).toBe(false)
    await wrapper.get('[aria-label="common.remove: a.png"]').trigger('click')
    await wrapper.get('[aria-label="common.remove: b.png"]').trigger('click')
    expect(deleteImage.mock.calls).toEqual([['remote-a.png'], ['remote-b.png']])
    expect(submit.element.disabled).toBe(true)
    await wrapper.get('form').trigger('submit')
    expect(addComment).not.toHaveBeenCalled()

    first.resolve()
    await flushPromises()
    expect(submit.element.disabled).toBe(true)
    await wrapper.get('form').trigger('submit')
    expect(addComment).not.toHaveBeenCalled()

    if (outcome === 'failure') second.reject(new Error('Removal failed'))
    else second.resolve()
    await flushPromises()
    expect(error.mock.calls).toEqual(outcome === 'failure' ? [['Removal failed']] : [])
    expect(submit.element.disabled).toBe(false)
    await wrapper.get('form').trigger('submit')
    expect(addComment).toHaveBeenCalledExactlyOnceWith('post', {
      content: 'My comment',
      image_ids: ['remote-keep.png'],
    })
    expect(deleteImage).toHaveBeenCalledTimes(2)
  }
)
