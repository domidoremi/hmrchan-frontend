import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, reactive, ref, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, discussionService } from '@/api'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import DiscussionDetailPage from '../DiscussionDetailPage.vue'

enableAutoUnmount(afterEach)

const i18nLocale = ref('en')
let i18nMessages: Record<string, Record<string, string>> = {}

function translate(key: string) {
  return i18nMessages[i18nLocale.value]?.[key] ?? key
}

const state = vi.hoisted(() => ({
  pushSpy: vi.fn(),
  backSpy: vi.fn(),
  replaceSpy: vi.fn(),
  fetchDiscussion: vi.fn(),
  deleteDiscussion: vi.fn(),
  invalidateDeletedDiscussion: vi.fn(),
  updateDiscussionLocally: vi.fn(),
  authStore: {
    ensureAuthInitialized: vi.fn().mockResolvedValue(undefined),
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
    discussionError: null as string | null,
  },
  route: {
    params: { id: 'discussion-1' },
  },
}))

vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  return {
    ...actual,
    useRouter: () => ({
      push: state.pushSpy,
      back: state.backSpy,
      replace: state.replaceSpy,
      beforeResolve: () => () => {},
    }),
    useRoute: () => state.route,
  }
})

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: translate,
    locale: i18nLocale,
  }),
}))

vi.mock('pinia', () => ({
  storeToRefs: (store: Record<string, unknown>) => toRefs(store),
}))

vi.mock('@/stores', () => {
  state.authStore = reactive(state.authStore)
  state.route = reactive(state.route)
  state.discussionStore = reactive(state.discussionStore)
  const discussionStore = Object.assign(reactive(state.discussionStore), {
    fetchDiscussion: state.fetchDiscussion,
    invalidateDeletedDiscussion: state.invalidateDeletedDiscussion,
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
    pin: vi.fn(),
    unpin: vi.fn(),
  },
  ApiError: class MockApiError extends Error {},
}))

vi.mock('@/api/verificationBridge', () => ({
  isVerificationCancelledError: (error: unknown) => error === 'cancelled',
}))

vi.mock('@/utils/avatarPresentation', () => ({
  getAvatarFallbackLabel: vi.fn(() => 'A'),
  resolveAvatarSrc: vi.fn(() => '/avatar.png'),
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: vi.fn(() => 'just now'),
}))

vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: {
    props: ['description', 'variant'],
    emits: ['action'],
    template:
      '<div class="state-indicator-stub"><h2 v-if="variant === \'not-found\'">{{ $t(\'common.notFound\') }}</h2>{{ description }}<button type="button" class="retry-discussion" @click="$emit(\'action\')">Retry</button></div>',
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

describe('DiscussionDetailPage', () => {
  beforeEach(() => {
    i18nLocale.value = 'en'
    i18nMessages = {}
    state.pushSpy.mockReset()
    state.backSpy.mockReset()
    state.replaceSpy.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.discussionStore.currentDiscussion = null
    state.discussionStore.source = 'live'
    state.discussionStore.error = null
    state.discussionStore.discussionError = null
    state.authStore.ensureAuthInitialized.mockReset().mockResolvedValue(undefined)
    state.fetchDiscussion.mockReset()
    state.invalidateDeletedDiscussion.mockReset()
    state.updateDiscussionLocally.mockReset()
    vi.mocked(discussionService.delete).mockReset().mockResolvedValue(undefined)
    state.route.params.id = 'discussion-1'
    state.authStore.user.id = 'viewer-1'
  })

  describe('back navigation', () => {
    beforeEach(() => {
      vi.spyOn(window.history, 'length', 'get').mockReturnValue(2)
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('opens the community when the first entry only has forward history', async () => {
      vi.spyOn(window.history, 'state', 'get').mockReturnValue({ back: null, forward: '/explore' })
      const wrapper = await renderFailedDiscussion()

      await wrapper.get('.back-btn').trigger('click')

      expect(state.pushSpy).toHaveBeenCalledWith('/community')
      expect(state.backSpy).not.toHaveBeenCalled()
    })

    it('returns to the previous in-app entry instead of opening a new list', async () => {
      vi.spyOn(window.history, 'state', 'get').mockReturnValue({
        back: '/community?category=general',
      })
      const wrapper = await renderFailedDiscussion()

      await wrapper.get('.back-btn').trigger('click')

      expect(state.backSpy).toHaveBeenCalledTimes(1)
      expect(state.pushSpy).not.toHaveBeenCalled()
    })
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

  it('unmounts the previous comment list while the next discussion loads', async () => {
    const first = {
      id: 'discussion-1',
      title: 'First discussion',
      tags: [],
      author: { id: 'author-1', username: 'alice' },
    }
    state.discussionStore.currentDiscussion = first
    const wrapper = mount(DiscussionDetailPage, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    expect(wrapper.get('.discussion-comment-list-stub').text()).toBe('discussion-1::author-1')

    const next = Promise.withResolvers<void>()
    state.fetchDiscussion.mockImplementationOnce(async () => {
      await next.promise
      state.discussionStore.currentDiscussion = {
        ...first,
        id: 'discussion-2',
        title: 'Second discussion',
        author: { id: 'author-2', username: 'bob' },
      }
    })
    state.route.params.id = 'discussion-2'
    await flushPromises()
    expect(wrapper.find('.discussion-skeleton').exists()).toBe(true)
    expect(wrapper.find('.discussion-comment-list-stub').exists()).toBe(false)

    next.resolve()
    await flushPromises()
    expect(wrapper.get('.discussion-title').text()).toBe('Second discussion')
    expect(wrapper.get('.discussion-comment-list-stub').text()).toBe('discussion-2::author-2')
  })

  it('surfaces the state indicator when the discussion fetch leaves an error state', async () => {
    state.fetchDiscussion.mockImplementation(async () => {
      state.discussionStore.error = 'community.error.loadFailed'
      state.discussionStore.discussionError = 'community.error.loadFailed'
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
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(true)
  })

  it.each([
    {
      name: 'store not-found errors',
      load: async () => {
        state.discussionStore.discussionError = 'common.notFound'
      },
      variant: 'not-found',
      initialMessage: 'Discussion not found',
      localizedMessage: 'ディスカッションが見つかりません',
    },
    {
      name: 'store generic errors',
      load: async () => {
        state.discussionStore.discussionError = 'community.error.fetchFailed'
      },
      variant: 'error',
      initialMessage: 'Unable to load discussion',
      localizedMessage: 'ディスカッションを読み込めませんでした',
    },
    {
      name: 'thrown generic errors',
      load: async () => {
        throw new Error('Discussion request failed')
      },
      variant: 'error',
      initialMessage: 'Something went wrong',
      localizedMessage: 'エラーが発生しました',
    },
    {
      name: 'API errors',
      load: async () => {
        throw new ApiError('Discussion backend message', 500)
      },
      variant: 'error',
      initialMessage: 'Discussion backend message',
      localizedMessage: 'Discussion backend message',
    },
  ])(
    'handles locale changes for $name without refetching',
    async ({ load, variant, initialMessage, localizedMessage }) => {
      i18nMessages = {
        en: {
          'common.notFound': 'Discussion not found',
          'community.error.fetchFailed': 'Unable to load discussion',
          'common.error': 'Something went wrong',
        },
        ja: {
          'common.notFound': 'ディスカッションが見つかりません',
          'community.error.fetchFailed': 'ディスカッションを読み込めませんでした',
          'common.error': 'エラーが発生しました',
        },
      }
      state.fetchDiscussion.mockImplementationOnce(load)
      const wrapper = mount(DiscussionDetailPage, { global: { mocks: { $t: translate } } })
      await flushPromises()

      expect(wrapper.getComponent({ name: 'StateIndicator' }).props()).toMatchObject({
        variant,
        description: variant === 'not-found' ? '' : initialMessage,
      })
      expect(wrapper.getComponent({ name: 'StateIndicator' }).text()).toContain(initialMessage)
      expect(state.fetchDiscussion).toHaveBeenCalledTimes(1)
      expect(state.authStore.ensureAuthInitialized).toHaveBeenCalledTimes(1)

      i18nLocale.value = 'ja'
      await flushPromises()

      expect(wrapper.getComponent({ name: 'StateIndicator' }).props()).toMatchObject({
        variant,
        description: variant === 'not-found' ? '' : localizedMessage,
      })
      expect(wrapper.getComponent({ name: 'StateIndicator' }).text()).toContain(localizedMessage)
      expect(state.fetchDiscussion).toHaveBeenCalledTimes(1)
      expect(state.authStore.ensureAuthInitialized).toHaveBeenCalledTimes(1)
    }
  )

  it('keeps a loaded discussion visible when the community list fails before detail persistence finishes', async () => {
    const persistence = Promise.withResolvers<void>()
    state.fetchDiscussion.mockImplementationOnce(async () => {
      state.discussionStore.currentDiscussion = {
        id: 'discussion-1',
        title: 'Loaded discussion',
        tags: [],
        author: { id: 'author-1', username: 'alice' },
      }
      await persistence.promise
    })
    const wrapper = mount(DiscussionDetailPage, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()

    state.discussionStore.error = 'community.error.fetchFailed'
    persistence.resolve()
    await flushPromises()

    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    expect(wrapper.get('.discussion-title').text()).toBe('Loaded discussion')
    expect(wrapper.find('.discussion-comment-list-stub').exists()).toBe(true)
  })

  it('keeps a missing discussion error visible when the community list switches to fallback data', async () => {
    state.fetchDiscussion.mockImplementationOnce(async () => {
      state.discussionStore.error = 'common.notFound'
      state.discussionStore.discussionError = 'common.notFound'
    })
    const wrapper = mount(DiscussionDetailPage, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()

    state.discussionStore.error = null
    state.discussionStore.source = 'fallback'
    await flushPromises()

    const indicator = wrapper.getComponent({ name: 'StateIndicator' })
    expect(indicator.props()).toMatchObject({
      description: '',
      variant: 'not-found',
    })
    expect(indicator.text()).toContain('common.notFound')
  })

  async function renderFailedDiscussion(attach = false) {
    state.fetchDiscussion.mockImplementationOnce(async () => {
      state.discussionStore.error = 'community.error.loadFailed'
      state.discussionStore.discussionError = 'community.error.loadFailed'
    })
    const wrapper = mount(DiscussionDetailPage, {
      ...(attach ? { attachTo: document.body } : {}),
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    return wrapper
  }

  it('retries the current discussion with a cancellable request', async () => {
    const wrapper = await renderFailedDiscussion()
    state.fetchDiscussion.mockImplementationOnce(async () => {
      state.discussionStore.error = null
      state.discussionStore.discussionError = null
    })
    await wrapper.get('.retry-discussion').trigger('click')
    await flushPromises()
    expect(state.fetchDiscussion).toHaveBeenLastCalledWith('discussion-1', {
      signal: expect.any(AbortSignal),
    })
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    expect(wrapper.find('.discussion-skeleton').exists()).toBe(false)
  })

  it.each(['success', 'failure', 'focus moved'] as const)(
    'preserves retry focus ownership through loading: %s',
    async (outcome) => {
      const wrapper = await renderFailedDiscussion(true)
      const pending = Promise.withResolvers<void>()
      state.fetchDiscussion.mockReturnValueOnce(pending.promise)
      wrapper.get<HTMLButtonElement>('.retry-discussion').element.focus()
      await wrapper.get('.retry-discussion').trigger('click')
      await flushPromises()
      expect(document.activeElement).toBe(wrapper.get('.discussion-skeleton').element)

      const back = wrapper.get<HTMLButtonElement>('.back-btn')
      if (outcome === 'focus moved') back.element.focus()
      if (outcome === 'failure') pending.reject(new Error('Retry failed'))
      else {
        state.discussionStore.error = null
        state.discussionStore.discussionError = null
        state.discussionStore.currentDiscussion = {
          id: 'discussion-1',
          title: 'Recovered discussion',
          content: 'Recovered content',
          created_at: '2026-04-14T00:00:00Z',
          comments_count: 0,
          view_count: 1,
          tags: [],
          category: 'general',
          author: { id: 'author-1', username: 'alice' },
        }
        pending.resolve()
      }
      await flushPromises()

      const target =
        outcome === 'failure'
          ? wrapper.get('.retry-discussion').element
          : outcome === 'focus moved'
            ? back.element
            : wrapper.get('.discussion-title').element
      expect(document.activeElement).toBe(target)
    }
  )

  it.each(['route', 'user', 'unmount'] as const)(
    'cancels a pending manual retry on %s',
    async (change) => {
      const wrapper = await renderFailedDiscussion()
      const retry = Promise.withResolvers<void>()
      let retrySignal: AbortSignal | undefined
      state.fetchDiscussion.mockImplementationOnce(async (_id, config) => {
        retrySignal = config?.signal
        await retry.promise
      })
      await wrapper.get('.retry-discussion').trigger('click')
      await flushPromises()

      if (change === 'route') state.route.params.id = 'discussion-2'
      else if (change === 'user') state.authStore.user.id = 'viewer-2'
      else wrapper.unmount()
      await flushPromises()

      retry.resolve()
      await flushPromises()
      expect(retrySignal?.aborted).toBe(true)
    }
  )

  it('does not start a retry after unmount while session restoration is pending', async () => {
    const wrapper = await renderFailedDiscussion()
    const restoration = Promise.withResolvers<void>()
    state.authStore.ensureAuthInitialized.mockReturnValueOnce(restoration.promise)
    await wrapper.get('.retry-discussion').trigger('click')
    wrapper.unmount()
    restoration.resolve()
    await flushPromises()
    expect(state.fetchDiscussion).toHaveBeenCalledTimes(1)
  })

  it('keeps the new discussion loading when an old retry fails', async () => {
    const wrapper = await renderFailedDiscussion()
    const retry = Promise.withResolvers<void>()
    const current = Promise.withResolvers<void>()
    state.fetchDiscussion.mockReturnValueOnce(retry.promise).mockImplementationOnce(async () => {
      await current.promise
      state.discussionStore.error = null
      state.discussionStore.discussionError = null
    })
    await wrapper.get('.retry-discussion').trigger('click')
    await flushPromises()
    state.route.params.id = 'discussion-2'
    await flushPromises()

    retry.reject(new Error('Old retry failed'))
    await flushPromises()
    expect(wrapper.find('.discussion-skeleton').exists()).toBe(true)
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    current.resolve()
    await flushPromises()
    expect(wrapper.find('.discussion-skeleton').exists()).toBe(false)
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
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

  const confirmDelete = '[role="alertdialog"] button:last-child'

  async function renderDeletableDiscussion() {
    state.fetchDiscussion.mockImplementation(async (id: string) => {
      state.discussionStore.currentDiscussion = {
        id,
        title: id,
        content: 'Discussion body',
        created_at: '2026-04-14T00:00:00Z',
        comments_count: 0,
        view_count: 1,
        tags: [],
        category: 'general',
        author: { id: 'viewer-1', username: 'viewer' },
      }
    })
    const wrapper = mount(DiscussionDetailPage, {
      global: { mocks: { $t: translate }, stubs: { teleport: true } },
    })
    await flushPromises()
    await wrapper.get('.action-danger').trigger('click')
    return wrapper
  }

  it('deletes the current discussion once and returns to the community', async () => {
    const pending = Promise.withResolvers<void>()
    vi.mocked(discussionService.delete).mockReturnValueOnce(pending.promise)
    const wrapper = await renderDeletableDiscussion()
    try {
      const confirm = wrapper.get(confirmDelete)
      await Promise.all([confirm.trigger('click'), confirm.trigger('click')])
      expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
      const action = wrapper.get('.action-danger')
      await action.trigger('click')
      expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
      expect(action.attributes('aria-busy')).toBe('true')
      expect(action.attributes('aria-disabled')).toBe('true')
      expect(discussionService.delete).toHaveBeenCalledExactlyOnceWith('discussion-1', {
        skipErrorToast: true,
      })
      expect(state.invalidateDeletedDiscussion).not.toHaveBeenCalled()

      pending.resolve()
      await flushPromises()
      expect(state.invalidateDeletedDiscussion).toHaveBeenCalledExactlyOnceWith(
        'discussion-1',
        'discussion-1'
      )
      expect(state.toastStore.success).toHaveBeenCalledWith('community.deleteSuccess')
      expect(state.replaceSpy).toHaveBeenCalledWith('/community')
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['route', 'user'] as const)(
    'ignores deletion feedback after a %s change',
    async (change) => {
      const pending = Promise.withResolvers<void>()
      let requestSignal: AbortSignal | null | undefined
      vi.mocked(discussionService.delete).mockImplementationOnce(async (_id, config) => {
        requestSignal = config?.signal
        await pending.promise
      })
      const wrapper = await renderDeletableDiscussion()
      try {
        await wrapper.get(confirmDelete).trigger('click')
        if (change === 'route') state.route.params.id = 'discussion-2'
        else state.authStore.user.id = 'viewer-2'
        await flushPromises()
        expect(requestSignal).toBeUndefined()
        expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)

        pending.resolve()
        await flushPromises()
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).not.toHaveBeenCalled()
        expect(state.replaceSpy).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('shows a missing discussion when a confirmed deletion invalidates a reopened detail', async () => {
    const pending = Promise.withResolvers<void>()
    vi.mocked(discussionService.delete).mockReturnValueOnce(pending.promise)
    state.invalidateDeletedDiscussion.mockImplementationOnce(() => {
      state.discussionStore.currentDiscussion = null
      state.discussionStore.discussionError = 'common.notFound'
    })
    const wrapper = await renderDeletableDiscussion()
    await wrapper.get(confirmDelete).trigger('click')
    state.route.params.id = 'discussion-2'
    await flushPromises()
    state.route.params.id = 'discussion-1'
    await flushPromises()
    expect(wrapper.get('.discussion-title').text()).toBe('discussion-1')
    pending.resolve()
    await flushPromises()
    expect(wrapper.find('.action-danger').exists()).toBe(false)
    expect(wrapper.getComponent({ name: 'StateIndicator' }).props('variant')).toBe('not-found')
    expect(state.replaceSpy).not.toHaveBeenCalled()
  })

  it('ignores deletion completion after the page unmounts', async () => {
    const pending = Promise.withResolvers<void>()
    let requestSignal: AbortSignal | null | undefined
    vi.mocked(discussionService.delete).mockImplementationOnce(async (_id, config) => {
      requestSignal = config?.signal
      await pending.promise
    })
    const wrapper = await renderDeletableDiscussion()
    try {
      await wrapper.get(confirmDelete).trigger('click')
      wrapper.unmount()
      expect(requestSignal).toBeUndefined()
      pending.resolve()
      await flushPromises()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(state.replaceSpy).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps a newer deletion pending when an older request completes', async () => {
    const oldRequest = Promise.withResolvers<void>()
    const currentRequest = Promise.withResolvers<void>()
    vi.mocked(discussionService.delete)
      .mockReturnValueOnce(oldRequest.promise)
      .mockReturnValueOnce(currentRequest.promise)
    const wrapper = await renderDeletableDiscussion()
    try {
      await wrapper.get(confirmDelete).trigger('click')
      state.route.params.id = 'discussion-2'
      await flushPromises()
      await wrapper.get('.action-danger').trigger('click')
      await wrapper.get(confirmDelete).trigger('click')
      oldRequest.resolve()
      await flushPromises()
      expect(state.invalidateDeletedDiscussion).toHaveBeenCalledExactlyOnceWith(
        'discussion-1',
        'discussion-1'
      )
      expect(wrapper.get('.action-danger').attributes('aria-disabled')).toBe('true')
      expect(state.replaceSpy).not.toHaveBeenCalled()
      currentRequest.resolve()
      await flushPromises()
      expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('community.deleteSuccess')
      expect(state.replaceSpy).toHaveBeenCalledExactlyOnceWith('/community')
    } finally {
      wrapper.unmount()
    }
  })

  it('ignores an old deletion failure after a route change', async () => {
    const pending = Promise.withResolvers<void>()
    vi.mocked(discussionService.delete).mockReturnValueOnce(pending.promise)
    const wrapper = await renderDeletableDiscussion()
    try {
      await wrapper.get(confirmDelete).trigger('click')
      state.route.params.id = 'discussion-2'
      await flushPromises()
      pending.reject(new Error('Request failed'))
      await flushPromises()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(state.replaceSpy).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('reports a current deletion failure and unlocks retry', async () => {
    vi.mocked(discussionService.delete).mockRejectedValueOnce(new Error('Request failed'))
    const wrapper = await renderDeletableDiscussion()
    try {
      await wrapper.get(confirmDelete).trigger('click')
      await flushPromises()
      expect(state.toastStore.error).toHaveBeenCalledWith('common.error')
      expect(state.invalidateDeletedDiscussion).not.toHaveBeenCalled()
      const action = wrapper.get('.action-danger')
      expect(action.attributes('aria-busy')).toBeUndefined()
      expect(action.attributes('aria-disabled')).toBeUndefined()
      await action.trigger('click')
      expect(wrapper.get<HTMLButtonElement>(confirmDelete).element.disabled).toBe(false)
      expect(state.replaceSpy).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  describe('deleting a discussion', () => {
    async function mountOwnDiscussion() {
      state.fetchDiscussion.mockImplementation(async (id: string) => {
        state.discussionStore.currentDiscussion = {
          id: id.toLowerCase(),
          title: id,
          content: 'Public topic',
          tags: [],
          category: 'general',
          author: { id: 'viewer-1', username: 'viewer' },
        }
      })
      const wrapper = mount(DiscussionDetailPage, {
        global: {
          mocks: { $t: (key: string) => key },
          stubs: {
            ConfirmDialog: {
              props: ['isOpen', 'loading'],
              emits: ['confirm', 'update:isOpen'],
              template:
                '<button v-if="isOpen" class="confirm-dialog-stub" :disabled="loading" @click="$emit(\'confirm\'); $emit(\'update:isOpen\', false)">confirm</button>',
            },
          },
        },
      })
      await flushPromises()
      await wrapper.get('.action-danger').trigger('click')
      return wrapper
    }

    it('invalidates the confirmed target and its route key only after success', async () => {
      const id = '019b67af-19cf-7890-abcd-111111111111'
      state.route.params.id = id.toUpperCase()
      state.deleteDiscussion
        .mockRejectedValueOnce(new Error('Failed'))
        .mockResolvedValueOnce(undefined)
      const wrapper = await mountOwnDiscussion()
      try {
        await wrapper.get('.confirm-dialog-stub').trigger('click')
        await flushPromises()
        expect(state.invalidateDeletedDiscussion).not.toHaveBeenCalled()
        expect(state.replaceSpy).not.toHaveBeenCalled()
        expect(wrapper.get('.discussion-title').text()).toBe(id.toUpperCase())
        await wrapper.get('.action-danger').trigger('click')
        await wrapper.get('.confirm-dialog-stub').trigger('click')
        await flushPromises()
        expect(state.deleteDiscussion).toHaveBeenLastCalledWith(id, { skipErrorToast: true })
        expect(state.invalidateDeletedDiscussion).toHaveBeenCalledExactlyOnceWith(
          id,
          id.toUpperCase()
        )
        expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('community.deleteSuccess')
        expect(state.replaceSpy).toHaveBeenCalledExactlyOnceWith('/community')
      } finally {
        wrapper.unmount()
      }
    })

    it('closes the old confirmation when navigating to another discussion', async () => {
      const wrapper = await mountOwnDiscussion()
      try {
        expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(true)
        state.route.params.id = 'discussion-2'
        await flushPromises()
        expect(wrapper.get('.discussion-title').text()).toBe('discussion-2')
        expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(false)
        expect(state.deleteDiscussion).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    })

    it('does not leave the previous comment form active while navigating', async () => {
      const wrapper = await mountOwnDiscussion()
      const next = Promise.withResolvers<void>()
      state.fetchDiscussion.mockImplementationOnce(async () => {
        await next.promise
        state.discussionStore.currentDiscussion = null
        state.discussionStore.discussionError = 'common.notFound'
      })
      state.route.params.id = 'discussion-2'
      await flushPromises()
      expect(wrapper.find('.discussion-comment-list-stub').exists()).toBe(false)
      expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(false)
      next.resolve()
      await flushPromises()
      expect(wrapper.find('.action-danger').exists()).toBe(false)
      expect(wrapper.find('.state-indicator-stub').exists()).toBe(true)
    })

    it('closes the old confirmation and reloads after the same account signs in again', async () => {
      const wrapper = await mountOwnDiscussion()
      state.discussionStore.currentDiscussion = null
      resetPrivateSessionState()
      await flushPromises()
      expect(wrapper.find('.confirm-dialog-stub').exists()).toBe(false)
      expect(state.fetchDiscussion).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.discussion-title').text()).toBe('discussion-1')
      expect(state.deleteDiscussion).not.toHaveBeenCalled()
    })

    it('keeps the discussion and shows no failure when the user cancels verification', async () => {
      state.deleteDiscussion.mockRejectedValueOnce('cancelled')
      const wrapper = await mountOwnDiscussion()
      await wrapper.get('.confirm-dialog-stub').trigger('click')
      await flushPromises()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(state.invalidateDeletedDiscussion).not.toHaveBeenCalled()
      expect(wrapper.get('.discussion-title').text()).toBe('discussion-1')
    })

    it.each(['navigation', 'unmount', 'another session'])(
      'evicts the original detail without navigating after %s',
      async (change) => {
        const pending = Promise.withResolvers<void>()
        state.deleteDiscussion.mockReturnValueOnce(pending.promise)
        const wrapper = await mountOwnDiscussion()
        await wrapper.get('.confirm-dialog-stub').trigger('click')
        expect(state.deleteDiscussion).toHaveBeenCalledExactlyOnceWith('discussion-1', {
          skipErrorToast: true,
        })
        if (change === 'unmount') wrapper.unmount()
        else if (change === 'another session') resetPrivateSessionState()
        else state.route.params.id = 'discussion-2'
        await flushPromises()
        pending.resolve()
        await flushPromises()
        try {
          expect(state.replaceSpy).not.toHaveBeenCalled()
          expect(state.toastStore.success).not.toHaveBeenCalled()
          expect(state.invalidateDeletedDiscussion).toHaveBeenCalledExactlyOnceWith(
            'discussion-1',
            'discussion-1'
          )
          const title = wrapper.exists() ? wrapper.get('.discussion-title').text() : null
          const expectedTitle = change === 'navigation' ? 'discussion-2' : 'discussion-1'
          expect(title).toBe(change === 'unmount' ? null : expectedTitle)
        } finally {
          if (change === 'navigation') wrapper.unmount()
        }
      }
    )
  })
})
