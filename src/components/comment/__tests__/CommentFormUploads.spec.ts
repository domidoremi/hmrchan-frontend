import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import {
  createMemoryHistory,
  createRouter,
  isNavigationFailure,
  RouterView,
  useRoute,
} from 'vue-router'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '@/api/client'
import { commentService, type CommentImageUploadResponse } from '@/api/commentService'
import CommentForm from '../CommentForm.vue'
import CommentList from '../CommentList.vue'

const { addComment, error } = vi.hoisted(() => ({
  addComment: vi.fn().mockResolvedValue({ success: true }),
  error: vi.fn(),
}))

vi.mock('@/composables/useUserAvatar', () => ({ useUserAvatar: () => ({ avatarUrl: null }) }))
vi.mock('@/utils/app-update/updateBlockers', () => ({ useUpdateBlocker: vi.fn() }))
vi.mock('@/stores', () => ({
  useAuthStore: () => ({
    user: ref({ id: 'reader', username: 'Alice' }),
    isAuthenticated: ref(true),
  }),
  useCommentsStore: () => ({
    addComment,
    getCommentsByPostId: () => [],
    getCommentsCount: () => 0,
    getNextCommentsCursor: () => null,
    fetchComments: async () => ({ success: true }),
  }),
  useToastStore: () => ({ error, success: vi.fn() }),
}))
vi.mock('@/api/client', () => ({ apiClient: { post: vi.fn() } }))

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

async function mountComposer(inThread = false) {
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
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/post/:id',
        name: 'post-detail',
        component: defineComponent({
          setup() {
            const route = useRoute()
            return () => {
              const postId = String(route.params['id'])
              return h(CommentList, { key: postId, postId })
            }
          },
        }),
      },
    ],
  })
  await router.push('/post/post')
  const wrapper = mount(inThread ? RouterView : CommentForm, {
    ...(inThread ? {} : { props: { postId: 'post' } }),
    global: {
      plugins: [
        router,
        createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false }),
      ],
      stubs: { AnimatedIcon: true, Avatar: true, teleport: true },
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
  return { wrapper, select, upload, router }
}

function image(name: string, sizeMB = 1) {
  const file = new File(['image'], `${name}.png`, { type: 'image/png' })
  Object.defineProperty(file, 'size', { value: sizeMB * 1024 * 1024 })
  return file
}

it('protects a failed attachment and its comment when switching posts', async () => {
  const { wrapper, select, upload, router } = await mountComposer(true)
  upload.mockRejectedValueOnce(new Error('Upload failed'))
  await select(image('unposted'))

  await router.push('/post/post#comments')
  expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
  expect(wrapper.get('textarea').element.value).toBe('My comment')

  const firstAttempt = router.push('/post/other')
  await flushPromises()
  expect(router.currentRoute.value.params['id']).toBe('post')
  const dialog = wrapper.get('[role="alertdialog"]')
  await dialog.get('button:first-child').trigger('click')
  expect(isNavigationFailure(await firstAttempt)).toBe(true)
  expect(wrapper.get('textarea').element.value).toBe('My comment')
  await wrapper.get('.is-error [aria-label="common.retry"]').trigger('click')
  await flushPromises()
  expect(upload.mock.calls.map(([file]) => file.name)).toEqual(['unposted.png', 'unposted.png'])

  const secondAttempt = router.push('/post/other')
  await flushPromises()
  await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
  expect(await secondAttempt).toBeUndefined()
  expect(router.currentRoute.value.params['id']).toBe('other')
  expect(wrapper.get('textarea').element.value).toBe('')
  await router.push('/post/post')
  expect(wrapper.get('textarea').element.value).toBe('')
  expect(wrapper.find('.sketch-uploader__item').exists()).toBe(false)
})

it('warns before unloading a dirty comment and stops after it is sent', async () => {
  const { wrapper } = await mountComposer(true)
  const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

  expect(canUnload()).toBe(false)
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(wrapper.get('textarea').element.value).toBe('')
  expect(canUnload()).toBe(true)

  await wrapper.get('textarea').setValue('Another draft')
  expect(canUnload()).toBe(false)
  wrapper.unmount()
  expect(canUnload()).toBe(true)
})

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
  expect(addComment).toHaveBeenCalledExactlyOnceWith(
    'post',
    { content: 'My comment', image_ids: accepted.map((name) => `remote-${name}`) },
    { signal: expect.any(AbortSignal) }
  )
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
  expect(addComment).toHaveBeenCalledExactlyOnceWith(
    'post',
    { content: 'My comment', image_ids: accepted.map((file) => `remote-${file.name}`) },
    { signal: expect.any(AbortSignal) }
  )
})

it.each(['failure', 'success'])(
  'waits for the last image deletion (%s) before submitting',
  async (outcome) => {
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    const deleteImage = vi
      .spyOn(commentService, 'deleteImage')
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
    expect(submit.element.disabled).toBe(false)
    await wrapper.get('form').trigger('submit')
    expect(addComment).toHaveBeenCalledExactlyOnceWith(
      'post',
      { content: 'My comment', image_ids: outcome === 'failure' ? ['remote-b.png'] : [] },
      { signal: expect.any(AbortSignal) }
    )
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
  expect(addComment).toHaveBeenCalledExactlyOnceWith(
    'post',
    { content: 'My comment', image_ids: ['recovered'] },
    { signal: expect.any(AbortSignal) }
  )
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
    expect(addComment).toHaveBeenCalledExactlyOnceWith(
      'post',
      { content: 'My comment', image_ids: imageIds },
      { signal: expect.any(AbortSignal) }
    )
  }
)
