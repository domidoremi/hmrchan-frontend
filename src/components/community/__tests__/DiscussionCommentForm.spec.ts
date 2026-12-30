import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick, reactive, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { discussionCommentTreeContextKey } from '../discussionCommentTreeContext'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => {
  class MockApiError extends Error {}

  return {
    ApiError: MockApiError,
    routerPush: vi.fn(),
    route: { fullPath: '' },
    addComment: vi.fn(),
    updateBlocker: vi.fn(),
    applyPlainTextSnippet: vi.fn<typeof import('@/utils/plainTextTools').applyPlainTextSnippet>(
      (value) => ({
        value: `formatted:${value}`,
        caretStart: 0,
        caretEnd: 0,
      })
    ),
    validateComment: vi.fn((value: string) => ({
      valid: value.trim().length > 0,
    })),
    rateLimiter: {
      canProceed: vi.fn(() => true),
      getRemainingTime: vi.fn(() => 0),
      record: vi.fn(),
    },
    toastStore: {
      success: vi.fn(),
      error: vi.fn(),
    },
    authStore: {
      user: {
        id: 'viewer-1',
        username: 'moderator',
      },
      isAuthenticated: true,
    },
  }
})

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
    useToastStore: () => state.toastStore,
  }
})

vi.mock('@/api', () => ({
  discussionService: {
    addComment: state.addComment,
  },
  ApiError: state.ApiError,
}))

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

vi.mock('@/utils/security', async (importOriginal) => {
  const security = await importOriginal<typeof import('@/utils/security')>()
  return {
    ...security,
    validateComment: state.validateComment,
    commentRateLimiter: state.rateLimiter,
  }
})

vi.mock('@/components/comment/shared', () => ({
  CommentComposerShell: {
    props: ['title', 'subtitle', 'authenticated'],
    template: `
      <section class="composer-shell-stub">
        <div class="composer-title">{{ title }}</div>
        <div class="composer-subtitle">{{ subtitle }}</div>
        <slot v-if="authenticated" />
        <slot v-else name="guest" />
        <slot name="toolbar" />
        <slot name="footer" />
      </section>
    `,
  },
}))

vi.mock('@/components/ui/Textarea.vue', () => ({
  default: defineComponent({
    props: ['modelValue', 'placeholder', 'disabled'],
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
        <button type="button" class="toolbar-bold-btn" @click="$emit('action', 'bold')">bold</button>
        <button type="button" class="toolbar-mention-btn" @click="$emit('action', 'mention')">mention</button>
      </div>
    `,
  },
}))

import DiscussionCommentForm from '../DiscussionCommentForm.vue'

function mountDiscussionCommentForm(props: Record<string, unknown> = {}) {
  return mount(DiscussionCommentForm, {
    props: {
      discussionId: 'discussion-1',
      ...props,
    },
  })
}

describe('DiscussionCommentForm', () => {
  beforeEach(() => {
    state.routerPush.mockReset()
    state.route.fullPath =
      '/community/discussions/0195fe30-6f9d-7f31-9e6f-c9a5c478a336?from=feed#comments'
    state.addComment.mockReset()
    state.updateBlocker.mockReset()
    state.applyPlainTextSnippet.mockClear()
    state.validateComment.mockClear()
    state.rateLimiter.canProceed.mockReset().mockReturnValue(true)
    state.rateLimiter.getRemainingTime.mockReset().mockReturnValue(0)
    state.rateLimiter.record.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.authStore.user = { id: 'viewer-1', username: 'moderator' }
    state.authStore.isAuthenticated = true
  })

  it('renders reply placeholders and emits the created discussion reply', async () => {
    state.addComment.mockResolvedValue({
      id: 'reply-1',
      content: 'hello',
    })

    const wrapper = mountDiscussionCommentForm({
      parentId: 'comment-root',
      replyToUsername: 'alice',
    })

    expect(wrapper.find('.composer-subtitle').text()).toContain('Reply to @alice')
    expect(wrapper.find('.textarea-stub').attributes('placeholder')).toContain('Reply to @alice')

    await wrapper.find('.textarea-stub').setValue('hello')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()

    expect(state.addComment).toHaveBeenCalledWith(
      'discussion-1',
      { content: 'hello', parent_id: 'comment-root' },
      expect.objectContaining({ signal: expect.any(AbortSignal), skipErrorToast: true })
    )
    expect(state.rateLimiter.record).toHaveBeenCalled()
    expect(state.toastStore.success).toHaveBeenCalledWith('comment.submitSuccess')
    expect(wrapper.emitted('submitted')?.[0]?.[0]).toMatchObject({
      id: 'reply-1',
      content: 'hello',
    })
  })

  it('preserves punctuation and URL text when submitting a discussion comment', async () => {
    const content = "Tom & Jerry's page: https://example.com/a?x=1&y=2"
    state.addComment.mockResolvedValue({ id: 'comment-plain-text', content })

    const wrapper = mountDiscussionCommentForm()
    await wrapper.find('.textarea-stub').setValue(content)
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()

    expect(state.validateComment).toHaveBeenCalledWith(content)
    expect(state.addComment).toHaveBeenCalledWith(
      'discussion-1',
      { content },
      expect.objectContaining({ signal: expect.any(AbortSignal), skipErrorToast: true })
    )
    expect(wrapper.emitted('submitted')?.[0]?.[0]).toMatchObject({
      id: 'comment-plain-text',
      content,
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
        '/community/discussions/0195fe30-6f9d-7f31-9e6f-c9a5c478a336?from=search&returnTo=%2Fauthors#comment-latest'

      const wrapper = mountDiscussionCommentForm()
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

  it('applies toolbar snippets and exposes focus/setContent helpers', async () => {
    const wrapper = mountDiscussionCommentForm()
    const textarea = wrapper.find('.textarea-stub').element as HTMLTextAreaElement
    const focusSpy = vi.spyOn(textarea, 'focus')
    const selectionSpy = vi.spyOn(textarea, 'setSelectionRange')

    await wrapper.find('.textarea-stub').setValue('draft')
    await wrapper.find('.toolbar-bold-btn').trigger('click')
    await flushPromises()
    expect(state.applyPlainTextSnippet).toHaveBeenCalledWith('draft', 'bold', 5, 5)
    expect(textarea.value).toBe('formatted:draft')
    focusSpy.mockClear()
    selectionSpy.mockClear()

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

  describe('toolbar length limits', () => {
    const fullDraft = 'abcdefghijklmnopqrst'.repeat(100)

    it.each([
      {
        label: 'rejects a mention that exceeds a full draft',
        draft: fullDraft,
        start: 2000,
        end: 2000,
        expected: fullDraft,
        caret: 2000,
        rejected: true,
      },
      {
        label: 'allows a mention whose final length is exactly the limit',
        draft: fullDraft.slice(0, 1998),
        start: 1998,
        end: 1998,
        expected: fullDraft.slice(0, 1998) + ' @',
        caret: 2000,
        rejected: false,
      },
      {
        label: 'replaces a selection in a full draft without losing surrounding text',
        draft: fullDraft,
        start: 900,
        end: 904,
        expected: fullDraft.slice(0, 900) + ' @' + fullDraft.slice(904),
        caret: 902,
        rejected: false,
      },
    ])('$label with real helpers', async ({ draft, start, end, expected, caret, rejected }) => {
      const previousSnippet = state.applyPlainTextSnippet.getMockImplementation()
      const previousValidation = state.validateComment.getMockImplementation()
      if (!previousSnippet || !previousValidation) throw new Error('Missing composer mock defaults')
      const { applyPlainTextSnippet } =
        await vi.importActual<typeof import('@/utils/plainTextTools')>('@/utils/plainTextTools')
      const { validateComment } =
        await vi.importActual<typeof import('@/utils/security')>('@/utils/security')
      state.applyPlainTextSnippet.mockImplementation(applyPlainTextSnippet)
      state.validateComment.mockImplementation(validateComment)
      const wrapper = mountDiscussionCommentForm()
      try {
        expect(validateComment(draft)).toEqual({ valid: true })
        const textarea = wrapper.get<HTMLTextAreaElement>('textarea').element
        await wrapper.get('textarea').setValue(draft)
        await flushPromises()
        const submit = wrapper.get<HTMLButtonElement>('button[type="submit"]')
        expect(submit.element.disabled).toBe(false)
        textarea.setSelectionRange(start, end)
        textarea.style.height = '84px'
        const focus = vi.spyOn(textarea, 'focus')
        const selection = vi.spyOn(textarea, 'setSelectionRange')
        const scrollHeight = vi.spyOn(textarea, 'scrollHeight', 'get').mockReturnValue(96)
        try {
          await wrapper.get('.toolbar-mention-btn').trigger('click')
          await flushPromises()

          expect(state.applyPlainTextSnippet).toHaveBeenLastCalledWith(draft, 'mention', start, end)
          expect.soft(textarea.value).toBe(expected)
          expect.soft(textarea.selectionStart).toBe(caret)
          expect.soft(textarea.selectionEnd).toBe(caret)
          expect.soft(submit.element.disabled).toBe(false)
          expect(textarea.value.length).toBeLessThanOrEqual(2000)
          expect
            .soft(state.toastStore.error.mock.calls)
            .toEqual(rejected ? [['comment.validation.tooLong']] : [])
          expect.soft(focus).toHaveBeenCalledTimes(rejected ? 0 : 1)
          expect.soft(selection.mock.calls).toEqual(rejected ? [] : [[caret, caret]])
          expect.soft(scrollHeight).toHaveBeenCalledTimes(rejected ? 0 : 1)
          expect.soft(textarea.style.height).toBe(rejected ? '84px' : '96px')
          expect(state.addComment).not.toHaveBeenCalled()
          expect(state.rateLimiter.record).not.toHaveBeenCalled()
          expect(state.toastStore.success).not.toHaveBeenCalled()
          expect(wrapper.emitted('submitted')).toBeUndefined()
        } finally {
          focus.mockRestore()
          selection.mockRestore()
          scrollHeight.mockRestore()
        }
      } finally {
        wrapper.unmount()
        state.applyPlainTextSnippet.mockImplementation(previousSnippet)
        state.validateComment.mockImplementation(previousValidation)
      }
    })
  })

  it('blocks submissions when rate limited and reports the remaining cooldown', async () => {
    state.rateLimiter.canProceed.mockReturnValue(false)
    state.rateLimiter.getRemainingTime.mockReturnValue(3200)

    const wrapper = mountDiscussionCommentForm()
    await wrapper.find('.textarea-stub').setValue('blocked')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()

    expect(state.addComment).not.toHaveBeenCalled()
    expect(state.toastStore.error).toHaveBeenCalledWith('Rate limited: 4')
  })

  it('surfaces API and generic submission failures on discussion comments', async () => {
    state.addComment.mockRejectedValueOnce(new state.ApiError('add failed'))
    const apiErrorWrapper = mountDiscussionCommentForm()
    await apiErrorWrapper.find('.textarea-stub').setValue('broken')
    await apiErrorWrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledWith('add failed')

    state.addComment.mockRejectedValueOnce(new Error('boom'))
    const genericErrorWrapper = mountDiscussionCommentForm({
      discussionId: 'discussion-2',
    })
    await genericErrorWrapper.find('.textarea-stub').setValue('broken again')
    await genericErrorWrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledWith('comment.error.addFailed')
  })

  it('emits cancel for replies and registers a scoped update blocker id', async () => {
    const wrapper = mountDiscussionCommentForm({
      discussionId: 'discussion-42',
      parentId: 'comment-root',
      replyToUsername: 'alice',
    })

    expect(state.updateBlocker).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'discussion-comment-form:discussion-42:comment-root' }),
      expect.any(Object)
    )

    const buttons = wrapper.findAll('.button-stub')
    await buttons[0]!.trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })

  it('uses root-mode defaults and short-circuits invalid submissions before rate limiting', async () => {
    state.authStore.user = { id: 'viewer-1', username: '   ' }
    const wrapper = mountDiscussionCommentForm({
      discussionId: 'discussion-root',
    })

    expect(wrapper.find('.composer-subtitle').text()).toBe('community.mentionHint')
    expect(wrapper.find('.textarea-stub').attributes('placeholder')).toBe('comment.placeholder')
    expect(state.updateBlocker).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'discussion-comment-form:discussion-root:root' }),
      expect.any(Object)
    )

    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(state.rateLimiter.canProceed).not.toHaveBeenCalled()
    expect(state.addComment).not.toHaveBeenCalled()

    state.addComment.mockResolvedValueOnce({ id: 'top-level-1', content: 'clean' })
    await wrapper.find('.textarea-stub').setValue('clean')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()
    expect(state.addComment).toHaveBeenCalledWith(
      'discussion-root',
      { content: 'clean' },
      expect.objectContaining({ signal: expect.any(AbortSignal), skipErrorToast: true })
    )
  })

  it('blocks submission as soon as a thread closes, even before the editor re-renders', async () => {
    const thread = reactive({ closed: false })
    const wrapper = mount(DiscussionCommentForm, {
      props: { discussionId: 'discussion-1' },
      global: { provide: { [discussionCommentTreeContextKey]: thread } },
    })
    await wrapper.get('textarea').setValue('Pending draft')
    const form = wrapper.get('form')
    thread.closed = true
    await form.trigger('submit')
    expect(state.rateLimiter.canProceed).not.toHaveBeenCalled()
    expect(state.addComment).not.toHaveBeenCalled()
    expect(wrapper.get<HTMLTextAreaElement>('textarea[readonly]').element.value).toBe(
      'Pending draft'
    )
  })

  it('preserves replacement content written while the submitted draft is pending', async () => {
    const pending = Promise.withResolvers<{ id: string; content: string }>()
    state.addComment.mockReturnValueOnce(pending.promise)
    const wrapper = mountDiscussionCommentForm()
    await wrapper.get('textarea').setValue('submitted draft')
    await wrapper.get('form').trigger('submit')
    wrapper.vm.setContent('new draft')

    pending.resolve({ id: 'comment-1', content: 'submitted draft' })
    await flushPromises()

    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('new draft')
    expect(wrapper.emitted('submitted')).toEqual([
      [{ id: 'comment-1', content: 'submitted draft' }],
    ])
    expect(state.rateLimiter.record).toHaveBeenCalledTimes(1)
  })

  describe.each([
    { label: 'discussion', props: { discussionId: 'discussion-new' } },
    { label: 'reply target', props: { parentId: 'parent-new' } },
    { label: 'nested reply target', props: { replyToId: 'child-new' } },
  ])('when the $label changes', ({ props }) => {
    it.each(['resolve', 'reject'] as const)(
      'ignores an old %s without disturbing a new submission',
      async (outcome) => {
        const old = Promise.withResolvers<{ id: string; content: string }>()
        const current = Promise.withResolvers<{ id: string; content: string }>()
        state.addComment.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
        const wrapper = mountDiscussionCommentForm({ parentId: 'parent-old' })
        await wrapper.get('textarea').setValue('old draft')
        await wrapper.get('form').trigger('submit')
        const signal = state.addComment.mock.calls[0]?.[2]?.signal as AbortSignal | undefined

        await wrapper.setProps(props)
        expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
        expect(wrapper.get<HTMLTextAreaElement>('textarea').element.disabled).toBe(false)
        wrapper.vm.setContent('new draft')
        await nextTick()
        await wrapper.get('form').trigger('submit')
        expect(state.addComment).toHaveBeenCalledTimes(2)

        if (outcome === 'resolve') old.resolve({ id: 'old-comment', content: 'old draft' })
        else old.reject(new state.ApiError('Old request failed'))
        await flushPromises()

        expect(signal?.aborted).toBe(true)
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).not.toHaveBeenCalled()
        expect(state.rateLimiter.record).not.toHaveBeenCalled()
        expect(wrapper.emitted('submitted')).toBeUndefined()
        expect(wrapper.get<HTMLTextAreaElement>('textarea').element.disabled).toBe(true)
        expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('new draft')
        await wrapper.get('form').trigger('submit')
        expect(state.addComment).toHaveBeenCalledTimes(2)

        current.resolve({ id: 'current-comment', content: 'new draft' })
        await flushPromises()
        expect(wrapper.emitted('submitted')).toEqual([
          [{ id: 'current-comment', content: 'new draft' }],
        ])
        expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
        expect(wrapper.get<HTMLTextAreaElement>('textarea').element.disabled).toBe(false)
      }
    )
  })

  describe.each(['unmount', 'session change', 'sign out', 'cancel'] as const)('after %s', (end) => {
    it.each(['resolve', 'reject'] as const)('ignores a late %s', async (outcome) => {
      const pending = Promise.withResolvers<{ id: string; content: string }>()
      state.addComment.mockReturnValueOnce(pending.promise)
      const wrapper = mountDiscussionCommentForm({ parentId: 'parent-old' })
      await wrapper.get('textarea').setValue('old draft')
      await wrapper.get('form').trigger('submit')
      const signal = state.addComment.mock.calls[0]?.[2]?.signal as AbortSignal | undefined

      if (end === 'unmount') wrapper.unmount()
      else if (end === 'session change') transitionAuthSessionScope('replacement-fixture')
      else if (end === 'sign out') state.authStore.isAuthenticated = false
      else await wrapper.get('.form-actions button').trigger('click')
      if (outcome === 'resolve') pending.resolve({ id: 'old-comment', content: 'old draft' })
      else pending.reject(new state.ApiError('Old request failed'))
      await flushPromises()

      expect(signal?.aborted).toBe(true)
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(state.rateLimiter.record).not.toHaveBeenCalled()
      expect(wrapper.emitted('submitted')).toBeUndefined()
    })
  })

  it('cancels the old request but keeps text in the mounted editor on a same-user scope change', async () => {
    const pending = Promise.withResolvers<{ id: string; content: string }>()
    state.addComment.mockReturnValueOnce(pending.promise)
    const wrapper = mountDiscussionCommentForm()
    await wrapper.get('textarea').setValue('My comment')
    await wrapper.get('form').trigger('submit')
    const signal = state.addComment.mock.calls[0]?.[2]?.signal as AbortSignal
    transitionAuthSessionScope('viewer-1')
    pending.resolve({ id: 'old', content: 'My comment' })
    await flushPromises()

    expect(signal.aborted).toBe(true)
    expect(wrapper.emitted('submitted')).toBeUndefined()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('My comment')
    expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(false)
  })

  it('keeps text on account refresh and clears it when the viewer changes', async () => {
    const wrapper = mountDiscussionCommentForm()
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
    const wrapper = mountDiscussionCommentForm()
    const editor = wrapper.get<HTMLTextAreaElement>('textarea').element
    editor.dispatchEvent(new Event('compositionstart'))
    editor.value = 'Unconfirmed text'
    state.authStore.user = { id: 'viewer-2', username: 'bob' }
    await nextTick()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
  })

  it('ignores a late account submission after clearing the old editor', async () => {
    const pending = Promise.withResolvers<{ id: string; content: string }>()
    state.addComment.mockReturnValueOnce(pending.promise)
    const wrapper = mountDiscussionCommentForm()
    await wrapper.get('textarea').setValue('Old account reply')
    await wrapper.get('form').trigger('submit')
    const signal = state.addComment.mock.calls[0]?.[2]?.signal as AbortSignal

    transitionAuthSessionScope('viewer-2')
    state.authStore.user = { id: 'viewer-2', username: 'bob' }
    await nextTick()
    await wrapper.get('textarea').setValue('New account reply')

    pending.resolve({ id: 'reply-1', content: 'Old account reply' })
    await flushPromises()

    expect(signal.aborted).toBe(true)
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('New account reply')
    expect(state.rateLimiter.record).not.toHaveBeenCalled()
    expect(state.toastStore.success).not.toHaveBeenCalled()
  })

  it('does not submit or restore a prefilled draft after signing out', async () => {
    const wrapper = mountDiscussionCommentForm()
    wrapper.vm.setContent('prefilled draft')
    state.authStore.isAuthenticated = false
    await nextTick()
    await wrapper.get('form').trigger('submit')

    expect(state.addComment).not.toHaveBeenCalled()
    expect(state.rateLimiter.canProceed).not.toHaveBeenCalled()
    state.authStore.isAuthenticated = true
    await nextTick()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
  })
})
