import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'
import type { CommentImageUploadResponse } from '@/api/commentService'
import { handleErrorResponse, handleTransportError } from '@/api/client/error-mapping'
import CommentForm from '../CommentForm.vue'

const { addComment, uploadImage, deleteImage, error } = vi.hoisted(() => ({
  addComment: vi.fn().mockResolvedValue({ success: true }),
  uploadImage: vi.fn<(file: File, config?: RequestConfig) => Promise<CommentImageUploadResponse>>(),
  deleteImage: vi.fn<(id: string, config?: RequestConfig) => Promise<void>>(),
  error: vi.fn(),
}))

vi.mock('vue-router', () => ({ useRoute: () => ({}), useRouter: () => ({}) }))
vi.mock('@/composables/useUserAvatar', () => ({ useUserAvatar: () => ({ avatarUrl: null }) }))
vi.mock('@/utils/app-update/updateBlockers', () => ({ useUpdateBlocker: vi.fn() }))
vi.mock('@/i18n', () => ({ default: { global: { t: (key: string) => key } } }))
vi.mock('@/stores/toast', () => ({ useToastStore: () => ({ error }) }))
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
    uploadImage,
    deleteImage,
  },
}))

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = () => 'blob:preview'
      static override revokeObjectURL = vi.fn()
    }
  )
  uploadImage.mockReset().mockImplementation(async (file) => ({
    id: `remote-${file.name}`,
    url: `/images/${file.name}`,
  }))
  deleteImage.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  deleteImage.mockReset()
})

async function mountUploadForm(fileNames = ['image.png']) {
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
    value: fileNames.map((name) => new File(['image'], name, { type: 'image/png' })),
  })
  await input.trigger('change')
  await flushPromises()
  return wrapper
}

function rejectImageRequest(config?: RequestConfig): Promise<never> {
  return handleErrorResponse(
    new Response(JSON.stringify({ detail: 'Internal server error' }), { status: 500 }),
    config?.skipErrorToast
  )
}

it('reports an upload failure once through the composer', async () => {
  uploadImage.mockImplementationOnce((_file, config) => rejectImageRequest(config))

  const wrapper = await mountUploadForm()

  expect(error.mock.calls).toEqual([['error.server.internalError']])
  expect(uploadImage).toHaveBeenCalledExactlyOnceWith(
    expect.any(File),
    expect.objectContaining({ signal: expect.any(AbortSignal), skipErrorToast: true })
  )
  expect(wrapper.text()).toContain('error.server.internalError')
  expect(wrapper.text()).toContain('uploader.status.error')
  expect(wrapper.get<HTMLButtonElement>('button[type=submit]').element.disabled).toBe(true)
})

it.each(['retry', 'remove'])(
  'keeps the draft and successful image until the failed upload is resolved (%s)',
  async (action) => {
    uploadImage.mockRejectedValueOnce(new Error('Upload failed'))
    const wrapper = await mountUploadForm(['first.png', 'second.png'])
    const submit = wrapper.get<HTMLButtonElement>('button[type=submit]')
    expect.soft(submit.element.disabled).toBe(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(addComment).not.toHaveBeenCalled()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('My comment')
    expect(wrapper.text()).toContain('comment.image.retryOrRemove')
    expect(wrapper.find('[aria-label="common.remove: second.png"]').exists()).toBe(true)

    await wrapper.get('[aria-label="common.' + action + ': first.png"]').trigger('click')
    await flushPromises()
    expect(submit.element.disabled).toBe(false)
    expect(wrapper.text()).not.toContain('comment.image.retryOrRemove')
    await wrapper.get('form').trigger('submit')
    expect(addComment).toHaveBeenCalledExactlyOnceWith('post', {
      content: 'My comment',
      image_ids:
        action === 'retry' ? ['remote-first.png', 'remote-second.png'] : ['remote-second.png'],
    })
    expect(deleteImage).not.toHaveBeenCalled()
    expect(error.mock.calls).toEqual([['Upload failed']])
  }
)

it('reports an image deletion failure once through the composer', async () => {
  deleteImage.mockImplementationOnce((_id, config) => rejectImageRequest(config))
  const wrapper = await mountUploadForm()

  await wrapper.get('[aria-label="common.remove: image.png"]').trigger('click')
  await flushPromises()

  expect(error.mock.calls).toEqual([['error.server.internalError']])
  expect(deleteImage).toHaveBeenCalledExactlyOnceWith('remote-image.png', { skipErrorToast: true })
  expect(wrapper.get<HTMLButtonElement>('button[type=submit]').element.disabled).toBe(false)
})

it('cancels an image upload without reporting a timeout', async () => {
  uploadImage.mockImplementationOnce((_file, config) => {
    const pending = Promise.withResolvers<CommentImageUploadResponse>()
    config?.signal?.addEventListener(
      'abort',
      () => {
        void handleTransportError(
          Object.assign(new Error('Upload canceled'), { name: 'AbortError' }),
          config?.skipErrorToast
        ).catch(pending.reject)
      },
      { once: true }
    )
    return pending.promise
  })
  const wrapper = await mountUploadForm()
  const submit = wrapper.get<HTMLButtonElement>('button[type=submit]')
  expect(submit.element.disabled).toBe(true)

  await wrapper.get('[aria-label="common.cancel: image.png"]').trigger('click')
  await flushPromises()

  expect(uploadImage.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
  expect(error).not.toHaveBeenCalled()
  expect(wrapper.text()).toContain('uploader.status.canceled')
  expect(submit.element.disabled).toBe(false)
})

it.each(['failure', 'success'])(
  'waits for the last image deletion (%s) before submitting the remaining images',
  async (outcome) => {
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    deleteImage.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const wrapper = await mountUploadForm(['a.png', 'b.png', 'keep.png'])

    const submit = wrapper.get<HTMLButtonElement>('button[type=submit]')
    expect(submit.element.disabled).toBe(false)
    await wrapper.get('[aria-label="common.remove: a.png"]').trigger('click')
    await wrapper.get('[aria-label="common.remove: b.png"]').trigger('click')
    expect(deleteImage.mock.calls).toEqual([
      ['remote-a.png', { skipErrorToast: true }],
      ['remote-b.png', { skipErrorToast: true }],
    ])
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
