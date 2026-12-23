import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { commentService } from '@/api/commentService'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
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
  commentService: {
    validateImageFiles: vi.fn<typeof commentService.validateImageFiles>(),
    validateImageFile: vi.fn<typeof commentService.validateImageFile>(),
    uploadImage: vi.fn(async () => ({
      id: 'image-1',
      url: '/image.png',
      thumbnail_url: '/image-thumb.png',
    })),
    deleteImage: vi.fn().mockResolvedValue(undefined),
  },
  uploaderOpenPicker: vi.fn(),
  uploaderClear: vi.fn(),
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

vi.mock('@/api/commentService', () => ({
  commentService: state.commentService,
}))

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

vi.mock('@/components/ui/SketchDropUploader.vue', () => ({
  default: {
    name: 'SketchDropUploader',
    props: [
      'modelValue',
      'hint',
      'uploadFn',
      'deleteFn',
      'validateFn',
      'disabled',
      'title',
      'description',
    ],
    emits: ['queue-change', 'error'],
    methods: {
      openPicker: state.uploaderOpenPicker,
      clear: state.uploaderClear,
    },
    template: `
      <div class="uploader-stub">
        <span class="uploader-hint">{{ hint }}</span>
        <button
          type="button"
          class="uploader-uploading-btn"
          @click="$emit('queue-change', [{ id: 'local-1', file: { name: 'uploading.png' }, status: 'uploading' }])"
        >
          uploading
        </button>
        <button
          type="button"
          class="uploader-success-btn"
          @click="$emit('queue-change', [{ id: 'local-2', file: { name: 'done.png' }, status: 'success', remoteId: 'image-2' }])"
        >
          success
        </button>
        <button type="button" class="uploader-error-btn" @click="$emit('error', 'upload failed')">error</button>
      </div>
    `,
  },
}))

import CommentForm from '../CommentForm.vue'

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
    state.routerPush.mockReset()
    state.commentsStore.addComment.mockReset()
    state.commentsStore.commentReadVersion = 0
    state.updateBlocker.mockReset()
    state.applyPlainTextSnippet.mockClear()
    state.validateComment.mockClear()
    state.commentService.validateImageFiles.mockReset().mockReturnValue({ valid: true })
    state.commentService.validateImageFile.mockReset().mockReturnValue({ valid: true })
    state.commentService.uploadImage.mockClear()
    state.commentService.deleteImage.mockReset().mockResolvedValue(undefined)
    state.uploaderOpenPicker.mockReset()
    state.uploaderClear.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.authStore.user = { id: 'viewer-1', username: 'alice' }
    state.authStore.isAuthenticated = true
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

    expect(state.commentsStore.addComment).toHaveBeenCalledWith(
      'post-1',
      { content: 'hello reply', image_ids: [], parent_id: 'comment-1' },
      { signal: expect.any(AbortSignal) }
    )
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
    expect(state.routerPush).toHaveBeenNthCalledWith(1, '/login')
    expect(state.routerPush).toHaveBeenNthCalledWith(2, '/register')
  })

  it.each(['viewer', 'logout', 'session', 'post', 'reply'] as const)(
    'clears the previous draft and attachments on a change of %s',
    async (change) => {
      const wrapper = mountCommentForm()
      await wrapper.get('.textarea-stub').setValue('previous draft')
      await wrapper.get('.toolbar-media-btn').trigger('click')
      await wrapper.get('.uploader-success-btn').trigger('click')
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
      expect(wrapper.find('.uploader-stub').exists()).toBe(false)
      expect(wrapper.text()).toContain('0 / 9')
      expect(state.uploaderClear).toHaveBeenCalled()
      expect(state.commentService.deleteImage).not.toHaveBeenCalled()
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
    expect(signal?.aborted).toBe(false)
    state.authStore.user = { id: 'viewer-2', username: 'bob' }
    expect(signal.aborted).toBe(true)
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

  it('aborts a pending reply on cancel before the parent unmounts it', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.commentsStore.addComment.mockReturnValueOnce(pending.promise)
    const wrapper = mountCommentForm({ replyTo: 'comment-1' })
    const editor = wrapper.get<HTMLTextAreaElement>('.textarea-stub')
    await editor.setValue('draft')
    await wrapper.get('form').trigger('submit')
    const signal = state.commentsStore.addComment.mock.lastCall?.[2]?.signal
    await wrapper.get('.form-actions button[type="button"]').trigger('click')
    expect(signal?.aborted).toBe(true)
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(editor.element.disabled).toBe(false)
    expect(editor.element.value).toBe('')

    pending.resolve({ success: true })
    await flushPromises()
    expect(wrapper.emitted('submitted')).toBeUndefined()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('aborts the submission on unmount and ignores a late failure', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.commentsStore.addComment.mockReturnValueOnce(pending.promise)
    const wrapper = mountCommentForm()
    await wrapper.get('.textarea-stub').setValue('draft')
    await wrapper.get('form').trigger('submit')
    const signal = state.commentsStore.addComment.mock.lastCall?.[2]?.signal
    wrapper.unmount()
    expect(signal?.aborted).toBe(true)
    pending.resolve({ success: false })
    await flushPromises()
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('opens the uploader for media actions and handles toolbar snippet actions', async () => {
    const wrapper = mountCommentForm()

    await wrapper.find('.toolbar-media-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('.uploader-stub').exists()).toBe(true)
    expect(state.uploaderOpenPicker).toHaveBeenCalled()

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

    state.commentService.validateImageFiles.mockReturnValueOnce({
      valid: false,
      error: 'comment.image.tooManyImages',
    })
    expect(validateFn(file, [])).toBe('comment.image.tooManyImages')

    state.commentService.validateImageFiles.mockReturnValueOnce({ valid: true })
    state.commentService.validateImageFile.mockReturnValueOnce({
      valid: false,
      error: 'uploader.errors.uploadFailed',
    })
    expect(validateFn(file, [])).toBe('uploader.errors.uploadFailed')

    const controller = new AbortController()
    await uploadFn(file, controller.signal)
    expect(state.commentService.uploadImage).toHaveBeenCalledWith(file, {
      signal: controller.signal,
      skipErrorToast: true,
    })

    await deleteFn({ remoteId: 'image-1' })
    expect(state.commentService.deleteImage).toHaveBeenCalledWith('image-1', {
      skipErrorToast: true,
    })

    await deleteFn({})
    expect(state.commentService.deleteImage).toHaveBeenCalledTimes(1)

    await wrapper.find('.uploader-error-btn').trigger('click')
    expect(state.toastStore.error).toHaveBeenCalledWith('upload failed')
  })

  it('tracks attachment state, blocks submission while uploading, and emits cancel for replies', async () => {
    const wrapper = mountCommentForm({
      replyTo: 'comment-1',
      replyToUsername: 'alice',
    })

    await wrapper.find('.toolbar-media-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('.uploader-stub').exists()).toBe(true)

    await wrapper.find('.uploader-uploading-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('.form-footer__note').exists()).toBe(true)
    expect(wrapper.find('button[type="submit"]').attributes('disabled')).toBeDefined()

    await wrapper.find('.uploader-success-btn').trigger('click')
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

    const uploaderOpenCount = state.uploaderOpenPicker.mock.calls.length
    await wrapper.find('.toolbar-media-btn').trigger('click')
    await flushPromises()
    expect(state.uploaderOpenPicker.mock.calls.length).toBe(uploaderOpenCount + 1)

    const uploader = wrapper.findComponent({ name: 'SketchDropUploader' })
    const validateFn = uploader.props('validateFn') as (
      file: File,
      queued: Array<{ file: File }>
    ) => string | null
    const file = new File(['x'], 'sample.png', { type: 'image/png' })

    state.commentService.validateImageFiles.mockReturnValueOnce({ valid: false })
    expect(validateFn(file, [])).toBe('uploader.errors.uploadFailed')

    state.commentService.validateImageFiles.mockReturnValueOnce({ valid: true })
    state.commentService.validateImageFile.mockReturnValueOnce({ valid: false })
    expect(validateFn(file, [])).toBe('uploader.errors.uploadFailed')

    await wrapper.find('.textarea-stub').setValue('root comment')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(state.commentsStore.addComment).toHaveBeenCalledWith(
      'post-root',
      { content: 'root comment', image_ids: [] },
      { signal: expect.any(AbortSignal) }
    )
    expect(state.toastStore.error).toHaveBeenCalledWith('comment.error.addFailed')
  })
})
