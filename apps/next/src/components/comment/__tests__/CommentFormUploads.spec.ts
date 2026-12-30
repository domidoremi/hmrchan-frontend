import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '@/api/client'
import { commentService, type CommentImageUploadResponse } from '@/api/commentService'
import CommentForm from '../CommentForm.vue'

const { addComment, error } = vi.hoisted(() => ({
  addComment: vi.fn().mockResolvedValue({ success: true }),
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
vi.mock('@/api/client', () => ({ apiClient: { post: vi.fn() } }))

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

async function mountComposer() {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = () => 'blob:preview'
      static override revokeObjectURL = vi.fn()
    }
  )
  const upload = vi.spyOn(commentService, 'uploadImage').mockImplementation(async (file) => ({
    id: `remote-${file.name}`,
    url: `/images/${file.name}`,
  }))
  const wrapper = mount(CommentForm, {
    props: { postId: 'post' },
    global: {
      plugins: [
        createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false }),
      ],
      stubs: { AnimatedIcon: true, Avatar: true, DraftLeaveGuard: true },
    },
  })
  await wrapper.get('textarea').setValue('My comment')
  await wrapper.get('[aria-label="comment.toolbar.media"]').trigger('click')
  async function select(...files: File[]) {
    const input = wrapper.get('input[type=file]')
    Object.defineProperty(input.element, 'files', { configurable: true, value: files })
    await input.trigger('change')
    await flushPromises()
  }
  return { wrapper, select, upload }
}

function image(name: string, sizeMB = 1) {
  const file = new File(['image'], `${name}.png`, { type: 'image/png' })
  Object.defineProperty(file, 'size', { value: sizeMB * 1024 * 1024 })
  return file
}

it('counts queued and newly accepted images toward the 50 MB limit', async () => {
  const { wrapper, select, upload } = await mountComposer()
  await select(image('existing', 10))
  await select(
    image('a', 10),
    image('b', 10),
    image('c', 10),
    image('d', 9),
    image('over', 2),
    image('fits', 1)
  )
  expect(error.mock.calls).toEqual([['comment.image.totalSizeTooLarge']])
  const accepted = ['existing.png', 'a.png', 'b.png', 'c.png', 'd.png', 'fits.png']
  expect(upload.mock.calls.map(([file]) => file.name)).toEqual(accepted)
  await wrapper.get('form').trigger('submit')
  expect(addComment).toHaveBeenCalledExactlyOnceWith('post', {
    content: 'My comment',
    image_ids: accepted.map((name) => `remote-${name}`),
  })
})

it('fills the last attachment slot with the next valid file after rejecting an oversized one', async () => {
  const { wrapper, select, upload } = await mountComposer()
  const existing = Array.from({ length: 8 }, (_, index) => image(`existing-${index}`))
  await select(...existing)
  const last = image('last')
  await select(image('oversized', 11), image('also-oversized', 12), last)
  expect(error.mock.calls).toEqual([['comment.image.fileTooLarge']])
  const accepted = [...existing, last]
  expect(upload.mock.calls.map(([file]) => file.name)).toEqual(accepted.map((file) => file.name))

  await select(image('extra-a'), image('extra-b'))
  expect(error.mock.calls).toEqual([['comment.image.fileTooLarge'], ['uploader.errors.queueLimit']])
  expect(upload).toHaveBeenCalledTimes(9)
  await wrapper.get('form').trigger('submit')
  expect(addComment).toHaveBeenCalledExactlyOnceWith('post', {
    content: 'My comment',
    image_ids: accepted.map((file) => `remote-${file.name}`),
  })
})

it.each(['failure', 'success'])(
  'waits for the last image deletion (%s) before submitting',
  async (outcome) => {
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    const deleteImage = vi
      .spyOn(commentService, 'deleteImage')
      .mockResolvedValue(undefined)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const { wrapper, select } = await mountComposer()
    await select(image('a'), image('b'))
    const submit = wrapper.get<HTMLButtonElement>('button[type=submit]')
    expect(submit.element.disabled).toBe(false)
    for (const button of wrapper.findAll('[aria-label="common.remove"]')) {
      await button.trigger('click')
    }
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
    expect(submit.element.disabled).toBe(outcome === 'failure')
    expect(
      wrapper.findAll('.is-remove-error').map((row) => row.get('.sketch-uploader__name').text())
    ).toEqual(outcome === 'failure' ? ['b.png'] : [])
    expect(wrapper.get('textarea').element.value).toBe('My comment')
    if (outcome === 'failure') {
      await wrapper.get('form').trigger('submit')
    }
    expect(addComment).not.toHaveBeenCalled()
    if (outcome === 'failure') {
      await wrapper.get('.is-remove-error [aria-label="common.retry"]').trigger('click')
      await flushPromises()
    }
    expect(submit.element.disabled).toBe(false)
    await wrapper.get('form').trigger('submit')
    expect(addComment).toHaveBeenCalledExactlyOnceWith('post', {
      content: 'My comment',
      image_ids: [],
    })
    expect(deleteImage).toHaveBeenCalledTimes(outcome === 'failure' ? 3 : 2)
  }
)

it('keeps an upload without an image ID out of the submitted comment until recovery', async () => {
  const { wrapper, select, upload } = await mountComposer()
  upload.mockRestore()
  vi.mocked(apiClient.post)
    .mockResolvedValueOnce({ images: [{ url: '/photo.png' }] })
    .mockResolvedValueOnce({ images: [{ id: 'recovered', url: '/photo.png' }] })
  await select(image('photo'))
  await wrapper.get('form').trigger('submit')
  expect(addComment).not.toHaveBeenCalled()
  expect(error).toHaveBeenCalledExactlyOnceWith('uploader.errors.uploadFailed')
  expect(wrapper.get('textarea').element.value).toBe('My comment')
  await wrapper.get('.is-error [aria-label="common.retry"]').trigger('click')
  await flushPromises()
  await wrapper.get('form').trigger('submit')
  expect(addComment).toHaveBeenCalledExactlyOnceWith('post', {
    content: 'My comment',
    image_ids: ['recovered'],
  })
})

it.each([
  ['error', 'retry'],
  ['error', 'remove'],
  ['canceled', 'retry'],
  ['canceled', 'remove'],
])(
  'keeps an attachment with status %s in the draft until the user chooses to %s it',
  async (status, action) => {
    const { wrapper, select, upload } = await mountComposer()
    await select(image('a'))
    if (status === 'canceled') {
      const pending = Promise.withResolvers<CommentImageUploadResponse>()
      upload.mockReturnValueOnce(pending.promise)
      await select(image('b'))
      await wrapper.get('.is-uploading [aria-label="common.cancel"]').trigger('click')
      pending.resolve({ id: 'late', url: '/late.png' })
      await flushPromises()
    } else {
      upload.mockRejectedValueOnce(new Error('Upload failed'))
      await select(image('b'))
    }

    const submit = wrapper.get<HTMLButtonElement>('button[type=submit]')
    const selector = `.sketch-uploader__item.is-${status}`
    const unresolved = wrapper.get(selector)
    expect(submit.element.disabled).toBe(true)
    expect(wrapper.get('.form-footer__note').text()).toBe('uploader.status.error')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(addComment).not.toHaveBeenCalled()
    expect(wrapper.findAll('.sketch-uploader__item')).toHaveLength(2)
    expect(wrapper.get('textarea').element.value).toBe('My comment')
    expect(unresolved.text()).toContain('b.png')

    await unresolved.get(`[aria-label="common.${action}"]`).trigger('click')
    await flushPromises()
    expect(wrapper.find(selector).exists()).toBe(false)
    expect(wrapper.find('.form-footer__note').exists()).toBe(false)
    expect(submit.element.disabled).toBe(false)
    const imageIds = action === 'retry' ? ['remote-a.png', 'remote-b.png'] : ['remote-a.png']
    await wrapper.get('form').trigger('submit')
    expect(addComment).toHaveBeenCalledExactlyOnceWith('post', {
      content: 'My comment',
      image_ids: imageIds,
    })
  }
)
