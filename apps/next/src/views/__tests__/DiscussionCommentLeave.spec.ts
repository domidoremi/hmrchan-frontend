import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive, toRefs } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DiscussionDetailPage from '../DiscussionDetailPage.vue'

const { addComment, getCommentReplies } = vi.hoisted(() => ({
  addComment: vi.fn(),
  getCommentReplies: vi.fn(),
}))
const auth = reactive({
  isAuthenticated: true,
  user: { id: 'viewer', username: 'viewer' },
  ensureAuthInitialized: vi.fn(),
})
const author = { id: 'author', username: 'author' }
const root = { id: '01900000-0000-7000-8000-000000000001', user: author, content: 'Root' }
const child = { ...root, id: '01900000-0000-7000-8000-000000000002', content: 'Nested' }
const discussions = reactive({
  currentDiscussion: { id: 'one', author, title: 'Topic', tags: [], is_closed: false },
  fetchDiscussion(id: string) {
    this.currentDiscussion.id = id
  },
})

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))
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
    getCommentReplies,
    getComments: async () => ({
      items: [{ ...root, replies: [child], reply_count: 2 }],
      next_cursor: null,
    }),
  },
}))
vi.mock('@/composables/useUserAvatar', () => ({
  useUserAvatar: () => ({ avatarUrl: '' }),
  getUserAvatarUrl: () => '',
}))
vi.mock('@/utils/date', () => ({ formatRelativeTime: () => 'now' }))
vi.mock('@/utils/security', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/security')>()),
  validateComment: (value: string) => ({ valid: !!value.trim() }),
  sanitizeComment: (value: string) => value.trim(),
  commentRateLimiter: { canProceed: () => true, record: vi.fn() },
}))

const detail = '/community/discussions/one'
const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

async function mountThread() {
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
  return { wrapper, router, history }
}

async function mountDiscussion() {
  const { wrapper, router, history } = await mountThread()
  const editor = wrapper.get<HTMLTextAreaElement>('.discussion-comment-form textarea')
  return { wrapper, router, editor, history }
}

enableAutoUnmount(afterEach)

describe('discussion comment navigation', () => {
  beforeEach(() => {
    auth.user.id = 'viewer'
    auth.isAuthenticated = true
    discussions.currentDiscussion.is_closed = false
    addComment.mockReset()
    getCommentReplies.mockReset()
  })

  it.each([true, false])(
    'keeps a closed thread readable without offering a reply or sign-in form (signed in: %s)',
    async (signedIn) => {
      auth.isAuthenticated = signedIn
      discussions.currentDiscussion.is_closed = true
      const { wrapper, router } = await mountThread()
      await router.push(detail + '#comment-' + child.id)
      await flushPromises()
      expect(wrapper.get('.discussion-closed[role="status"]').text()).toBe(
        'journal.community.closed'
      )
      expect(wrapper.get('#comment-' + root.id).text()).toContain(root.content)
      expect(wrapper.get('#comment-' + child.id).text()).toContain(child.content)
      expect(wrapper.find('.discussion-comment-form').exists()).toBe(false)
      expect(wrapper.find('.action-btn[aria-expanded]').exists()).toBe(false)
      expect(wrapper.find('.action-btn[aria-label="post.likes"]').exists()).toBe(true)
      expect(canUnload()).toBe(true)
      expect(addComment).not.toHaveBeenCalled()
    }
  )

  it('protects existing comment and reply drafts if the discussion closes and reopens', async () => {
    const { wrapper, editor } = await mountDiscussion()
    await editor.setValue('Pending comment')
    await wrapper.get('#comment-' + root.id + ' .action-btn[aria-expanded]').trigger('click')
    await wrapper.get('.reply-form-wrapper textarea').setValue('Pending reply')
    discussions.currentDiscussion.is_closed = true
    await flushPromises()
    expect(
      wrapper.findAll<HTMLTextAreaElement>('textarea[readonly]').map((field) => field.element.value)
    ).toEqual(['Pending comment', 'Pending reply'])
    expect(wrapper.find('.discussion-comment-form button[type="submit"]').exists()).toBe(false)
    expect(canUnload()).toBe(false)
    expect(addComment).not.toHaveBeenCalled()

    discussions.currentDiscussion.is_closed = false
    await flushPromises()
    expect(
      wrapper
        .findAll<HTMLTextAreaElement>('.discussion-comment-form textarea:not([readonly])')
        .map((field) => field.element.value)
    ).toEqual(['Pending comment', 'Pending reply'])
    expect(wrapper.find('.discussion-closed').exists()).toBe(false)
    expect(wrapper.find('.action-btn[aria-expanded]').exists()).toBe(true)
  })

  it.each(['accepted', 'failed'])(
    'settles a pending comment once when the discussion closes (%s)',
    async (result) => {
      const pending = Promise.withResolvers<typeof root>()
      addComment.mockReturnValueOnce(pending.promise)
      const { wrapper, editor } = await mountDiscussion()
      await editor.setValue('Already sent')
      await wrapper.get('.discussion-comment-form').trigger('submit')
      discussions.currentDiscussion.is_closed = true
      await flushPromises()
      expect(canUnload()).toBe(false)
      if (result === 'accepted')
        pending.resolve({ ...root, id: 'accepted', content: 'Already sent' })
      else pending.reject(new Error('closed'))
      await flushPromises()

      expect(addComment).toHaveBeenCalledOnce()
      expect(wrapper.find('.discussion-comment-form').exists()).toBe(false)
      const accepted = result === 'accepted'
      expect(wrapper.findAll('#comment-accepted .comment-copy').map((item) => item.text())).toEqual(
        accepted ? ['Already sent'] : []
      )
      expect(
        wrapper
          .findAll<HTMLTextAreaElement>('textarea')
          .map(({ element }) => [element.readOnly, element.value])
      ).toEqual(accepted ? [] : [[true, 'Already sent']])
      expect(canUnload()).toBe(accepted)
    }
  )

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
    await replies[1]!.setValue('')
    await replies[1]!.setValue('@author ')
    expect(canUnload()).toBe(false)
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

  it.each(['editing', 'sending', 'canceled'])(
    'preserves only active nested replies across a different first page and server echo (%s)',
    async (state) => {
      const other = { ...child, id: 'other', content: 'Another reply' }
      const receipt = Promise.withResolvers<typeof child>()
      addComment.mockReturnValueOnce(receipt.promise)
      getCommentReplies
        .mockResolvedValueOnce({ items: [other], has_more: true, next_cursor: 'more' })
        .mockResolvedValueOnce({
          items: [{ ...child, id: 'middle' }, child],
          has_more: false,
          next_cursor: null,
        })
      const { wrapper, router } = await mountDiscussion()
      await router.push(detail + '#comment-' + child.id)
      await flushPromises()
      const target = '#comment-' + child.id
      await wrapper.get(target + ' .action-btn[aria-expanded]').trigger('click')
      const field = target + ' .reply-form-wrapper textarea'
      const editor = wrapper.get<HTMLTextAreaElement>(field)
      await editor.setValue('Draft for the linked reply')
      if (state === 'sending') await wrapper.get(target + ' form').trigger('submit')
      if (state === 'canceled') {
        await wrapper.get(target + ' .form-actions button[type="button"]').trigger('click')
      }

      await wrapper.get('.load-more-replies').trigger('click')
      await flushPromises()
      expect(wrapper.get('#comment-other').text()).toContain(other.content)
      const canceled = state === 'canceled'
      expect(canUnload()).toBe(canceled)
      expect(wrapper.find(target).exists()).toBe(!canceled)
      expect(wrapper.findAll(field)[0]?.element).toBe(canceled ? undefined : editor.element)
      await wrapper.get('.load-more-replies').trigger('click')
      await flushPromises()
      expect(
        wrapper.findAll('.replies-list [id^="comment-"]').map((row) => row.attributes('id'))
      ).toEqual(['comment-other', 'comment-middle', 'comment-' + child.id])
      expect(wrapper.findAll<HTMLTextAreaElement>(field)[0]?.element.value).toBe(
        canceled ? undefined : 'Draft for the linked reply'
      )
      expect(canUnload()).toBe(canceled)
      receipt.resolve({ ...child, id: 'published', content: 'Draft for the linked reply' })
      await flushPromises()
      const sent = state === 'sending'
      expect(
        wrapper.findAll('#comment-published .comment-copy').map((item) => item.text())
      ).toEqual(sent ? ['Draft for the linked reply'] : [])
      expect(canUnload()).toBe(canceled || sent)
      expect(addComment).toHaveBeenCalledTimes(sent ? 1 : 0)
    }
  )

  it('drops an unlisted reply on the next page once its draft is canceled', async () => {
    getCommentReplies
      .mockResolvedValueOnce({
        items: [{ ...child, id: 'first' }],
        has_more: true,
        next_cursor: 'more',
      })
      .mockResolvedValueOnce({ items: [{ ...child, id: 'last' }], has_more: false })
    const { wrapper, router } = await mountDiscussion()
    await router.push(detail + '#comment-' + child.id)
    await flushPromises()
    const target = '#comment-' + child.id
    await wrapper.get(target + ' .action-btn[aria-expanded]').trigger('click')
    await wrapper.get(target + ' textarea').setValue('Draft to cancel')
    await wrapper.get('.load-more-replies').trigger('click')
    await flushPromises()
    await wrapper.get(target + ' .form-actions button[type="button"]').trigger('click')
    expect(canUnload()).toBe(true)
    await wrapper.get('.load-more-replies').trigger('click')
    await flushPromises()
    expect(
      wrapper.findAll('.replies-list [id^="comment-"]').map((row) => row.attributes('id'))
    ).toEqual(['comment-first', 'comment-last'])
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
