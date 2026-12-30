import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => {
  class MockApiError extends Error {}

  return {
    ApiError: MockApiError,
    routerPush: vi.fn(),
    route: { fullPath: '' },
    addComment: vi.fn(),
    updateBlocker: vi.fn(),
    applyPlainTextSnippet: vi.fn((value: string) => ({
      value: `formatted:${value}`,
      caretStart: 0,
      caretEnd: 0,
    })),
    validateComment: vi.fn((value: string) => ({
      valid: value.trim().length > 0,
    })),
    normalizeCommentText: vi.fn((value: string) => value.trim()),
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
  storeToRefs: <T extends object>(store: T) => toRefs(store),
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

vi.mock('@/utils/security', () => ({
  validateComment: state.validateComment,
  normalizeCommentText: state.normalizeCommentText,
  commentRateLimiter: state.rateLimiter,
}))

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
  default: {
    props: ['modelValue', 'placeholder', 'disabled'],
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
        <button type="button" class="toolbar-bold-btn" @click="$emit('action', 'bold')">bold</button>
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
    state.route.fullPath = '/community/discussions/discussion-1'
    state.addComment.mockReset()
    state.updateBlocker.mockReset()
    state.applyPlainTextSnippet.mockClear()
    state.validateComment.mockClear()
    state.normalizeCommentText.mockClear()
    state.rateLimiter.canProceed.mockReset().mockReturnValue(true)
    state.rateLimiter.getRemainingTime.mockReset().mockReturnValue(0)
    state.rateLimiter.record.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.authStore.user = { id: 'viewer-1', username: 'moderator' }
    state.authStore.isAuthenticated = true
  })

  it('passes the full first character to the composer as the avatar fallback', () => {
    state.authStore.user = { id: 'viewer-1', username: '  👩🏽‍💻dev' }
    const wrapper = mountDiscussionCommentForm()
    expect(wrapper.get('.composer-shell-stub').attributes('avatar-fallback')).toBe('👩🏽‍💻')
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

    expect(state.normalizeCommentText).toHaveBeenCalledWith('hello')
    expect(state.addComment).toHaveBeenCalledWith(
      'discussion-1',
      {
        content: 'hello',
        parent_id: 'comment-root',
      },
      { skipErrorToast: true }
    )
    expect(state.rateLimiter.record).toHaveBeenCalled()
    expect(state.toastStore.success).toHaveBeenCalledWith('comment.submitSuccess')
    expect(wrapper.emitted('submitted')?.[0]?.[0]).toMatchObject({
      id: 'reply-1',
      content: 'hello',
    })
  })

  it('routes guests to login and register from the guest prompt', async () => {
    state.authStore.isAuthenticated = false

    const wrapper = mountDiscussionCommentForm()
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
    wrapper.vm.setContent('guest draft')
    await wrapper.get('form').trigger('submit')
    expect(state.addComment).not.toHaveBeenCalled()
  })

  it.each(['viewer', 'logout', 'discussion', 'parent'] as const)(
    'clears the draft when the %s changes, but preserves it on a profile refresh',
    async (change) => {
      const wrapper = mountDiscussionCommentForm({ parentId: 'parent-1' })
      await wrapper.get('textarea').setValue('previous draft')
      state.authStore.user = { id: 'viewer-1', username: 'updated' }
      await nextTick()
      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('previous draft')

      if (change === 'viewer') state.authStore.user = { id: 'viewer-2', username: 'bob' }
      if (change === 'logout') {
        state.authStore.isAuthenticated = false
        await nextTick()
        state.authStore.isAuthenticated = true
      }
      if (change === 'discussion') await wrapper.setProps({ discussionId: 'discussion-2' })
      if (change === 'parent') await wrapper.setProps({ parentId: 'parent-2' })
      await nextTick()
      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
    }
  )

  it('ignores a previous discussion submission without unlocking the new request', async () => {
    const previous = Promise.withResolvers<{ id: string }>()
    const current = Promise.withResolvers<{ id: string }>()
    state.addComment.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
    const wrapper = mountDiscussionCommentForm()
    const editor = wrapper.get<HTMLTextAreaElement>('textarea')
    await editor.setValue('old draft')
    await wrapper.get('form').trigger('submit')
    const signal = state.addComment.mock.calls[0]?.[2]?.signal as AbortSignal
    await wrapper.setProps({ discussionId: 'discussion-2' })
    expect(signal).toBeUndefined()
    const currentEditor = wrapper.get<HTMLTextAreaElement>('textarea')
    expect(currentEditor.element).not.toBe(editor.element)
    expect(currentEditor.element.disabled).toBe(false)
    await currentEditor.setValue('new draft')
    await wrapper.get('form').trigger('submit')
    previous.resolve({ id: 'old' })
    await flushPromises()
    expect(currentEditor.element.disabled).toBe(true)
    expect(currentEditor.element.value).toBe('new draft')
    expect(state.rateLimiter.record).not.toHaveBeenCalled()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(wrapper.emitted('submitted')).toBeUndefined()

    current.resolve({ id: 'new' })
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.disabled).toBe(false)
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
    expect(state.rateLimiter.record).toHaveBeenCalledOnce()
    expect(wrapper.emitted('submitted')).toEqual([[{ id: 'new' }]])
  })

  it.each(['cancel', 'viewer'] as const)(
    'ignores a late reply failure after %s',
    async (change) => {
      const pending = Promise.withResolvers<void>()
      state.addComment.mockReturnValueOnce(pending.promise)
      const wrapper = mountDiscussionCommentForm({ parentId: 'parent-1' })
      await wrapper.get('textarea').setValue('old reply')
      await wrapper.get('form').trigger('submit')
      const signal = state.addComment.mock.calls[0]?.[2]?.signal as AbortSignal
      if (change === 'cancel') await wrapper.get('.button-stub[type="button"]').trigger('click')
      else state.authStore.user = { id: 'viewer-2', username: 'bob' }
      pending.reject(new state.ApiError('old error'))
      await flushPromises()
      expect(signal).toBeUndefined()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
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
      { skipErrorToast: true }
    )
  })

  it('lets the pending submission finish after unmount without emitting stale feedback', async () => {
    let finish!: (value: unknown) => void
    state.addComment.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const wrapper = mountDiscussionCommentForm()
    await wrapper.find('.textarea-stub').setValue('pending reply')
    await wrapper.find('form').trigger('submit.prevent')
    await flushPromises()

    const signal = state.addComment.mock.calls[0]?.[2]?.signal as AbortSignal
    expect(signal).toBeUndefined()
    wrapper.unmount()
    expect(signal).toBeUndefined()
    finish({ id: 'late-reply', content: 'pending reply' })
    await flushPromises()
    expect(state.toastStore.error).not.toHaveBeenCalled()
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
})
