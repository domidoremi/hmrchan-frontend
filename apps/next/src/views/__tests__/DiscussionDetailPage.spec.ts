import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick, reactive, ref, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiscussionComment } from '@/api/discussionService'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import DiscussionCommentForm from '@/components/community/DiscussionCommentForm.vue'
import DiscussionDetailPage from '../DiscussionDetailPage.vue'

const state = vi.hoisted(() => ({
  pushSpy: vi.fn(),
  backSpy: vi.fn(),
  replaceSpy: vi.fn(),
  fetchDiscussion: vi.fn(),
  getComments: vi.fn(),
  addComment: vi.fn(),
  deleteDiscussion: vi.fn(),
  updateDiscussionLocally: vi.fn(),
  authStore: {
    ensureAuthInitialized: vi.fn().mockResolvedValue(undefined),
    isAuthenticated: true,
    user: {
      id: 'viewer-1',
      is_admin: false,
      roles: [],
    },
  },
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
  discussionStore: {
    currentDiscussion: null as Record<string, unknown> | null,
    source: 'live',
    error: null as string | null,
  },
  route: {
    params: { id: 'discussion-1' },
  },
}))

vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  state.route = reactive(state.route)
  return {
    ...actual,
    useRouter: () => ({
      push: state.pushSpy,
      back: state.backSpy,
      replace: state.replaceSpy,
    }),
    useRoute: () => state.route,
  }
})

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('pinia', () => ({
  storeToRefs: (store: Record<string, unknown>) => toRefs(store),
}))

vi.mock('@/stores', () => {
  state.authStore = reactive(state.authStore)
  state.discussionStore = reactive(state.discussionStore)
  const discussionStore = Object.assign(reactive(state.discussionStore), {
    fetchDiscussion: state.fetchDiscussion,
    updateDiscussionLocally: state.updateDiscussionLocally,
  })
  return {
    useAuthStore: () => state.authStore,
    useToastStore: () => state.toastStore,
    useDiscussionsStore: () => discussionStore,
  }
})

vi.mock('@/api', () => ({
  discussionService: {
    delete: state.deleteDiscussion,
    getComments: state.getComments,
    addComment: state.addComment,
    pin: vi.fn(),
    unpin: vi.fn(),
  },
  ApiError: class MockApiError extends Error {},
}))

vi.mock('@/composables/useUserAvatar', () => ({
  useUserAvatar: () => ({ avatarUrl: ref('/avatar.png') }),
}))

vi.mock('@/utils/avatarPresentation', () => ({
  getAvatarFallbackLabel: vi.fn(() => 'A'),
  resolveAvatarSrc: vi.fn(() => '/avatar.png'),
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: vi.fn(() => 'just now'),
}))

vi.mock('@/components/ui/Button.vue', () => ({
  default: {
    emits: ['click'],
    template:
      '<button type="button" class="button-stub" @click="$emit(\'click\')"><slot /></button>',
  },
}))

vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: { template: '<div class="skeleton-stub" />' },
}))
vi.mock('@/components/ui/Avatar.vue', () => ({
  default: { template: '<img class="avatar-stub" />' },
}))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span class="animated-icon-stub" />' },
}))
vi.mock('@/components/community/DiscussionCommentList.vue', () => ({
  default: {
    props: ['discussionId', 'discussionAuthorId'],
    template:
      '<div class="discussion-comment-list-stub">{{ discussionId }}::{{ discussionAuthorId }}</div>',
  },
}))
vi.mock('@/components/community/ReferencedPostPreview.vue', () => ({
  default: { template: '<div class="referenced-post-preview-stub" />' },
}))
vi.mock('@/components/ui/ConfirmDialog.vue', () => ({
  default: {
    props: ['isOpen', 'loading'],
    emits: ['confirm', 'update:isOpen'],
    template:
      '<button v-if="isOpen" type="button" class="confirm-dialog-confirm-stub" :disabled="loading" @click="$emit(\'confirm\'); $emit(\'update:isOpen\', false)">confirm</button>',
  },
}))

const DiscussionCommentListHarness = defineComponent({
  name: 'DiscussionCommentListHarness',
  template: `
    <section class="discussion-comment-list">
      <form class="discussion-comment-form" @submit.prevent="submitRootSuccess">
        <button type="submit" class="discussion-submit-success">root success</button>
      </form>
      <button type="button" class="discussion-submit-failure" @click="submitReplyFailure">
        reply failure
      </button>
      <button type="button" class="discussion-reply-toggle" @click="startReply">reply</button>
      <form
        v-if="showReplyForm"
        class="discussion-comment-form discussion-comment-form--reply"
        @submit.prevent="submitReplySuccess"
      >
        <button type="submit" class="discussion-reply-success">reply success</button>
      </form>
      <button
        v-if="showReplyForm"
        type="button"
        class="discussion-reply-cancel"
        @click="cancelReply"
      >
        cancel
      </button>
      <div class="discussion-feedback discussion-feedback--success" v-if="successCount > 0">
        success:{{ successCount }}
      </div>
      <div class="discussion-feedback discussion-feedback--error" v-if="errorCount > 0">
        error:{{ errorCount }}
      </div>
      <div class="discussion-thread-state">{{ threadState }}</div>
      <div class="discussion-comment-count">{{ commentCount }}</div>
    </section>
  `,
  setup() {
    const commentCount = ref(1)
    const successCount = ref(0)
    const errorCount = ref(0)
    const showReplyForm = ref(false)
    const threadState = ref('idle')

    function submitRootSuccess() {
      commentCount.value += 1
      successCount.value += 1
      threadState.value = 'prepended'
    }

    function startReply() {
      showReplyForm.value = true
      threadState.value = 'replying'
    }

    function submitReplySuccess() {
      successCount.value += 1
      showReplyForm.value = false
      threadState.value = 'updated'
    }

    function submitReplyFailure() {
      errorCount.value += 1
      threadState.value = 'error'
    }

    function cancelReply() {
      showReplyForm.value = false
      threadState.value = 'cancelled'
    }

    return {
      commentCount,
      successCount,
      errorCount,
      showReplyForm,
      threadState,
      submitRootSuccess,
      startReply,
      submitReplySuccess,
      submitReplyFailure,
      cancelReply,
    }
  },
})

enableAutoUnmount(afterEach)

describe('DiscussionDetailPage', () => {
  beforeEach(() => {
    state.pushSpy.mockReset()
    state.backSpy.mockReset()
    state.replaceSpy.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.discussionStore.currentDiscussion = null
    state.discussionStore.source = 'live'
    state.discussionStore.error = null
    state.route.params.id = 'discussion-1'
    state.authStore.ensureAuthInitialized.mockReset().mockResolvedValue(undefined)
    state.fetchDiscussion.mockReset()
    state.getComments.mockReset()
    state.addComment.mockReset()
    state.deleteDiscussion.mockReset()
    state.updateDiscussionLocally.mockReset()
  })

  it('loads the discussion after session restoration clears private state', async () => {
    let restoreSession!: () => void
    state.authStore.ensureAuthInitialized.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          restoreSession = resolve
        })
    )
    state.fetchDiscussion.mockImplementation(async () => {
      state.discussionStore.currentDiscussion = {
        id: 'discussion-1',
        title: 'Restored discussion',
        content: 'Full content',
        created_at: '2026-04-14T00:00:00Z',
        comments_count: 0,
        view_count: 1,
        tags: [],
        category: 'general',
        author: { id: 'author-1', username: 'alice' },
      }
    })
    const wrapper = mount(DiscussionDetailPage, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    expect(state.fetchDiscussion).not.toHaveBeenCalled()
    state.discussionStore.currentDiscussion = null
    restoreSession()
    await flushPromises()
    expect(state.fetchDiscussion).toHaveBeenCalledTimes(1)
    expect(wrapper.get('.discussion-title').text()).toBe('Restored discussion')
    expect(wrapper.find('.discussion-comment-list-stub').exists()).toBe(true)
    wrapper.unmount()
  })

  it('renders the discussion comment list when the discussion loads successfully', async () => {
    state.fetchDiscussion.mockImplementation(async () => {
      state.discussionStore.currentDiscussion = {
        id: 'discussion-1',
        title: 'Discussion title',
        content: 'Discussion body',
        created_at: '2026-04-14T00:00:00Z',
        updated_at: '2026-04-14T00:00:00Z',
        comments_count: 2,
        view_count: 9,
        tags: [],
        category: 'general',
        is_pinned: false,
        author: {
          id: 'author-1',
          username: 'alice',
          avatar_url: null,
        },
      }
    })

    const wrapper = mount(DiscussionDetailPage, {
      global: {
        stubs: {
          Transition: false,
        },
        mocks: {
          $t: (key: string) => key,
        },
      },
    })
    await flushPromises()

    expect(state.fetchDiscussion).toHaveBeenCalledWith('discussion-1', expect.any(Object))
    expect(wrapper.find('.discussion-comment-list-stub').exists()).toBe(true)
    expect(wrapper.text()).toContain('Discussion title')
  })

  it('shows the missing discussion message only once', async () => {
    state.fetchDiscussion.mockImplementationOnce(async () => {
      state.discussionStore.error = 'common.notFound'
    })
    const wrapper = mount(DiscussionDetailPage, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()

    const indicator = wrapper.get('.state-indicator--not-found')
    expect(indicator.text()).toBe('common.notFound')
    expect(indicator.attributes('tabindex')).toBe('-1')
  })

  it('keeps the description and retry action for a discussion load failure', async () => {
    state.fetchDiscussion.mockImplementation(async () => {
      state.discussionStore.error = 'community.error.fetchFailed'
    })
    const wrapper = mount(DiscussionDetailPage, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()

    const indicator = wrapper.get('.state-indicator--error')
    expect(indicator.get('.state-indicator__description').text()).toBe(
      'community.error.fetchFailed'
    )
    expect(indicator.get('button').text()).toBe('common.retry')
  })

  async function startFocusedRetry() {
    const retry = Promise.withResolvers<void>()
    state.fetchDiscussion
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(retry.promise)
    const wrapper = mount(DiscussionDetailPage, {
      attachTo: document.body,
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()

    const retryButton = wrapper.get<HTMLButtonElement>('.state-indicator button')
    expect(document.activeElement).not.toBe(retryButton.element)
    retryButton.element.focus()
    await retryButton.trigger('click')
    await nextTick()
    expect(document.activeElement).toBe(wrapper.get('.discussion-skeleton').element)
    return { retry, wrapper }
  }

  it('moves retry focus through the skeleton to the loaded discussion title', async () => {
    const { retry, wrapper } = await startFocusedRetry()
    state.discussionStore.currentDiscussion = {
      id: 'discussion-1',
      title: 'Recovered discussion',
      content: 'Discussion body',
      created_at: '2026-04-14T00:00:00Z',
      comments_count: 0,
      view_count: 1,
      tags: [],
      category: 'general',
      author: { id: 'author-1', username: 'alice' },
    }
    retry.resolve()
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('.discussion-title').element)
    expect(wrapper.get('.discussion-title').text()).toBe('Recovered discussion')
  })

  it('returns focus to the new retry button after another failure', async () => {
    const { retry, wrapper } = await startFocusedRetry()
    retry.reject(new Error('still offline'))
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('.state-indicator button').element)
  })

  it('does not reclaim focus after it moves during a retry', async () => {
    const { retry, wrapper } = await startFocusedRetry()
    const other = wrapper.get<HTMLButtonElement>('.back-btn').element
    other.focus()
    retry.reject(new Error('still offline'))
    await flushPromises()
    expect(document.activeElement).toBe(other)
    expect(wrapper.find('.state-indicator button').exists()).toBe(true)
  })

  it('does not start a retry if session restoration finishes after unmount', async () => {
    state.fetchDiscussion.mockRejectedValueOnce(new Error('offline'))
    const wrapper = mount(DiscussionDetailPage, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()

    const session = Promise.withResolvers<void>()
    state.authStore.ensureAuthInitialized.mockReturnValueOnce(session.promise)
    await wrapper.get('.state-indicator button').trigger('click')
    expect(wrapper.find('.discussion-skeleton').exists()).toBe(true)
    wrapper.unmount()
    session.resolve()
    await flushPromises()

    expect(state.fetchDiscussion).toHaveBeenCalledTimes(1)
  })

  it('cancels the pending retry on navigation and keeps the next request active', async () => {
    const retry = Promise.withResolvers<void>()
    const next = Promise.withResolvers<void>()
    state.fetchDiscussion
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(retry.promise)
      .mockReturnValueOnce(next.promise)
    const wrapper = mount(DiscussionDetailPage, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    await wrapper.get('.state-indicator button').trigger('click')
    await flushPromises()
    expect(state.fetchDiscussion).toHaveBeenNthCalledWith(2, 'discussion-1', {
      signal: expect.any(AbortSignal),
    })
    const signal = state.fetchDiscussion.mock.calls[1]?.[1]?.signal as AbortSignal | undefined
    expect(signal?.aborted).toBe(false)

    state.route.params.id = 'discussion-2'
    await flushPromises()
    expect(signal?.aborted).toBe(true)
    expect(state.fetchDiscussion).toHaveBeenLastCalledWith('discussion-2', expect.any(Object))
    retry.reject(new Error('late error'))
    await flushPromises()
    expect(wrapper.find('.state-indicator').exists()).toBe(false)
    expect(wrapper.find('.discussion-skeleton').exists()).toBe(true)
    next.resolve()
    await flushPromises()
    expect(wrapper.find('.discussion-skeleton').exists()).toBe(false)
  })

  async function mountWithPendingComment() {
    const { default: DiscussionCommentList } = await vi.importActual<
      typeof import('@/components/community/DiscussionCommentList.vue')
    >('@/components/community/DiscussionCommentList.vue')
    const pendingSubmission = Promise.withResolvers<DiscussionComment>()
    const nextDiscussion = Promise.withResolvers<void>()
    const makeComment = (discussionId: string): DiscussionComment => ({
      id: `${discussionId}-comment`,
      discussion_id: discussionId,
      content: `Comment for ${discussionId}`,
      created_at: '2026-04-14T00:00:00Z',
      user: { id: 'comment-author', username: 'alice' },
      like_count: 0,
      reply_count: 0,
    })
    state.addComment.mockReturnValueOnce(pendingSubmission.promise)
    state.getComments.mockImplementation(async (id: string) => ({
      items: [makeComment(id)],
      has_more: false,
      next_cursor: null,
    }))
    state.fetchDiscussion.mockImplementation(async (id: string) => {
      if (id === 'discussion-2') await nextDiscussion.promise
      state.discussionStore.currentDiscussion = {
        id,
        title: `Title for ${id}`,
        content: 'Discussion body',
        created_at: '2026-04-14T00:00:00Z',
        comments_count: 1,
        view_count: 1,
        tags: [],
        category: 'general',
        author: { id: 'author-1', username: 'alice' },
      }
    })
    const wrapper = mount(DiscussionDetailPage, {
      global: {
        stubs: {
          DiscussionCommentList,
          DiscussionCommentCard: {
            props: ['comment'],
            template: '<article class="discussion-comment-row">{{ comment.content }}</article>',
          },
        },
        mocks: { $t: (key: string) => key },
      },
    })
    await flushPromises()

    const previousList = wrapper.getComponent(DiscussionCommentList)
    const previousComposer = previousList.getComponent(DiscussionCommentForm)
    await previousComposer.get('textarea').setValue('Pending comment for discussion-1')
    await previousComposer.get('form').trigger('submit')
    expect(state.addComment).toHaveBeenCalledExactlyOnceWith(
      'discussion-1',
      { content: 'Pending comment for discussion-1' },
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )
    const signal = state.addComment.mock.calls[0]?.[2]?.signal as AbortSignal | undefined
    expect(signal?.aborted).toBe(false)
    expect(previousComposer.get<HTMLTextAreaElement>('textarea').element.disabled).toBe(true)
    return {
      wrapper,
      DiscussionCommentList,
      previousList,
      previousComposer,
      pendingSubmission,
      nextDiscussion,
      makeComment,
      signal,
    }
  }

  it('cancels the pending composer but keeps existing comments when a discussion closes', async () => {
    const { wrapper, pendingSubmission, makeComment, signal } = await mountWithPendingComment()
    state.discussionStore.currentDiscussion = {
      ...state.discussionStore.currentDiscussion,
      is_closed: true,
    }
    await nextTick()
    expect(signal?.aborted).toBe(true)
    expect(wrapper.findComponent(DiscussionCommentForm).exists()).toBe(false)
    expect(wrapper.text()).toContain('journal.community.closed')
    pendingSubmission.resolve({ ...makeComment('discussion-1'), id: 'late' })
    await flushPromises()
    expect(wrapper.findAll('.discussion-comment-row').map((row) => row.text())).toEqual([
      'Comment for discussion-1',
    ])
    expect(state.getComments).toHaveBeenCalledTimes(1)
    expect(state.toastStore.success).not.toHaveBeenCalled()
  })

  it('replaces the comment list and composer before a previous discussion submission settles', async () => {
    const {
      wrapper,
      DiscussionCommentList,
      previousList,
      previousComposer,
      pendingSubmission,
      nextDiscussion,
      makeComment,
      signal,
    } = await mountWithPendingComment()

    state.route.params.id = 'discussion-2'
    await flushPromises()
    expect(signal?.aborted).toBe(true)
    expect(state.fetchDiscussion).toHaveBeenLastCalledWith('discussion-2', expect.any(Object))
    expect(wrapper.find('.discussion-comments').exists()).toBe(false)
    nextDiscussion.resolve()
    await flushPromises()
    expect(wrapper.get('.discussion-title').text()).toBe('Title for discussion-2')
    const currentList = wrapper.getComponent(DiscussionCommentList)
    const currentComposer = currentList.getComponent(DiscussionCommentForm)
    expect.soft(currentList.vm.$.uid).not.toBe(previousList.vm.$.uid)
    expect.soft(currentComposer.vm.$.uid).not.toBe(previousComposer.vm.$.uid)
    expect.soft(previousList.vm.$.isUnmounted).toBe(true)
    expect.soft(previousComposer.vm.$.isUnmounted).toBe(true)
    expect.soft(currentComposer.get<HTMLTextAreaElement>('textarea').element.disabled).toBe(false)

    pendingSubmission.resolve({
      ...makeComment('discussion-1'),
      id: 'late-comment-from-discussion-1',
      content: 'Pending comment for discussion-1',
    })
    await flushPromises()

    expect(wrapper.findAll('.discussion-comment-row').map((comment) => comment.text())).toEqual([
      'Comment for discussion-2',
    ])
  })

  describe('deleting a discussion', () => {
    beforeEach(() => {
      state.fetchDiscussion.mockImplementation(async (id: string) => {
        state.discussionStore.currentDiscussion = {
          id: id.toLowerCase(),
          title: `Title for ${id}`,
          content: 'Discussion body',
          created_at: '2026-04-14T00:00:00Z',
          comments_count: 1,
          view_count: 1,
          tags: [],
          category: 'general',
          author: { id: 'viewer-1', username: 'alice' },
        }
      })
    })

    function mountDetail() {
      return mount(DiscussionDetailPage, {
        global: { mocks: { $t: (key: string) => key } },
      })
    }

    it('keeps the confirmation closed during deletion and allows retry after failure', async () => {
      const pendingDeletion = Promise.withResolvers<void>()
      state.deleteDiscussion
        .mockReturnValueOnce(pendingDeletion.promise)
        .mockResolvedValueOnce(undefined)
      const wrapper = mountDetail()
      await flushPromises()

      await wrapper.get('.action-danger').trigger('click')
      await wrapper.get('.confirm-dialog-confirm-stub').trigger('click')

      expect(wrapper.get<HTMLButtonElement>('.action-danger').element.disabled).toBe(true)
      expect(wrapper.find('.confirm-dialog-confirm-stub').exists()).toBe(false)
      await wrapper.get('.action-danger').trigger('click')
      expect(wrapper.find('.confirm-dialog-confirm-stub').exists()).toBe(false)
      expect(state.deleteDiscussion).toHaveBeenCalledExactlyOnceWith('discussion-1')

      pendingDeletion.reject(new Error('Deletion failed'))
      await flushPromises()

      expect(wrapper.get<HTMLButtonElement>('.action-danger').element.disabled).toBe(false)
      expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
      expect(state.replaceSpy).not.toHaveBeenCalled()
      await wrapper.get('.action-danger').trigger('click')
      await wrapper.get('.confirm-dialog-confirm-stub').trigger('click')
      await flushPromises()

      expect(state.deleteDiscussion).toHaveBeenCalledTimes(2)
      expect(state.deleteDiscussion).toHaveBeenLastCalledWith('discussion-1')
      expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('community.deleteSuccess')
      expect(state.replaceSpy).toHaveBeenCalledExactlyOnceWith('/community')
    })

    it.each(['success', 'failure'] as const)(
      'handles the current deletion result (%s)',
      async (outcome) => {
        if (outcome === 'success') state.deleteDiscussion.mockResolvedValueOnce(undefined)
        else state.deleteDiscussion.mockRejectedValueOnce(new Error('Deletion failed'))
        const wrapper = mountDetail()
        await flushPromises()

        await wrapper.get('.action-danger').trigger('click')
        await wrapper.get('.confirm-dialog-confirm-stub').trigger('click')
        await flushPromises()

        expect(state.deleteDiscussion).toHaveBeenCalledExactlyOnceWith('discussion-1')
        const succeeded = outcome === 'success'
        expect(state.replaceSpy.mock.calls).toEqual(succeeded ? [['/community']] : [])
        expect(state.toastStore.success.mock.calls).toEqual(
          succeeded ? [['community.deleteSuccess']] : []
        )
        expect(state.toastStore.error.mock.calls).toEqual(succeeded ? [] : [['common.error']])
      }
    )

    it('handles a deletion when the route uses an uppercase UUID', async () => {
      const id = '01941ae0-1b8f-7000-8000-00000000000a'
      state.route.params.id = id.toUpperCase()
      state.deleteDiscussion.mockResolvedValueOnce(undefined)
      const wrapper = mountDetail()
      await flushPromises()

      await wrapper.get('.action-danger').trigger('click')
      await wrapper.get('.confirm-dialog-confirm-stub').trigger('click')
      await flushPromises()

      expect(state.deleteDiscussion).toHaveBeenCalledExactlyOnceWith(id)
      expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('community.deleteSuccess')
      expect(state.replaceSpy).toHaveBeenCalledExactlyOnceWith('/community')
    })

    it('closes the confirmation when navigation changes the discussion', async () => {
      const wrapper = mountDetail()
      await flushPromises()

      await wrapper.get('.action-danger').trigger('click')
      expect(wrapper.find('.confirm-dialog-confirm-stub').exists()).toBe(true)

      state.route.params.id = 'discussion-2'
      await flushPromises()

      expect(wrapper.get('.discussion-title').text()).toBe('Title for discussion-2')
      expect(wrapper.find('.confirm-dialog-confirm-stub').exists()).toBe(false)
      expect(state.deleteDiscussion).not.toHaveBeenCalled()
    })

    it.each(
      (['navigation', 'return navigation', 'session reset', 'unmount'] as const).flatMap((change) =>
        (['success', 'failure'] as const).map((outcome) => ({ change, outcome }))
      )
    )('ignores an old deletion result after $change ($outcome)', async ({ change, outcome }) => {
      const pendingDeletion = Promise.withResolvers<void>()
      state.deleteDiscussion.mockReturnValueOnce(pendingDeletion.promise)
      const wrapper = mountDetail()
      await flushPromises()

      await wrapper.get('.action-danger').trigger('click')
      await wrapper.get('.confirm-dialog-confirm-stub').trigger('click')
      expect(state.deleteDiscussion).toHaveBeenCalledWith('discussion-1')

      let currentTitle = ''
      if (change === 'unmount') wrapper.unmount()
      else {
        if (change === 'session reset') resetPrivateSessionState()
        else state.route.params.id = 'discussion-2'
        await flushPromises()
        if (change === 'return navigation') {
          state.route.params.id = 'discussion-1'
          await flushPromises()
        }
        currentTitle = wrapper.get('.discussion-title').text()
      }
      const expectedDiscussionTitle =
        change === 'navigation'
          ? 'Title for discussion-2'
          : change === 'return navigation' || change === 'session reset'
            ? 'Title for discussion-1'
            : ''
      expect(currentTitle).toBe(expectedDiscussionTitle)
      if (outcome === 'success') pendingDeletion.resolve()
      else pendingDeletion.reject(new Error('Deletion failed'))
      await flushPromises()

      expect(state.replaceSpy).not.toHaveBeenCalled()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    })

    it('keeps a new deletion pending when an earlier deletion settles', async () => {
      const previousDeletion = Promise.withResolvers<void>()
      const currentDeletion = Promise.withResolvers<void>()
      state.deleteDiscussion
        .mockReturnValueOnce(previousDeletion.promise)
        .mockReturnValueOnce(currentDeletion.promise)
      const wrapper = mountDetail()
      await flushPromises()
      await wrapper.get('.action-danger').trigger('click')
      await wrapper.get('.confirm-dialog-confirm-stub').trigger('click')

      state.route.params.id = 'discussion-2'
      await flushPromises()
      await wrapper.get('.action-danger').trigger('click')
      await wrapper.get('.confirm-dialog-confirm-stub').trigger('click')
      expect(state.deleteDiscussion).toHaveBeenNthCalledWith(2, 'discussion-2')

      previousDeletion.resolve()
      await flushPromises()
      expect(state.replaceSpy).not.toHaveBeenCalled()
      expect(wrapper.get<HTMLButtonElement>('.action-danger').element.disabled).toBe(true)
      await wrapper.get('.action-danger').trigger('click')
      expect(wrapper.find('.confirm-dialog-confirm-stub').exists()).toBe(false)
      expect(state.deleteDiscussion).toHaveBeenCalledTimes(2)

      currentDeletion.resolve()
      await flushPromises()
      expect(state.replaceSpy).toHaveBeenCalledExactlyOnceWith('/community')
      expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('community.deleteSuccess')
    })
  })

  it('keeps discussion comment submit and reply thread updates stable on the detail page', async () => {
    const errorHandler = vi.fn()
    state.fetchDiscussion.mockImplementation(async () => {
      state.discussionStore.currentDiscussion = {
        id: 'discussion-1',
        title: 'Discussion title',
        content: 'Discussion body',
        created_at: '2026-04-14T00:00:00Z',
        updated_at: '2026-04-14T00:00:00Z',
        comments_count: 2,
        view_count: 9,
        tags: [],
        category: 'general',
        is_pinned: false,
        author: {
          id: 'author-1',
          username: 'alice',
          avatar_url: null,
        },
      }
    })

    const wrapper = mount(DiscussionDetailPage, {
      global: {
        config: {
          errorHandler,
        },
        stubs: {
          Transition: false,
          DiscussionCommentList: DiscussionCommentListHarness,
        },
        mocks: {
          $t: (key: string) => key,
        },
      },
    })
    await flushPromises()

    expect(wrapper.find('.discussion-comment-form').exists()).toBe(true)

    await wrapper.get('.discussion-comment-form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('.discussion-feedback--success').text()).toContain('1')
    expect(wrapper.find('.discussion-comment-count').text()).toContain('2')
    expect(wrapper.find('.discussion-thread-state').text()).toContain('prepended')

    await wrapper.get('.discussion-reply-toggle').trigger('click')
    expect(wrapper.find('.discussion-comment-form--reply').exists()).toBe(true)

    await wrapper.get('.discussion-comment-form--reply').trigger('submit')
    await flushPromises()

    expect(wrapper.find('.discussion-comment-form--reply').exists()).toBe(false)
    expect(wrapper.find('.discussion-thread-state').text()).toContain('updated')
    expect(wrapper.find('.discussion-feedback--success').text()).toContain('2')

    await wrapper.get('.discussion-reply-toggle').trigger('click')
    expect(wrapper.find('.discussion-comment-form--reply').exists()).toBe(true)

    await wrapper.get('.discussion-reply-cancel').trigger('click')
    await flushPromises()

    expect(wrapper.find('.discussion-comment-form--reply').exists()).toBe(false)
    expect(wrapper.find('.discussion-thread-state').text()).toContain('cancelled')
    expect(errorHandler).not.toHaveBeenCalled()
  })

  it('surfaces only the discussion comment error state when a reply submission fails', async () => {
    const errorHandler = vi.fn()
    state.fetchDiscussion.mockImplementation(async () => {
      state.discussionStore.currentDiscussion = {
        id: 'discussion-1',
        title: 'Discussion title',
        content: 'Discussion body',
        created_at: '2026-04-14T00:00:00Z',
        updated_at: '2026-04-14T00:00:00Z',
        comments_count: 2,
        view_count: 9,
        tags: [],
        category: 'general',
        is_pinned: false,
        author: {
          id: 'author-1',
          username: 'alice',
          avatar_url: null,
        },
      }
    })

    const wrapper = mount(DiscussionDetailPage, {
      global: {
        config: {
          errorHandler,
        },
        stubs: {
          Transition: false,
          DiscussionCommentList: DiscussionCommentListHarness,
        },
        mocks: {
          $t: (key: string) => key,
        },
      },
    })
    await flushPromises()

    await wrapper.get('.discussion-submit-failure').trigger('click')
    await flushPromises()

    expect(wrapper.find('.discussion-feedback--error').text()).toContain('1')
    expect(wrapper.find('.discussion-feedback--success').exists()).toBe(false)
    expect(wrapper.find('.discussion-thread-state').text()).toContain('error')
    expect(errorHandler).not.toHaveBeenCalled()
  })
})
