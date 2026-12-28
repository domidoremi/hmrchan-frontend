import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { commentService } from '@/api'
import {
  commentService as attachments,
  type CommentImageUploadResponse,
} from '@/api/commentService'
import type { Comment } from '@/types'
import CommentList from '../CommentList.vue'

const user = ref({ id: 'viewer', username: 'viewer' })
const root: Comment = {
  id: '01900000-0000-7000-8000-000000000001',
  content: 'Root',
  user: { id: 'author', username: 'author' },
  parent_id: null,
  created_at: '2026-04-10T00:00:00Z',
  reply_count: 0,
  like_count: 0,
  is_liked: false,
  is_favorited: false,
}
const child = { ...root, id: '01900000-0000-7000-8000-000000000002', parent_id: root.id }

vi.mock('@/api', () => ({
  commentService: { getPostComments: vi.fn(), createComment: vi.fn() },
}))
vi.mock('@/api/client', () => ({ apiClient: {} }))
vi.mock('@/stores', async () => ({
  useCommentsStore: (await import('@/stores/comments')).useCommentsStore,
  useAuthStore: () => ({ user, isAuthenticated: ref(true) }),
  useToastStore: () => ({ success: vi.fn(), error: vi.fn() }),
}))
vi.mock('@/composables/useUserAvatar', () => ({
  useUserAvatar: () => ({ avatarUrl: null }),
  getUserAvatarUrl: () => '',
}))

const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
const dialog = '[role="alertdialog"]'

async function mountThread() {
  const pinia = createPinia()
  onTestFinished(() => disposePinia(pinia))
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      {
        path: '/post/:id',
        name: 'post-detail',
        component: CommentList,
        props: (route) => ({ postId: route.params['id'] }),
      },
    ],
  })
  await router.push('/')
  await router.push('/post/one')
  const wrapper = mount(RouterView, {
    global: {
      plugins: [
        pinia,
        router,
        createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false }),
      ],
      directives: { clickOutside: {} },
      stubs: { AnimatedIcon: true, Avatar: true, teleport: true, Dialog: true },
    },
  })
  await flushPromises()
  const editor = wrapper.get<HTMLTextAreaElement>('.comment-form textarea')
  return { wrapper, router, editor }
}

enableAutoUnmount(afterEach)

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('post comment navigation', () => {
  beforeEach(() => {
    user.value.id = 'viewer'
    vi.mocked(commentService.createComment).mockReset()
    vi.mocked(commentService.getPostComments).mockResolvedValue({
      items: [{ ...root, reply_count: 1, replies: [child] }],
      has_more: false,
    })
  })

  it('allows same-post anchors, preserves a canceled draft and clears it on confirmed navigation', async () => {
    const { wrapper, router, editor } = await mountThread()
    expect(canUnload()).toBe(true)
    await editor.setValue('@author ')
    await router.push('/post/one#comment-' + root.id)
    expect(editor.element.value).toBe('@author ')
    const leave = router.push('/post/two')
    await flushPromises()
    expect(wrapper.get(dialog).text()).toContain('comment.discardPostMessage')
    await wrapper.get(dialog + ' button:first-child').trigger('click')
    await leave
    expect(router.currentRoute.value.path).toBe('/post/one')
    expect(editor.element.value).toBe('@author ')
    expect(canUnload()).toBe(false)
    const confirmed = router.push('/post/two')
    await flushPromises()
    await wrapper.get(dialog + ' button:last-child').trigger('click')
    await confirmed
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/post/two')
    expect(wrapper.get<HTMLTextAreaElement>('.comment-form textarea').element.value).toBe('')
    expect(canUnload()).toBe(true)
  })

  it('ignores an automatic mention and protects each reply to the same root separately', async () => {
    const { wrapper, router } = await mountThread()
    await router.push('/post/one#comment-' + child.id)
    await flushPromises()
    for (const item of [root, child]) {
      await wrapper.get('#comment-' + item.id + ' .action-btn[aria-expanded]').trigger('click')
    }
    const editors = wrapper.findAll<HTMLTextAreaElement>('.reply-form-wrapper textarea')
    expect(editors).toHaveLength(2)
    expect(editors[1]!.element.value).toBe('@author ')
    expect(canUnload()).toBe(true)
    await editors[0]!.setValue('One')
    await editors[1]!.setValue('Two')
    router.back()
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/post/one')
    router.back()
    await flushPromises()
    expect(wrapper.findAll(dialog)).toHaveLength(1)
    await wrapper.get(dialog + ' button:first-child').trigger('click')
    await flushPromises()
    expect(editors.map((item) => item.element.value)).toEqual(['One', 'Two'])
    await wrapper.get('.reply-form-wrapper .form-actions button[type="button"]').trigger('click')
    expect(canUnload()).toBe(false)
    user.value.id = 'other'
    await flushPromises()
    expect(canUnload()).toBe(true)
    expect(editors[1]!.element.value).toBe('')
  })

  it('protects an attachment alone during upload, failure and retry until removal', async () => {
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = () => 'blob:preview'
        static override revokeObjectURL = vi.fn()
      }
    )
    const upload = Promise.withResolvers<CommentImageUploadResponse>()
    const send = vi
      .spyOn(attachments, 'uploadImage')
      .mockReturnValueOnce(upload.promise)
      .mockResolvedValueOnce({ id: 'uploaded', url: '/image.png' })
    const remove = vi.spyOn(attachments, 'deleteImage').mockResolvedValue(undefined)
    const { wrapper, router } = await mountThread()
    await wrapper.get('[aria-label="comment.toolbar.media"]').trigger('click')
    expect(canUnload()).toBe(true)
    const input = wrapper.get('input[type=file]')
    const file = new File(['image'], 'image.png', { type: 'image/png' })
    Object.defineProperty(input.element, 'files', { value: [file] })
    await input.trigger('change')
    await flushPromises()
    expect(send).toHaveBeenCalledOnce()
    expect(canUnload()).toBe(false)
    const leave = router.push('/')
    await flushPromises()
    await wrapper.get(dialog + ' button:first-child').trigger('click')
    await leave
    expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
    upload.reject(new Error('offline'))
    await flushPromises()
    expect(canUnload()).toBe(false)
    await wrapper.get('.is-error [aria-label="common.retry"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('.sketch-uploader__item.is-success').exists()).toBe(true)
    expect(canUnload()).toBe(false)
    expect(remove).not.toHaveBeenCalled()
    await wrapper.get('[aria-label="common.remove"]').trigger('click')
    await flushPromises()
    expect(remove).toHaveBeenCalledOnce()
    expect(canUnload()).toBe(true)
  })

  it('keeps failed comments and completes navigation when the last pending send succeeds', async () => {
    const { wrapper, router, editor } = await mountThread()
    const response = Promise.withResolvers<Comment>()
    vi.mocked(commentService.createComment)
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(response.promise)
    await editor.setValue('Try again')
    const form = wrapper.get('.comment-form')
    await form.trigger('submit')
    await flushPromises()
    expect(editor.element.value).toBe('Try again')
    expect(canUnload()).toBe(false)
    await form.trigger('submit')
    const leave = router.push('/')
    await flushPromises()
    expect(wrapper.find(dialog).exists()).toBe(true)
    response.resolve({ ...root, id: 'new' })
    await leave
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
    expect(canUnload()).toBe(true)
    expect(commentService.createComment).toHaveBeenCalledTimes(2)
  })
})
