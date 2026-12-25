import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick, reactive, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { commentService } from '@/api/commentService'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import type { applyPlainTextSnippet } from '@/utils/plainTextTools'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  route: { fullPath: '' },
  addComment: vi.fn(),
  updateBlocker: vi.fn(),
  applyPlainTextSnippet: vi.fn<typeof applyPlainTextSnippet>((value: string) => ({
    value: `formatted:${value}`,
    caretStart: 0,
    caretEnd: 0,
  })),
  validateComment: vi.fn((value: string) => ({
    valid: value.trim().length > 0,
  })),
  commentService: {
    validateImageFiles: vi.fn<typeof commentService.validateImageFiles>(() => ({ valid: true })),
    validateImageFile: vi.fn<typeof commentService.validateImageFile>(() => ({ valid: true })),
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
    t: (key: string, params?: Record<string, string | number>) => {
      if (key === 'comment.replyPlaceholder' && params?.['username']) {
        return `Reply to @${params['username']}`
      }
      if (key === 'comment.error.rateLimitedWithTime' && params?.['seconds'] != null) {
        return `Rate limited: ${params['seconds']}`
      }
      return key
    },
  }),
}))

vi.mock('vue-router', () => {
  state.route = reactive(state.route)
  return {
    useRoute: () => state.route,
    useRouter: () => ({
      push: state.routerPush,
    }),
  }
})

vi.mock('pinia', () => ({
  storeToRefs: (store: Record<string, unknown>) => toRefs(store),
}))

vi.mock('@/stores', () => {
  const authStore = reactive(state.authStore)
  state.authStore = authStore as typeof state.authStore

  return {
    useAuthStore: () => authStore,
    useCommentsStore: () => ({
      addComment: state.addComment,
    }),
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
  default: defineComponent({
    props: ['modelValue', 'placeholder', 'disabled', 'rows', 'maxlength'],
    emits: ['update:modelValue'],
    data() {
      return {
        el: null as HTMLTextAreaElement | null,
      }
    },
    mounted() {
      this.el = this.$el as HTMLTextAreaElement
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
  }),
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
        <button type="button" class="toolbar-mention-btn" @click="$emit('action', 'mention')">mention</button>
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
    state.route.fullPath = '/post/0195fe30-6f9d-7f31-9e6f-c9a5c478a336?from=feed#comments'
    state.addComment.mockReset()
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

  describe('toolbar text length limits', () => {
    beforeEach(async () => {
      const textTools =
        await vi.importActual<typeof import('@/utils/plainTextTools')>('@/utils/plainTextTools')
      const validation =
        await vi.importActual<typeof import('@/utils/security')>('@/utils/security')
      state.applyPlainTextSnippet.mockImplementation(textTools.applyPlainTextSnippet)
      state.validateComment.mockImplementation(validation.validateComment)
    })

    afterEach(() => {
      state.applyPlainTextSnippet.mockReset()
      state.validateComment.mockReset()
      vi.restoreAllMocks()
    })

    it('rejects an oversized mention without changing a full draft, selection, or queued image', async () => {
      const draft = 'abcd'.repeat(500)
      state.addComment.mockResolvedValue({ success: true })
      const wrapper = mountCommentForm()
      await wrapper.get('.toolbar-media-btn').trigger('click')
      await wrapper.get('.uploader-success-btn').trigger('click')
      await wrapper.get('textarea').setValue(draft)
      const textarea = wrapper.get<HTMLTextAreaElement>('textarea').element
      textarea.setSelectionRange(2000, 2000)
      const focusSpy = vi.spyOn(textarea, 'focus')
      const selectionSpy = vi.spyOn(textarea, 'setSelectionRange')
      expect(state.validateComment(draft)).toEqual({ valid: true })
      expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(false)

      await wrapper.get('.toolbar-mention-btn').trigger('click')
      await flushPromises()

      expect(state.applyPlainTextSnippet).toHaveBeenCalledExactlyOnceWith(
        draft,
        'mention',
        2000,
        2000
      )
      expect.soft(textarea.value).toBe(draft)
      expect.soft(textarea.selectionStart).toBe(2000)
      expect.soft(textarea.selectionEnd).toBe(2000)
      expect.soft(focusSpy).not.toHaveBeenCalled()
      expect.soft(selectionSpy).not.toHaveBeenCalled()
      expect
        .soft(state.toastStore.error)
        .toHaveBeenCalledExactlyOnceWith('comment.validation.tooLong')
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.addComment).not.toHaveBeenCalled()
      expect(wrapper.emitted('submitted')).toBeUndefined()
      expect(state.commentService.uploadImage).not.toHaveBeenCalled()
      expect(state.commentService.deleteImage).not.toHaveBeenCalled()
      expect(state.uploaderClear).not.toHaveBeenCalled()
      expect(wrapper.find('.uploader-stub').exists()).toBe(true)
      expect(wrapper.text()).toContain('1 / 9 comment.toolbar.media')
      expect(state.routerPush).not.toHaveBeenCalled()
      expect
        .soft(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled)
        .toBe(false)

      await wrapper.get('form').trigger('submit')
      await flushPromises()

      expect.soft(state.addComment).toHaveBeenCalledExactlyOnceWith('post-1', {
        content: draft,
        image_ids: ['image-2'],
      })
      expect.soft(wrapper.emitted('submitted')).toHaveLength(1)
    })

    it.each([
      {
        label: 'an insertion ending exactly at the limit',
        draft: 'abcd'.repeat(499) + 'ab',
        start: 1998,
        end: 1998,
        expected: 'abcd'.repeat(499) + 'ab @',
        caret: 2000,
      },
      {
        label: 'a selected replacement in a full draft',
        draft: 'abcd'.repeat(500),
        start: 100,
        end: 104,
        expected: 'abcd'.repeat(25) + ' @' + 'abcd'.repeat(474),
        caret: 102,
      },
    ])(
      'allows $label and restores the resulting caret',
      async ({ draft, start, end, expected, caret }) => {
        const wrapper = mountCommentForm()
        await wrapper.get('textarea').setValue(draft)
        const textarea = wrapper.get<HTMLTextAreaElement>('textarea').element
        textarea.setSelectionRange(start, end)
        const focusSpy = vi.spyOn(textarea, 'focus')
        expect(state.validateComment(draft)).toEqual({ valid: true })

        await wrapper.get('.toolbar-mention-btn').trigger('click')
        await flushPromises()

        expect(state.applyPlainTextSnippet).toHaveBeenCalledExactlyOnceWith(
          draft,
          'mention',
          start,
          end
        )
        expect(textarea.value).toBe(expected)
        expect(textarea.value.length).toBeLessThanOrEqual(2000)
        expect(textarea.selectionStart).toBe(caret)
        expect(textarea.selectionEnd).toBe(caret)
        expect(focusSpy).toHaveBeenCalledOnce()
        expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(false)
        expect(state.toastStore.error).not.toHaveBeenCalled()
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.addComment).not.toHaveBeenCalled()
        expect(wrapper.emitted('submitted')).toBeUndefined()
        expect(state.uploaderClear).not.toHaveBeenCalled()
        expect(state.routerPush).not.toHaveBeenCalled()
      }
    )
  })

  it('renders reply placeholders and submits a reply successfully', async () => {
    state.addComment.mockResolvedValue({ success: true })

    const wrapper = mountCommentForm({
      replyTo: 'comment-1',
      replyToUsername: 'alice',
    })

    expect(wrapper.find('.composer-subtitle').text()).toContain('Reply to @alice')
    expect(wrapper.find('.textarea-stub').attributes('placeholder')).toContain('Reply to @alice')

    await wrapper.find('.textarea-stub').setValue('hello reply')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()

    expect(state.addComment).toHaveBeenCalledWith('post-1', {
      content: 'hello reply',
      image_ids: [],
      parent_id: 'comment-1',
    })
    expect(state.toastStore.success).toHaveBeenCalledWith('comment.submitSuccess')
    expect(wrapper.emitted('submitted')).toHaveLength(1)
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

    const { signal } = new AbortController()
    await uploadFn(file, signal)
    expect(state.commentService.uploadImage).toHaveBeenCalledWith(file, {
      signal,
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

  it('disables cancel while a reply submission is pending', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.addComment.mockReturnValueOnce(pending.promise)

    const wrapper = mountCommentForm({
      replyTo: 'comment-1',
      replyToUsername: 'alice',
    })

    await wrapper.find('.textarea-stub').setValue('hello reply')
    await wrapper.find('form').trigger('submit.prevent')
    await nextTick()

    const cancel = wrapper
      .findAll('.button-stub')
      .find((button) => button.text() === 'common.cancel')
    expect(cancel?.attributes('disabled')).toBeDefined()
    expect(wrapper.emitted('cancel')).toBeUndefined()

    pending.resolve({ success: true })
    await flushPromises()

    expect(wrapper.emitted('submitted')).toHaveLength(1)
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
    state.addComment.mockResolvedValue({
      success: false,
      error: 'comment.error.addFailed',
      remainingSeconds: 12,
    })

    const wrapper = mountCommentForm()
    await wrapper.find('.textarea-stub').setValue('limited')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledWith('Rate limited: 12')

    state.addComment.mockResolvedValue({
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
    state.addComment.mockResolvedValue({ success: false })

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
    expect(state.addComment).toHaveBeenCalledWith('post-root', {
      content: 'root comment',
      image_ids: [],
    })
    expect(state.toastStore.error).toHaveBeenCalledWith('comment.error.addFailed')
  })

  it('keeps a newer draft when the previous content submits successfully', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.addComment.mockReturnValueOnce(pending.promise)
    const wrapper = mountCommentForm()
    await wrapper.get('textarea').setValue('submitted content')
    await wrapper.get('form').trigger('submit')
    wrapper.vm.setContent('new draft')

    pending.resolve({ success: true })
    await flushPromises()

    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('new draft')
    expect(wrapper.emitted('submitted')).toHaveLength(1)
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.submitSuccess')
  })

  it('keeps replacement attachments when the submitted images finish attaching', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.addComment.mockReturnValueOnce(pending.promise)
    const wrapper = mountCommentForm()
    await wrapper.get('.toolbar-media-btn').trigger('click')
    await wrapper.get('.uploader-success-btn').trigger('click')
    await wrapper.get('textarea').setValue('submitted content')
    await wrapper.get('form').trigger('submit')

    const replacement = [
      { id: 'new-local', file: { name: 'new.png' }, status: 'success', remoteId: 'new-image' },
    ]
    wrapper.getComponent({ name: 'SketchDropUploader' }).vm.$emit('queue-change', replacement)
    await nextTick()
    pending.resolve({ success: true })
    await flushPromises()

    expect(state.uploaderClear).not.toHaveBeenCalled()
    expect(wrapper.find('.uploader-stub').exists()).toBe(true)
    expect(wrapper.text()).toContain('1 / 9 comment.toolbar.media')
    expect(state.addComment).toHaveBeenCalledWith('post-1', {
      content: 'submitted content',
      image_ids: ['image-2'],
    })
  })

  describe.each([
    { label: 'post', props: { postId: 'post-new' } },
    { label: 'reply target', props: { replyTo: 'reply-new' } },
  ])('when the $label changes', ({ props }) => {
    it.each([true, false])(
      'ignores an old success=%s while a new submission is pending',
      async (success) => {
        const old = Promise.withResolvers<{ success: boolean; error?: string }>()
        const current = Promise.withResolvers<{ success: boolean }>()
        state.addComment.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
        const wrapper = mountCommentForm({ replyTo: 'reply-old' })
        await wrapper.get('.toolbar-media-btn').trigger('click')
        await wrapper.get('.uploader-success-btn').trigger('click')
        await wrapper.get('textarea').setValue('old draft')
        await wrapper.get('form').trigger('submit')

        await wrapper.setProps(props)
        expect(wrapper.get<HTMLTextAreaElement>('textarea').element.disabled).toBe(false)
        wrapper.vm.setContent('new draft')
        await nextTick()
        await wrapper.get('form').trigger('submit')
        expect(state.addComment).toHaveBeenCalledTimes(2)

        old.resolve({ success, error: 'old submission failed' })
        await flushPromises()

        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).not.toHaveBeenCalled()
        expect(state.uploaderClear).not.toHaveBeenCalled()
        expect(wrapper.emitted('submitted')).toBeUndefined()
        expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('new draft')
        expect(wrapper.get<HTMLTextAreaElement>('textarea').element.disabled).toBe(true)
        await wrapper.get('form').trigger('submit')
        expect(state.addComment).toHaveBeenCalledTimes(2)

        current.resolve({ success: true })
        await flushPromises()
        expect(wrapper.emitted('submitted')).toHaveLength(1)
        expect(state.uploaderClear).toHaveBeenCalledTimes(1)
        expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
        expect(wrapper.get<HTMLTextAreaElement>('textarea').element.disabled).toBe(false)
      }
    )
  })

  describe.each(['unmount', 'session change', 'sign out'] as const)('after %s', (end) => {
    it.each([true, false])('ignores a late success=%s', async (success) => {
      const pending = Promise.withResolvers<{ success: boolean; error?: string }>()
      state.addComment.mockReturnValueOnce(pending.promise)
      const wrapper = mountCommentForm()
      await wrapper.get('.toolbar-media-btn').trigger('click')
      await wrapper.get('.uploader-success-btn').trigger('click')
      await wrapper.get('textarea').setValue('old draft')
      await wrapper.get('form').trigger('submit')

      if (end === 'unmount') wrapper.unmount()
      else if (end === 'session change') transitionAuthSessionScope('replacement-fixture')
      else state.authStore.isAuthenticated = false
      pending.resolve({ success, error: 'old submission failed' })
      await flushPromises()

      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(state.uploaderClear).toHaveBeenCalledTimes(end === 'unmount' ? 0 : 1)
      expect(wrapper.emitted('submitted')).toBeUndefined()
    })
  })

  it('clears queued attachments when the authenticated session changes', async () => {
    state.addComment.mockResolvedValue({ success: true })
    const wrapper = mountCommentForm()
    await wrapper.get('.toolbar-media-btn').trigger('click')
    await wrapper.get('.uploader-success-btn').trigger('click')
    await wrapper.get('textarea').setValue('new account comment')

    transitionAuthSessionScope('replacement-fixture')
    await nextTick()
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(state.uploaderClear).toHaveBeenCalledOnce()
    expect(state.addComment).toHaveBeenCalledWith('post-1', {
      content: 'new account comment',
      image_ids: [],
    })
  })

  it('keeps text on account refresh and clears it when the viewer changes', async () => {
    const wrapper = mountCommentForm()
    await wrapper.get('textarea').setValue('Unsent comment')
    transitionAuthSessionScope('viewer-1')
    state.authStore.user = { id: 'viewer-1', username: 'renamed' }
    await nextTick()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Unsent comment')

    transitionAuthSessionScope('viewer-2')
    state.authStore.user = { id: 'viewer-2', username: 'bob' }
    await nextTick()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
    expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(true)
    expect(state.updateBlocker).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ value: false })
    )
  })

  it('discards unconfirmed editor text when the viewer changes', async () => {
    const wrapper = mountCommentForm()
    const editor = wrapper.get<HTMLTextAreaElement>('textarea').element
    editor.dispatchEvent(new Event('compositionstart'))
    editor.value = 'Unconfirmed text'
    state.authStore.user = { id: 'viewer-2', username: 'bob' }
    await nextTick()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
  })

  it('ignores a late account submission after clearing the old editor', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    state.addComment.mockReturnValueOnce(pending.promise)
    const wrapper = mountCommentForm()
    await wrapper.get('textarea').setValue('Old account comment')
    await wrapper.get('form').trigger('submit')

    transitionAuthSessionScope('viewer-2')
    state.authStore.user = { id: 'viewer-2', username: 'bob' }
    await nextTick()
    await wrapper.get('textarea').setValue('New account comment')

    pending.resolve({ success: true })
    await flushPromises()

    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('New account comment')
    expect(state.toastStore.success).not.toHaveBeenCalled()
  })

  it('does not submit or restore a prefilled draft after signing out', async () => {
    const wrapper = mountCommentForm()
    wrapper.vm.setContent('prefilled draft')
    state.authStore.isAuthenticated = false
    await nextTick()
    await wrapper.get('form').trigger('submit')

    expect(state.addComment).not.toHaveBeenCalled()
    state.authStore.isAuthenticated = true
    await nextTick()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
  })
})
