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
import { transitionAuthSessionScope } from '@/services/authSessionScope'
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
    vi.mocked(commentService.getPostComments)
      .mockReset()
      .mockResolvedValue({
        items: [{ ...root, reply_count: 1, replies: [child] }],
        has_more: false,
      })
  })

  it('can cancel or retry leaving above quick search and restores only the root text on return', async () => {
    transitionAuthSessionScope(user.value.id)
    onTestFinished(() => {
      transitionAuthSessionScope(null)
    })
    const { wrapper, router, editor } = await mountThread()
    await editor.setValue('Still writing')
    await wrapper.get('.action-btn[aria-expanded]').trigger('click')
    const reply = wrapper.get<HTMLTextAreaElement>('.reply-form-wrapper textarea')
    await reply.setValue('My reply')
    const search = document.createElement('dialog')
    search.id = 'app-dialog'
    search.setAttribute('open', '')
    document.body.append(search)
    onTestFinished(() => search.remove())
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)

    const leave = router.push('/')
    await flushPromises()
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      'comment.leavePostTitle\ncomment.leavePostMessage'
    )
    expect(wrapper.find(dialog).exists()).toBe(false)
    await leave
    expect(router.currentRoute.value.path).toBe('/post/one')
    expect(editor.element.value).toBe('Still writing')
    expect(reply.element.value).toBe('My reply')
    expect(canUnload()).toBe(false)

    await router.push('/')
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(router.currentRoute.value.path).toBe('/')
    expect(canUnload()).toBe(true)
    search.remove()
    router.back()
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('.comment-form textarea').element.value).toBe(
      'Still writing'
    )
    await wrapper.get('.action-btn[aria-expanded]').trigger('click')
    expect(wrapper.get<HTMLTextAreaElement>('.reply-form-wrapper textarea').element.value).toBe('')
    expect(canUnload()).toBe(false)
  })

  it('allows same-post anchors, preserves a canceled draft and clears it on confirmed navigation', async () => {
    const { wrapper, router, editor } = await mountThread()
    expect(canUnload()).toBe(true)
    await editor.setValue('@author ')
    await router.push('/post/one#comment-' + root.id)
    expect(editor.element.value).toBe('@author ')
    const leave = router.push('/post/two')
    await flushPromises()
    expect(wrapper.get(dialog).text()).toContain('comment.leavePostMessage')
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

  it('keeps a later-page reply and its original order until a sort change is confirmed', async () => {
    const later = { ...root, id: 'later' }
    const list = vi.mocked(commentService.getPostComments)
    list
      .mockResolvedValueOnce({ items: [root], has_more: true, next_cursor: 'page-2' })
      .mockResolvedValueOnce({ items: [later], has_more: false })
    const { wrapper } = await mountThread()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    await wrapper.get('#comment-later .action-btn[aria-expanded]').trigger('click')
    const reply = wrapper.get<HTMLTextAreaElement>('#comment-later textarea')
    await reply.setValue('Keep this reply')
    const [newest, popular] = wrapper.findAll('.sort-btn')
    await popular!.trigger('click')
    expect(wrapper.find(dialog).exists()).toBe(false)
    await newest!.trigger('click')
    await flushPromises()
    expect(wrapper.find('#comment-later textarea').exists()).toBe(true)
    expect(list).toHaveBeenCalledTimes(2)
    expect(wrapper.get(dialog).text()).toContain('comment.changeSortMessage')
    await wrapper.get(dialog + ' button:first-child').trigger('click')
    expect(popular!.attributes('aria-pressed')).toBe('true')
    expect(wrapper.get<HTMLTextAreaElement>('#comment-later textarea').element.value).toBe(
      'Keep this reply'
    )
    expect(canUnload()).toBe(false)

    await newest!.trigger('click')
    await wrapper.get(dialog + ' button:last-child').trigger('click')
    await flushPromises()
    expect(list).toHaveBeenCalledTimes(3)
    expect(list.mock.lastCall?.[1]).toEqual({ sort: 'newest' })
    expect(newest!.attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('#comment-later').exists()).toBe(false)
    expect(canUnload()).toBe(true)
  })

  it('does not interrupt sorting for a top-level draft or an automatic mention', async () => {
    const { wrapper, router, editor } = await mountThread()
    await editor.setValue('My main comment')
    await router.push('/post/one#comment-' + child.id)
    await flushPromises()
    await wrapper.get('#comment-' + child.id + ' .action-btn[aria-expanded]').trigger('click')
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('.reply-form-wrapper textarea').element.value).toBe(
      '@author '
    )
    await wrapper.get('.sort-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find(dialog).exists()).toBe(false)
    expect(vi.mocked(commentService.getPostComments).mock.lastCall?.[1]).toEqual({ sort: 'newest' })
    expect(editor.element.value).toBe('My main comment')
    expect(canUnload()).toBe(false)
  })

  it('does not apply the previous user’s sort confirmation to a nested reply', async () => {
    const { wrapper, router } = await mountThread()
    await router.push('/post/one#comment-' + child.id)
    await flushPromises()
    await wrapper.get('#comment-' + child.id + ' .action-btn[aria-expanded]').trigger('click')
    await flushPromises()
    await wrapper.get('.reply-form-wrapper textarea').setValue('My nested reply')
    await wrapper.get('.sort-btn').trigger('click')
    expect(wrapper.find(dialog).exists()).toBe(true)
    user.value.id = 'another'
    await flushPromises()
    expect(wrapper.find(dialog).exists()).toBe(false)
    expect(wrapper.findAll('.sort-btn')[1]!.attributes('aria-pressed')).toBe('true')
    expect(canUnload()).toBe(true)
  })

  it('replaces an unconfirmed reorder with a single leave prompt on back navigation', async () => {
    const { wrapper, router } = await mountThread()
    await wrapper.get('.action-btn[aria-expanded]').trigger('click')
    await wrapper.get('.reply-form-wrapper textarea').setValue('Keep this reply')
    await wrapper.get('.sort-btn').trigger('click')
    expect(wrapper.get(dialog).text()).toContain('comment.changeSortMessage')
    router.back()
    await flushPromises()
    expect(wrapper.findAll(dialog)).toHaveLength(1)
    expect(wrapper.get(dialog).text()).toContain('comment.leavePostMessage')
    await wrapper.get(dialog + ' button:first-child').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/post/one')
    expect(wrapper.find(dialog).exists()).toBe(false)
    expect(commentService.getPostComments).toHaveBeenCalledOnce()
    expect(canUnload()).toBe(false)
  })

  it('does not reorder or interrupt a pending reply, and enables sorting after its receipt', async () => {
    const response = Promise.withResolvers<Comment>()
    const create = vi.mocked(commentService.createComment).mockReturnValueOnce(response.promise)
    const { wrapper } = await mountThread()
    await wrapper.get('.action-btn[aria-expanded]').trigger('click')
    await wrapper.get('.reply-form-wrapper textarea').setValue('Sent once')
    await wrapper.get('.reply-form-wrapper form').trigger('submit')
    const newest = wrapper.get('.sort-btn')
    expect(newest.attributes('aria-disabled')).toBe('true')
    await newest.trigger('click')
    await flushPromises()
    expect(wrapper.find(dialog).exists()).toBe(false)
    expect(commentService.getPostComments).toHaveBeenCalledOnce()
    expect(create).toHaveBeenCalledExactlyOnceWith(
      'one',
      { content: 'Sent once', parent_id: root.id },
      { skipErrorToast: true }
    )
    expect(create.mock.calls[0]?.[2]?.signal?.aborted).not.toBe(true)
    response.resolve({ ...child, id: 'receipt', content: 'Sent once' })
    await flushPromises()
    expect(wrapper.get('#comment-receipt').text()).toContain('Sent once')
    expect(newest.attributes('aria-disabled')).toBeUndefined()
    await newest.trigger('click')
    await flushPromises()
    expect(commentService.getPostComments).toHaveBeenCalledTimes(2)
    expect(create).toHaveBeenCalledOnce()
  })

  function mockPreviewUrls() {
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = () => 'blob:preview'
        static override revokeObjectURL = vi.fn()
      }
    )
  }

  it('keeps a reply image through a canceled sort and through a confirmed sort with the same row', async () => {
    mockPreviewUrls()
    const upload = Promise.withResolvers<CommentImageUploadResponse>()
    const send = vi.spyOn(attachments, 'uploadImage').mockReturnValueOnce(upload.promise)
    const remove = vi.spyOn(attachments, 'deleteImage').mockResolvedValue(undefined)
    const { wrapper } = await mountThread()
    await wrapper.get('.action-btn[aria-expanded]').trigger('click')
    const reply = wrapper.get('.reply-form-wrapper')
    await reply.get('[aria-label="comment.toolbar.media"]').trigger('click')
    const input = reply.get('input[type=file]')
    const file = new File(['image'], 'image.png', { type: 'image/png' })
    Object.defineProperty(input.element, 'files', { value: [file] })
    await input.trigger('change')
    await flushPromises()
    await wrapper.get('.sort-btn').trigger('click')
    await wrapper.get(dialog + ' button:first-child').trigger('click')
    expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
    upload.resolve({ id: 'uploaded', url: '/image.png' })
    await flushPromises()
    await wrapper.get('.sort-btn').trigger('click')
    await wrapper.get(dialog + ' button:last-child').trigger('click')
    await flushPromises()
    expect(commentService.getPostComments).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.reply-form-wrapper .sketch-uploader__item.is-success').exists()).toBe(
      true
    )
    expect(send).toHaveBeenCalledOnce()
    expect(remove).not.toHaveBeenCalled()
    expect(canUnload()).toBe(false)
  })

  it('protects an attachment alone during upload, failure and retry until removal', async () => {
    mockPreviewUrls()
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
