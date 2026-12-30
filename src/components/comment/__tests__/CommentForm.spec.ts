import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, reactive, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiClient } from '@/api/client'
import { commentService } from '@/api/commentService'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

function uploadedFile(wrapper: VueWrapper, fileName: string) {
  const item = wrapper
    .findAll('.sketch-uploader__item')
    .find((item) => item.get('.sketch-uploader__name').text() === fileName)
  if (!item) throw new Error(`Missing upload: ${fileName}`)
  return item
}

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  route: { fullPath: '' },
  commentsStore: { commentReadVersion: 0, addComment: vi.fn() },
  updateBlocker: vi.fn(),
  applyPlainTextSnippet: vi.fn((value: string) => ({
    value: `formatted:${value}`,
    caretStart: 0,
    caretEnd: 0,
  })),
  validateComment: vi.fn((value: string) => ({
    valid: value.trim().length > 0,
  })),

  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
  authStore: {
    user: {
      id: 'viewer-1',
      username: 'alice',
    },
    isAuthenticated: true,
  },
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: { username?: string; seconds?: number }) => {
      if (key === 'comment.replyPlaceholder' && params?.username) {
        return `Reply to @${params.username}`
      }
      if (key === 'comment.error.rateLimitedWithTime' && params?.seconds != null) {
        return `Rate limited: ${params.seconds}`
      }
      return key
    },
  }),
}))

vi.mock('vue-router', () => ({
  useRoute: () => state.route,
  useRouter: () => ({
    push: state.routerPush,
  }),
}))

vi.mock('pinia', () => ({
  storeToRefs: <T extends object>(store: T) => toRefs(store),
}))

vi.mock('@/stores', () => {
  const authStore = reactive(state.authStore)
  state.authStore = authStore as typeof state.authStore
  state.commentsStore = reactive(state.commentsStore)

  return {
    useAuthStore: () => authStore,
    useCommentsStore: () => state.commentsStore,
    useToastStore: () => state.toastStore,
  }
})

vi.mock('@/composables/useUserAvatar', () => ({
  useUserAvatar: () => ({
    avatarUrl: '/avatar.png',
  }),
}))

vi.mock('@/utils/app-update/updateBlockers', () => ({
  useUpdateBlocker: state.updateBlocker,
}))

vi.mock('@/utils/plainTextTools', () => ({
  applyPlainTextSnippet: state.applyPlainTextSnippet,
}))

vi.mock('@/utils/security', () => ({
  validateComment: state.validateComment,
}))

vi.mock('@/api/client', () => ({ apiClient: { post: vi.fn(), delete: vi.fn() } }))

vi.mock('@/components/comment/shared/CommentComposerShell.vue', () => ({
  default: {
    props: ['title', 'subtitle', 'authenticated'],
    template: `
      <section class="composer-shell-stub">
        <div class="composer-title">{{ title }}</div>
        <div class="composer-subtitle">{{ subtitle }}</div>
        <slot v-if="authenticated" />
        <slot v-else name="guest" />
        <slot name="toolbar" />
        <slot name="attachments" />
        <slot name="footer" />
      </section>
    `,
  },
}))

vi.mock('@/components/ui/Textarea.vue', () => ({
  default: {
    props: ['modelValue', 'placeholder', 'disabled', 'rows', 'maxlength'],
    emits: ['update:modelValue'],
    data() {
      return {
        el: null as HTMLTextAreaElement | null,
      }
    },
    mounted(this: { el: HTMLTextAreaElement | null; $el: HTMLTextAreaElement }) {
      this.el = this.$el
    },
    template: `
      <textarea
        class="textarea-stub"
        :placeholder="placeholder"
        :disabled="disabled"
        :value="modelValue"
        @input="$emit('update:modelValue', $event.target.value)"
      />
    `,
  },
}))

vi.mock('@/components/ui/Button.vue', () => ({
  default: {
    props: ['type', 'disabled', 'loading', 'variant', 'size'],
    emits: ['click'],
    template:
      '<button class="button-stub" :type="type || \'button\'" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
  },
}))

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: {
    template: '<span class="animated-icon-stub" />',
  },
}))

vi.mock('@/components/thread/PlainTextToolbar.vue', () => ({
  default: {
    emits: ['action'],
    template: `
      <div class="toolbar-stub">
        <button type="button" class="toolbar-media-btn" @click="$emit('action', 'media')">media</button>
        <button type="button" class="toolbar-bold-btn" @click="$emit('action', 'bold')">bold</button>
      </div>
    `,
  },
}))

import CommentForm from '../CommentForm.vue'

async function emitQueue(
  wrapper: ReturnType<typeof mountCommentForm>,
  status: 'uploading' | 'success'
) {
  wrapper.getComponent({ name: 'SketchDropUploader' }).vm.$emit('queue-change', [
    {
      id: 'local',
      file: new File(['x'], 'image.png', { type: 'image/png' }),
      status,
      ...(status === 'success' ? { remoteId: 'image-2' } : {}),
    },
  ])
  await nextTick()
}
async function emitUploadError(wrapper: ReturnType<typeof mountCommentForm>) {
  wrapper.getComponent({ name: 'SketchDropUploader' }).vm.$emit('error', 'upload failed')
  await nextTick()
}

function mountCommentForm(props: Record<string, unknown> = {}) {
  return mount(CommentForm, {
    props: {
      postId: 'post-1',
      ...props,
    },
  })
}

describe('CommentForm', () => {
  beforeEach(() => {
    transitionAuthSessionScope('viewer-1')
    state.route.fullPath = '/post/post-1?from=feed#comments'
    state.routerPush.mockReset()
    state.commentsStore.addComment.mockReset()
    state.commentsStore.commentReadVersion = 0
    state.updateBlocker.mockReset()
    state.applyPlainTextSnippet.mockClear()
    state.validateComment.mockClear()
    vi.mocked(apiClient.post)
      .mockReset()
      .mockResolvedValue({ images: [{ id: 'image-1', url: '/image.png' }] })
    vi.mocked(apiClient.delete).mockReset().mockResolvedValue(undefined)
    vi.spyOn(commentService, 'validateImageFiles').mockReturnValue({ valid: true })
    vi.spyOn(commentService, 'validateImageFile').mockReturnValue({ valid: true })
    vi.spyOn(commentService, 'uploadImage')
    vi.spyOn(commentService, 'deleteImage')
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.authStore.user = { id: 'viewer-1', username: 'alice' }
    state.authStore.isAuthenticated = true
  })

  afterEach(() => {
    vi.restoreAllMocks()
    transitionAuthSessionScope(null)
  })

  it('passes the full first character to the composer as the avatar fallback', () => {
    state.authStore.user = { id: 'viewer-1', username: '  𠮷野家' }
    const wrapper = mountCommentForm()
    expect(wrapper.get('.composer-shell-stub').attributes('avatar-fallback')).toBe('𠮷')
  })

  it('renders reply placeholders and submits a reply successfully', async () => {
    state.commentsStore.addComment.mockResolvedValue({ success: true })

    const wrapper = mountCommentForm({
      replyTo: 'comment-1',
      replyToUsername: 'alice',
    })

    expect(wrapper.find('.composer-subtitle').text()).toContain('Reply to @alice')
    expect(wrapper.find('.textarea-stub').attributes('placeholder')).toContain('Reply to @alice')

    await wrapper.find('.textarea-stub').setValue('hello reply')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()

    expect(state.commentsStore.addComment).toHaveBeenCalledWith('post-1', {
      content: 'hello reply',
      image_ids: [],
      parent_id: 'comment-1',
    })
    expect(state.toastStore.success).toHaveBeenCalledWith('comment.submitSuccess')
    expect(wrapper.emitted('submitted')).toHaveLength(1)
  })

  it('routes guests to login and register from the guest prompt', async () => {
    state.authStore.isAuthenticated = false

    const wrapper = mountCommentForm()
    const buttons = wrapper.findAll('.button-stub')
    expect(buttons).toHaveLength(3)

    await buttons[0]!.trigger('click')
    await buttons[1]!.trigger('click')
    expect(state.routerPush).toHaveBeenNthCalledWith(1, {
      path: '/login',
      query: { redirect: state.route.fullPath },
    })
    expect(state.routerPush).toHaveBeenNthCalledWith(2, {
      path: '/register',
      query: { redirect: state.route.fullPath },
    })
  })

  it.each(['viewer', 'logout', 'session', 'post', 'reply'] as const)(
    'clears the previous draft and attachments on a change of %s',
    async (change) => {
      const wrapper = mountCommentForm()
      await wrapper.get('.textarea-stub').setValue('previous draft')
      await wrapper.get('.toolbar-media-btn').trigger('click')
      await emitQueue(wrapper, 'success')
      state.authStore.user = { id: 'viewer-1', username: 'updated' }
      await nextTick()
      expect(wrapper.get<HTMLTextAreaElement>('.textarea-stub').element.value).toBe(
        'previous draft'
      )
      expect(wrapper.text()).toContain('1 / 9')

      if (change === 'viewer') state.authStore.user = { id: 'viewer-2', username: 'bob' }
      if (change === 'session') state.commentsStore.commentReadVersion++
      if (change === 'logout') {
        state.authStore.isAuthenticated = false
        await nextTick()
        state.authStore.isAuthenticated = true
      }
      if (change === 'post') await wrapper.setProps({ postId: 'post-2' })
      if (change === 'reply') await wrapper.setProps({ replyTo: 'reply-2' })
      await nextTick()
      expect(wrapper.get<HTMLTextAreaElement>('.textarea-stub').element.value).toBe('')
      expect(wrapper.find('.sketch-uploader').exists()).toBe(false)
      expect(wrapper.text()).toContain('0 / 9')
      expect(commentService.deleteImage).not.toHaveBeenCalled()
    }
  )

  it('keeps a new viewer’s submission pending when the old submission succeeds', async () => {
    const first = Promise.withResolvers<{ success: boolean }>()
    const second = Promise.withResolvers<{ success: boolean }>()
    state.commentsStore.addComment
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const wrapper = mountCommentForm()
    const editor = wrapper.get<HTMLTextAreaElement>('.textarea-stub')
    await editor.setValue('old draft')
    await wrapper.get('form').trigger('submit')
    const signal = state.commentsStore.addComment.mock.lastCall?.[2]?.signal
    expect(signal).toBeUndefined()
    state.authStore.user = { id: 'viewer-2', username: 'bob' }
    expect(signal).toBeUndefined()
    await nextTick()
    expect(editor.element.disabled).toBe(false)
    await editor.setValue('new draft')
    await wrapper.get('form').trigger('submit')
    first.resolve({ success: true })
    await flushPromises()
    expect(editor.element.disabled).toBe(true)
    expect(editor.element.value).toBe('new draft')
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(wrapper.emitted('submitted')).toBeUndefined()

    second.resolve({ success: true })
    await flushPromises()
    expect(editor.element.disabled).toBe(false)
    expect(editor.element.value).toBe('')
    expect(wrapper.emitted('submitted')).toHaveLength(1)
  })

  it('keeps a sent reply pending on cancel and ignores its late feedback', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.commentsStore.addComment.mockReturnValueOnce(pending.promise)
    const wrapper = mountCommentForm({ replyTo: 'comment-1' })
    const editor = wrapper.get<HTMLTextAreaElement>('.textarea-stub')
    await editor.setValue('draft')
    await wrapper.get('form').trigger('submit')
    const signal = state.commentsStore.addComment.mock.lastCall?.[2]?.signal
    await wrapper.get('.form-actions button[type="button"]').trigger('click')
    expect(signal).toBeUndefined()
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(editor.element.disabled).toBe(true)
    expect(editor.element.value).toBe('')

    pending.resolve({ success: true })
    await flushPromises()
    expect(editor.element.disabled).toBe(false)
    expect(wrapper.emitted('submitted')).toBeUndefined()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('lets the sent submission settle on unmount and ignores a late failure', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.commentsStore.addComment.mockReturnValueOnce(pending.promise)
    const wrapper = mountCommentForm()
    await wrapper.get('.textarea-stub').setValue('draft')
    await wrapper.get('form').trigger('submit')
    const signal = state.commentsStore.addComment.mock.lastCall?.[2]?.signal
    wrapper.unmount()
    expect(signal).toBeUndefined()
    pending.resolve({ success: false })
    await flushPromises()
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('opens the uploader for media actions and handles toolbar snippet actions', async () => {
    const openPicker = vi.spyOn(HTMLInputElement.prototype, 'click')
    const wrapper = mountCommentForm()

    await wrapper.find('.toolbar-media-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('.sketch-uploader').exists()).toBe(true)
    expect(openPicker).toHaveBeenCalled()

    await wrapper.find('.textarea-stub').setValue('draft')
    await wrapper.find('.toolbar-bold-btn').trigger('click')
    await flushPromises()
    expect(state.applyPlainTextSnippet).toHaveBeenCalledWith('draft', 'bold', 5, 5)
    expect((wrapper.find('.textarea-stub').element as HTMLTextAreaElement).value).toBe(
      'formatted:draft'
    )
  })

  it('validates uploads, proxies uploader errors, and deletes remote images only when present', async () => {
    const wrapper = mountCommentForm()
    await wrapper.find('.toolbar-media-btn').trigger('click')
    await flushPromises()

    const uploader = wrapper.findComponent({ name: 'SketchDropUploader' })
    const validateFn = uploader.props('validateFn') as (
      file: File,
      queued: Array<{ file: File }>
    ) => string | null
    const uploadFn = uploader.props('uploadFn') as (
      file: File,
      signal: AbortSignal
    ) => Promise<unknown>
    const deleteFn = uploader.props('deleteFn') as (item: { remoteId?: string }) => Promise<void>

    const file = new File(['x'], 'sample.png', { type: 'image/png' })
    expect(validateFn(file, [])).toBeNull()

    vi.mocked(commentService.validateImageFiles).mockReturnValueOnce({
      valid: false,
      error: 'comment.image.tooManyImages',
    })
    expect(validateFn(file, [])).toBe('comment.image.tooManyImages')

    vi.mocked(commentService.validateImageFiles).mockReturnValueOnce({ valid: true })
    vi.mocked(commentService.validateImageFile).mockReturnValueOnce({
      valid: false,
      error: 'uploader.errors.uploadFailed',
    })
    expect(validateFn(file, [])).toBe('uploader.errors.uploadFailed')

    const controller = new AbortController()
    await uploadFn(file, controller.signal)
    expect(commentService.uploadImage).toHaveBeenCalledWith(file, {
      signal: controller.signal,
      skipErrorToast: true,
    })

    await deleteFn({ remoteId: 'image-1' })
    expect(commentService.deleteImage).toHaveBeenCalledWith('image-1', {
      skipErrorToast: true,
    })

    await deleteFn({})
    expect(commentService.deleteImage).toHaveBeenCalledTimes(1)

    await emitUploadError(wrapper)
    expect(state.toastStore.error).toHaveBeenCalledWith('upload failed')
  })

  it('tracks attachment state, blocks submission while uploading, and emits cancel for replies', async () => {
    const wrapper = mountCommentForm({
      replyTo: 'comment-1',
      replyToUsername: 'alice',
    })

    await wrapper.find('.toolbar-media-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('.sketch-uploader').exists()).toBe(true)

    await emitQueue(wrapper, 'uploading')
    await flushPromises()
    expect(wrapper.find('.form-footer__note').exists()).toBe(true)
    expect(wrapper.find('button[type="submit"]').attributes('disabled')).toBeDefined()

    await emitQueue(wrapper, 'success')
    await flushPromises()
    expect(wrapper.text()).toContain('1 / 9 comment.toolbar.media')

    const buttons = wrapper.findAll('.button-stub')
    await buttons[0]!.trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })

  it('releases the submitting state when addComment rejects', async () => {
    state.commentsStore.addComment
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ success: true })
    const wrapper = mountCommentForm()
    const editor = wrapper.get<HTMLTextAreaElement>('.textarea-stub')
    await editor.setValue('retry after network error')

    await wrapper.get('form').trigger('submit.prevent')
    await flushPromises()

    expect(editor.element.disabled).toBe(false)
    expect(editor.element.value).toBe('retry after network error')
    expect(state.toastStore.error).toHaveBeenCalledWith('comment.error.addFailed')
    expect(wrapper.emitted('submitted')).toBeUndefined()

    await wrapper.get('form').trigger('submit.prevent')
    await flushPromises()

    expect(state.commentsStore.addComment).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('submitted')).toHaveLength(1)
    expect(editor.element.value).toBe('')
  })

  it('exposes focus and setContent helpers for reply orchestration', async () => {
    const wrapper = mountCommentForm()
    const textarea = wrapper.find('.textarea-stub').element as HTMLTextAreaElement
    const focusSpy = vi.spyOn(textarea, 'focus')
    const selectionSpy = vi.spyOn(textarea, 'setSelectionRange')

    wrapper.vm.setContent('prefilled')
    await nextTick()
    await nextTick()
    expect(textarea.value).toBe('prefilled')

    wrapper.vm.focus()
    await nextTick()
    await nextTick()
    expect(focusSpy).toHaveBeenCalled()
    expect(selectionSpy).not.toHaveBeenCalled()
  })

  it('shows rate-limit errors and keyed submission failures', async () => {
    state.commentsStore.addComment.mockResolvedValue({
      success: false,
      error: 'comment.error.addFailed',
      remainingSeconds: 12,
    })

    const wrapper = mountCommentForm()
    await wrapper.find('.textarea-stub').setValue('limited')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledWith('Rate limited: 12')

    state.commentsStore.addComment.mockResolvedValue({
      success: false,
      error: 'comment.error.addFailed',
    })
    const failureWrapper = mountCommentForm({ postId: 'post-2' })
    await failureWrapper.find('.textarea-stub').setValue('broken comment')
    await failureWrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledWith('comment.error.addFailed')
  })

  it('uses root-mode defaults and falls back to generic upload/submission errors', async () => {
    state.authStore.user = { id: 'viewer-1', username: '   ' }
    state.commentsStore.addComment.mockResolvedValue({ success: false })

    const wrapper = mountCommentForm({ postId: 'post-root' })
    expect(wrapper.find('.composer-subtitle').text()).toBe('comment.placeholder')

    const openPicker = vi.spyOn(HTMLInputElement.prototype, 'click')
    await wrapper.find('.toolbar-media-btn').trigger('click')
    await flushPromises()
    expect(openPicker).toHaveBeenCalledOnce()

    const uploader = wrapper.findComponent({ name: 'SketchDropUploader' })
    const validateFn = uploader.props('validateFn') as (
      file: File,
      queued: Array<{ file: File }>
    ) => string | null
    const file = new File(['x'], 'sample.png', { type: 'image/png' })

    vi.mocked(commentService.validateImageFiles).mockReturnValueOnce({ valid: false })
    expect(validateFn(file, [])).toBe('uploader.errors.uploadFailed')

    vi.mocked(commentService.validateImageFiles).mockReturnValueOnce({ valid: true })
    vi.mocked(commentService.validateImageFile).mockReturnValueOnce({ valid: false })
    expect(validateFn(file, [])).toBe('uploader.errors.uploadFailed')

    await wrapper.find('.textarea-stub').setValue('root comment')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(state.commentsStore.addComment).toHaveBeenCalledWith('post-root', {
      content: 'root comment',
      image_ids: [],
    })
    expect(state.toastStore.error).toHaveBeenCalledWith('comment.error.addFailed')
  })

  describe('unsent post comments', () => {
    beforeEach(() => {
      transitionAuthSessionScope('reader')
    })

    afterEach(() => {
      transitionAuthSessionScope(null)
    })

    it.each([true, false])(
      'keeps an in-flight submission locked across remounts (success: %s)',
      async (success) => {
        const request = Promise.withResolvers<{ success: boolean }>()
        state.commentsStore.addComment.mockReturnValueOnce(request.promise)
        const first = mountCommentForm()
        await first.get('textarea').setValue('still writing')
        await first.get('form').trigger('submit')
        first.unmount()

        const returned = mountCommentForm()
        const editor = returned.get<HTMLTextAreaElement>('textarea')
        expect(editor.element.value).toBe('still writing')
        expect(editor.element.disabled).toBe(true)
        await returned.get('form').trigger('submit')
        expect(state.commentsStore.addComment).toHaveBeenCalledTimes(1)
        request.resolve({ success })
        await flushPromises()
        expect(editor.element.disabled).toBe(false)
        expect(editor.element.value).toBe(success ? '' : 'still writing')
        returned.unmount()

        const reopened = mountCommentForm()
        expect(reopened.get<HTMLTextAreaElement>('textarea').element.value).toBe(
          success ? '' : 'still writing'
        )
        reopened.unmount()
      }
    )

    it('drops hidden drafts on logout and ignores receipts from a previous session', async () => {
      const request = Promise.withResolvers<{ success: boolean }>()
      state.commentsStore.addComment.mockReturnValueOnce(request.promise)
      const hidden = mountCommentForm({ postId: 'post-2' })
      await hidden.get('textarea').setValue('hidden')
      hidden.unmount()
      const form = mountCommentForm()
      const editor = form.get<HTMLTextAreaElement>('textarea')
      await editor.setValue('old')
      await form.get('form').trigger('submit')
      transitionAuthSessionScope(null)
      transitionAuthSessionScope('reader')
      await nextTick()
      expect(editor.element.value).toBe('')
      expect(editor.element.disabled).toBe(false)
      await editor.setValue('new')
      request.resolve({ success: true })
      await flushPromises()
      expect(editor.element.value).toBe('new')
      expect(form.emitted('submitted')).toBeUndefined()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      await form.setProps({ postId: 'post-2' })
      expect(editor.element.value).toBe('')
      form.unmount()
    })

    it('does not mix a root draft with a reply or restore a cleared draft', async () => {
      const first = mountCommentForm()
      await first.get('textarea').setValue('root')
      first.unmount()
      const reply = mountCommentForm({ replyTo: 'parent' })
      expect(reply.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
      await reply.get('textarea').setValue('reply')
      reply.unmount()
      const root = mountCommentForm()
      expect(root.get<HTMLTextAreaElement>('textarea').element.value).toBe('root')
      await root.get('textarea').setValue('')
      root.unmount()
      const empty = mountCommentForm()
      expect(empty.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
      empty.unmount()
    })
  })
  it.each([
    { path: '/login', buttonIndex: 0 },
    { path: '/register', buttonIndex: 1 },
  ])(
    'routes guests to $path with the complete path at each click',
    async ({ path, buttonIndex }) => {
      state.authStore.isAuthenticated = false
      const initialPath = state.route.fullPath
      const updatedPath =
        '/post/0195fe30-6f9d-7f31-9e6f-c9a5c478a336?from=search&returnTo=%2Fauthors#comment-latest'

      const wrapper = mountCommentForm()
      try {
        const buttons = wrapper.findAll('.button-stub')
        expect(buttons).toHaveLength(3)

        await buttons[buttonIndex]!.trigger('click')
        state.route.fullPath = updatedPath
        await nextTick()
        await buttons[buttonIndex]!.trigger('click')

        expect(state.routerPush.mock.calls).toEqual([
          [{ path, query: { redirect: initialPath } }],
          [{ path, query: { redirect: updatedPath } }],
        ])
      } finally {
        wrapper.unmount()
      }
    }
  )
  it('validates uploads and only sends removal requests for remote images', async () => {
    const wrapper = mountCommentForm()
    await wrapper.find('.toolbar-media-btn').trigger('click')
    await flushPromises()

    const uploader = wrapper.findComponent({ name: 'SketchDropUploader' })
    const validateFn = uploader.props('validateFn') as (
      file: File,
      queued: Array<{ file: File }>
    ) => string | null
    const deleteFn = uploader.props('deleteFn') as (item: { remoteId?: string }) => Promise<void>

    const file = new File(['x'], 'sample.png', { type: 'image/png' })
    expect(validateFn(file, [])).toBeNull()

    vi.spyOn(commentService, 'validateImageFiles').mockReturnValueOnce({
      valid: false,
      error: 'comment.image.tooManyImages',
    })
    expect(validateFn(file, [])).toBe('comment.image.tooManyImages')

    vi.spyOn(commentService, 'validateImageFiles').mockReturnValueOnce({ valid: true })
    vi.spyOn(commentService, 'validateImageFile').mockReturnValueOnce({
      valid: false,
      error: 'uploader.errors.uploadFailed',
    })
    expect(validateFn(file, [])).toBe('uploader.errors.uploadFailed')

    await deleteFn({ remoteId: 'image-1' })
    await deleteFn({})
    expect(apiClient.delete).toHaveBeenCalledExactlyOnceWith('/comment-images/image-1', {
      skipErrorToast: true,
      verificationAction: 'delete_content',
    })
  })
  it('emits cancel for replies', async () => {
    const wrapper = mountCommentForm({ replyTo: 'comment-1' })
    await wrapper.get('.button-stub').trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })
  describe('image attachments', () => {
    beforeEach(() => {
      vi.stubGlobal(
        'URL',
        class extends URL {
          static override createObjectURL = () => 'blob:preview'
          static override revokeObjectURL = vi.fn()
        }
      )
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    async function compose(images: string[], props: Record<string, unknown> = {}) {
      const wrapper = mountCommentForm(props)
      await wrapper.get('textarea').setValue('my draft')
      await wrapper.get('.toolbar-media-btn').trigger('click')
      const input = wrapper.get('input[type="file"]')
      Object.defineProperty(input.element, 'files', {
        value: images.map((name) => new File(['image'], name, { type: 'image/png' })),
        configurable: true,
      })
      await input.trigger('change')
      await flushPromises()
      return wrapper
    }

    it('keeps a partial batch and its text until the failed image is retried', async () => {
      state.commentsStore.addComment.mockResolvedValue({ success: true })
      vi.mocked(apiClient.post)
        .mockResolvedValueOnce({ images: [{ id: 'first' }] })
        .mockResolvedValueOnce({ images: [{ id: '  ' }] })
        .mockResolvedValueOnce({ images: [{ id: 'second' }] })
      const wrapper = await compose(['one.png', 'two.png'])
      await wrapper.get('form').trigger('submit')
      expect(state.commentsStore.addComment).not.toHaveBeenCalled()
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('my draft')
      expect(wrapper.get('.form-footer__note').text()).toBe('uploader.status.error')
      expect(wrapper.get('li.is-error').text()).toContain('uploader.errors.uploadFailed')
      expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('uploader.errors.uploadFailed')
      await wrapper.get('li.is-error button').trigger('click')
      await flushPromises()
      expect(apiClient.post).toHaveBeenCalledTimes(3)
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
      await wrapper.get('form').trigger('submit')
      expect(state.commentsStore.addComment).toHaveBeenCalledExactlyOnceWith('post-1', {
        content: 'my draft',
        image_ids: ['first', 'second'],
      })
      expect(wrapper.emitted('submitted')).toHaveLength(1)
    })

    it('aborts a canceled reply image and accepts only the retry receipt', async () => {
      const original = Promise.withResolvers<unknown>()
      const retry = Promise.withResolvers<unknown>()
      vi.mocked(apiClient.post)
        .mockReturnValueOnce(original.promise)
        .mockReturnValueOnce(retry.promise)
      state.commentsStore.addComment.mockResolvedValue({ success: true })
      const wrapper = await compose(['reply.png'], { replyTo: 'parent' })
      expect(wrapper.get('.form-footer__note').text()).toBe('uploader.status.uploading')
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
      await wrapper.get('li.is-uploading button').trigger('click')
      await wrapper.get('form').trigger('submit')
      expect(state.commentsStore.addComment).not.toHaveBeenCalled()
      expect(vi.mocked(apiClient.post).mock.calls[0]?.[2]?.signal?.aborted).toBe(true)
      expect(uploadedFile(wrapper, 'reply.png').classes()).toContain('is-canceled')
      await uploadedFile(wrapper, 'reply.png')
        .get('button[aria-label="common.retry"]')
        .trigger('click')
      expect(apiClient.post).toHaveBeenCalledTimes(2)
      original.resolve({ images: [{ id: 'late' }] })
      await flushPromises()
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
      retry.resolve({ images: [{ id: 'fresh' }] })
      await flushPromises()
      expect(wrapper.text()).toContain('1 / 9 comment.toolbar.media')
      await wrapper.get('form').trigger('submit')
      expect(state.commentsStore.addComment).toHaveBeenCalledExactlyOnceWith('post-1', {
        content: 'my draft',
        image_ids: ['fresh'],
        parent_id: 'parent',
      })
    })

    it('lets the author explicitly remove a failed image before submitting text alone', async () => {
      state.commentsStore.addComment.mockResolvedValue({ success: true })
      vi.mocked(apiClient.post).mockRejectedValueOnce(new Error('upload failed'))
      const wrapper = await compose(['failed.png'])
      expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('upload failed')
      await wrapper.get('form').trigger('submit')
      expect(state.commentsStore.addComment).not.toHaveBeenCalled()
      await wrapper.get('li.is-error button:last-child').trigger('click')
      await wrapper.get('form').trigger('submit')
      expect(apiClient.delete).not.toHaveBeenCalled()
      expect(state.commentsStore.addComment).toHaveBeenCalledExactlyOnceWith('post-1', {
        content: 'my draft',
        image_ids: [],
      })
    })

    it('keeps the uploaded file while a comment is sending and after a rejected submit', async () => {
      const submission = Promise.withResolvers<{ success: boolean }>()
      state.commentsStore.addComment
        .mockReturnValueOnce(submission.promise)
        .mockResolvedValueOnce({ success: true })
      vi.mocked(apiClient.post).mockResolvedValueOnce({ images: [{ id: 'attached' }] })
      const wrapper = await compose(['photo.png'])
      await wrapper.get('form').trigger('submit')
      const remove = uploadedFile(wrapper, 'photo.png').get('button[aria-label="common.remove"]')
      expect(remove.attributes('disabled')).toBeDefined()
      await remove.trigger('click')
      expect(apiClient.delete).not.toHaveBeenCalled()
      submission.resolve({ success: false })
      await flushPromises()
      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('my draft')
      expect(remove.attributes('disabled')).toBeUndefined()
      await wrapper.get('form').trigger('submit')
      expect(state.commentsStore.addComment).toHaveBeenNthCalledWith(2, 'post-1', {
        content: 'my draft',
        image_ids: ['attached'],
      })
      expect(apiClient.post).toHaveBeenCalledTimes(1)
    })

    it('excludes a pending removal and sends only the other image after confirmation', async () => {
      const deletion = Promise.withResolvers<void>()
      vi.mocked(apiClient.delete).mockReturnValueOnce(deletion.promise)
      vi.mocked(apiClient.post)
        .mockResolvedValueOnce({ images: [{ id: 'discard' }] })
        .mockResolvedValueOnce({ images: [{ id: 'keep' }] })
      state.commentsStore.addComment.mockResolvedValue({ success: true })
      const wrapper = await compose(['discard.png', 'keep.png'])
      const remove = uploadedFile(wrapper, 'discard.png').get('button[aria-label="common.remove"]')
      await Promise.all([remove.trigger('click'), remove.trigger('click')])
      await wrapper.get('form').trigger('submit')
      expect(state.commentsStore.addComment).not.toHaveBeenCalled()
      expect(apiClient.delete).toHaveBeenCalledExactlyOnceWith('/comment-images/discard', {
        verificationAction: 'delete_content',
        skipErrorToast: true,
      })
      expect(remove.attributes('disabled')).toBeDefined()
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
      expect(wrapper.get('.form-footer__note').text()).toBe('common.loading')
      deletion.resolve()
      await flushPromises()
      expect(wrapper.findAll('li')).toHaveLength(1)
      expect(wrapper.get('li').text()).toContain('keep.png')
      await wrapper.get('form').trigger('submit')
      expect(state.commentsStore.addComment).toHaveBeenCalledExactlyOnceWith('post-1', {
        content: 'my draft',
        image_ids: ['keep'],
      })
    })

    it.each(['retry', 'close'] as const)(
      'keeps a failed removal out of the comment until the author chooses to %s',
      async (action) => {
        vi.mocked(apiClient.delete).mockRejectedValueOnce(new Error('offline'))
        vi.mocked(apiClient.post).mockResolvedValueOnce({ images: [{ id: 'discard' }] })
        state.commentsStore.addComment.mockResolvedValue({ success: true })
        const wrapper = await compose(['discard.png'])
        await uploadedFile(wrapper, 'discard.png')
          .get('button[aria-label="common.remove"]')
          .trigger('click')
        await flushPromises()
        expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('offline')
        expect(wrapper.get('li').text()).toContain('uploader.errors.removeFailed')
        expect(URL.revokeObjectURL).not.toHaveBeenCalled()
        await wrapper.get('form').trigger('submit')
        expect(state.commentsStore.addComment).not.toHaveBeenCalled()
        await uploadedFile(wrapper, 'discard.png')
          .get('button[aria-label="common.' + action + '"]')
          .trigger('click')
        await flushPromises()
        expect(apiClient.delete).toHaveBeenCalledTimes(action === 'retry' ? 2 : 1)
        expect(apiClient.post).toHaveBeenCalledTimes(1)
        expect(wrapper.find('li').exists()).toBe(false)
        expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:preview')
        await wrapper.get('form').trigger('submit')
        expect(state.commentsStore.addComment).toHaveBeenCalledExactlyOnceWith('post-1', {
          content: 'my draft',
          image_ids: [],
        })
      }
    )

    it.each([true, false])(
      'ignores a previous draft’s deletion result (success: %s)',
      async (success) => {
        const deletion = Promise.withResolvers<void>()
        vi.mocked(apiClient.post).mockResolvedValueOnce({ images: [{ id: 'old' }] })
        vi.mocked(apiClient.delete).mockReturnValueOnce(deletion.promise)
        const wrapper = await compose(['old.png'])
        await uploadedFile(wrapper, 'old.png')
          .get('button[aria-label="common.remove"]')
          .trigger('click')
        await wrapper.setProps({ postId: 'post-2' })
        await wrapper.get('textarea').setValue('new draft')
        if (success) deletion.resolve()
        else deletion.reject(new Error('late error'))
        await flushPromises()
        expect(state.toastStore.error).not.toHaveBeenCalled()
        expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:preview')
        expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('new draft')
        expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
      }
    )

    it('does not send a prepared comment after the editor switches to guest mode', async () => {
      vi.mocked(apiClient.post).mockResolvedValueOnce({ images: [{ id: 'attached' }] })
      const wrapper = await compose(['photo.png'])
      state.authStore.isAuthenticated = false
      await nextTick()
      await wrapper.get('form').trigger('submit')
      expect(state.commentsStore.addComment).not.toHaveBeenCalled()
    })

    it('aborts an upload on post change and ignores its late failure', async () => {
      const pending = Promise.withResolvers<unknown>()
      vi.mocked(apiClient.post).mockReturnValueOnce(pending.promise)
      const wrapper = await compose(['old.png'])
      await wrapper.setProps({ postId: 'another-post' })
      expect(vi.mocked(apiClient.post).mock.calls[0]?.[2]?.signal?.aborted).toBe(true)
      pending.reject(new Error('late failure'))
      await flushPromises()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(wrapper.find('.sketch-uploader').exists()).toBe(false)
      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
    })
  })
})
