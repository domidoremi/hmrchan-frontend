import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive, toRefs } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DiscussionDetailPage from '../DiscussionDetailPage.vue'

const { addComment } = vi.hoisted(() => ({ addComment: vi.fn() }))
const auth = reactive({
  isAuthenticated: true,
  user: { id: 'viewer', username: 'viewer' },
  ensureAuthInitialized: vi.fn(),
})
const author = { id: 'author', username: 'author' }
const root = { id: '01900000-0000-7000-8000-000000000001', user: author, content: 'Root' }
const child = { ...root, id: '01900000-0000-7000-8000-000000000002', content: 'Nested' }
const discussions = reactive({
  currentDiscussion: { id: 'one', author, title: 'Topic', tags: [] },
  fetchDiscussion(id: string) {
    this.currentDiscussion.id = id
  },
})

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('pinia', () => ({ storeToRefs: (store: object) => toRefs(store) }))
vi.mock('@/stores', () => ({
  useAuthStore: () => auth,
  useDiscussionsStore: () => discussions,
  useToastStore: () => ({ success: vi.fn(), error: vi.fn() }),
}))
vi.mock('@/api', () => ({
  ApiError: class extends Error {},
  discussionService: {
    addComment,
    getComments: async () => ({ items: [{ ...root, replies: [child] }], next_cursor: null }),
  },
}))
vi.mock('@/composables/useUserAvatar', () => ({
  useUserAvatar: () => ({ avatarUrl: '' }),
  getUserAvatarUrl: () => '',
}))
vi.mock('@/utils/date', () => ({ formatRelativeTime: () => 'now' }))
vi.mock('@/utils/security', () => ({
  validateComment: (value: string) => ({ valid: !!value.trim() }),
  sanitizeComment: (value: string) => value.trim(),
  commentRateLimiter: { canProceed: () => true, record: vi.fn() },
}))

const detail = '/community/discussions/one'
const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

async function mountDiscussion() {
  const history = createMemoryHistory()
  const router = createRouter({
    history,
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/login', name: 'login', component: { template: '<div />' } },
      { path: '/community', component: { template: '<div />' } },
      {
        path: '/community/discussions/:id',
        name: 'discussion-detail',
        component: DiscussionDetailPage,
      },
    ],
  })
  await router.push('/')
  await router.push('/community')
  await router.push(detail)
  const wrapper = mount(RouterView, {
    global: {
      plugins: [router],
      directives: { clickOutside: () => undefined },
      mocks: { $t: (key: string) => key },
      stubs: {
        AnimatedIcon: true,
        Avatar: true,
        PlainTextToolbar: true,
        Dialog: true,
        teleport: true,
      },
    },
  })
  await flushPromises()
  const editor = wrapper.get<HTMLTextAreaElement>('.discussion-comment-form textarea')
  return { wrapper, router, editor, history }
}

enableAutoUnmount(afterEach)

describe('discussion comment navigation', () => {
  beforeEach(() => {
    auth.user.id = 'viewer'
    addComment.mockReset()
  })

  it('keeps a root draft on the same discussion and asks before switching discussions', async () => {
    const { wrapper, router, editor } = await mountDiscussion()
    expect(canUnload()).toBe(true)
    await editor.setValue('Draft comment')
    expect(canUnload()).toBe(false)
    await router.push(detail + '#comment-' + root.id)
    expect(editor.element.value).toBe('Draft comment')
    const leave = router.push('/community/discussions/two')
    await flushPromises()
    expect(wrapper.get('[role="alertdialog"]').text()).toContain('comment.discardMessage')
    await wrapper.get('[role="alertdialog"] button:first-child').trigger('click')
    await leave
    expect(router.currentRoute.value.path).toBe(detail)
    expect(editor.element.value).toBe('Draft comment')

    const confirmed = router.push('/community/discussions/two')
    await flushPromises()
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    await confirmed
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/community/discussions/two')
    expect(
      wrapper.get<HTMLTextAreaElement>('.discussion-comment-form textarea').element.value
    ).toBe('')
    expect(canUnload()).toBe(true)
  })

  it('shares one decision for replies to the same root and releases each draft separately', async () => {
    const { wrapper, router } = await mountDiscussion()
    await router.push(detail + '#comment-' + child.id)
    await flushPromises()
    for (const item of [root, child]) {
      await wrapper.get('#comment-' + item.id + ' .action-btn[aria-expanded]').trigger('click')
    }
    const replies = wrapper.findAll<HTMLTextAreaElement>('.reply-form-wrapper textarea')
    expect(replies).toHaveLength(2)
    expect(replies[1]!.element.value).toBe('@author ')
    expect(canUnload()).toBe(true)
    await replies[0]!.setValue('First reply')
    await replies[1]!.setValue('Second reply')
    const leave = router.push('/community')
    await flushPromises()
    expect(wrapper.findAll('[role="alertdialog"]')).toHaveLength(1)
    await wrapper.get('[role="alertdialog"] button:first-child').trigger('click')
    await leave
    expect(replies.map((reply) => reply.element.value)).toEqual(['First reply', 'Second reply'])
    const cancel = '.reply-form-wrapper .form-actions button[type="button"]'
    await wrapper.get(cancel).trigger('click')
    expect(canUnload()).toBe(false)
    await wrapper.get(cancel).trigger('click')
    expect(canUnload()).toBe(true)
    await router.push('/community')
    expect(router.currentRoute.value.path).toBe('/community')
  })

  it('preserves a failed submission and lets a successful retry finish pending navigation', async () => {
    const { wrapper, router, editor } = await mountDiscussion()
    const retry = Promise.withResolvers<typeof root>()
    addComment.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(retry.promise)
    await editor.setValue('Try again')
    const form = wrapper.get('.discussion-comment-form')
    await form.trigger('submit')
    await flushPromises()
    expect(editor.element.value).toBe('Try again')
    expect(canUnload()).toBe(false)
    await form.trigger('submit')
    const leave = router.push('/community')
    await flushPromises()
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true)
    retry.resolve({ ...root, id: 'new' })
    await leave
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/community')
    expect(canUnload()).toBe(true)
    expect(addComment).toHaveBeenCalledTimes(2)
  })

  it('keeps a manually typed mention after two canceled back gestures', async () => {
    const { wrapper, router, editor, history } = await mountDiscussion()
    await editor.setValue('@author ')
    router.back()
    await flushPromises()
    router.back()
    await flushPromises()
    expect(history.location).toBe('/')
    expect(wrapper.findAll('[role="alertdialog"]')).toHaveLength(1)
    await wrapper.get('[role="alertdialog"] button:first-child').trigger('click')
    await flushPromises()
    expect(history.location).toBe(detail)
    expect(router.currentRoute.value.path).toBe(detail)
    expect(editor.element.value).toBe('@author ')
  })

  it('allows session recovery to supersede a pending leave prompt', async () => {
    const { wrapper, router, editor } = await mountDiscussion()
    await editor.setValue('Draft')
    const leave = router.push('/community')
    await flushPromises()
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(true)
    await Promise.all([leave, router.replace('/login')])
    expect(router.currentRoute.value.path).toBe('/login')
    expect(canUnload()).toBe(true)
  })

  it('drops the previous account’s draft and leaves the next viewer unblocked', async () => {
    const { wrapper, router, editor } = await mountDiscussion()
    await editor.setValue('Private draft')
    expect(canUnload()).toBe(false)
    auth.user.id = 'other'
    await flushPromises()
    expect(
      wrapper.get<HTMLTextAreaElement>('.discussion-comment-form textarea').element.value
    ).toBe('')
    expect(canUnload()).toBe(true)
    await router.push('/community')
    expect(router.currentRoute.value.path).toBe('/community')
  })
})
