import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive, toRefs } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { getActiveUpdateBlockerIds } from '@/utils/app-update/updateBlockers'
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
const messages = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

async function mountThread() {
  const i18n = createI18n({ legacy: false, locale: 'en', messages })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/community', component: { template: '<div />' } },
      {
        path: '/community/discussions/:id',
        name: 'discussion-detail',
        component: DiscussionDetailPage,
      },
    ],
  })
  await router.push(detail)
  const wrapper = mount(RouterView, {
    global: {
      plugins: [router, i18n],
      directives: { clickOutside: () => undefined },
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
  return { wrapper, router, i18n }
}

async function mountDiscussion() {
  const thread = await mountThread()
  const editor = thread.wrapper.get<HTMLTextAreaElement>('.discussion-comment-form textarea')
  return { ...thread, editor }
}

enableAutoUnmount(afterEach)

describe('discussion comment navigation', () => {
  beforeEach(() => {
    discussions.currentDiscussion.id = 'one'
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
        en.journal.community.closed
      )
      expect(wrapper.get('#comment-' + root.id).text()).toContain(root.content)
      expect(wrapper.get('#comment-' + child.id).text()).toContain(child.content)
      expect(wrapper.find('.discussion-comment-form').exists()).toBe(false)
      expect(wrapper.find('.action-btn[aria-expanded]').exists()).toBe(false)
      expect(wrapper.find(`.action-btn[aria-label="${en.post.likes}"]`).exists()).toBe(true)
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
    expect(
      wrapper.findAll('textarea[readonly]').map((field) => field.attributes('aria-label'))
    ).toEqual([en.comment.title, en.comment.reply])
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
    const { wrapper, router, editor, i18n } = await mountDiscussion()
    expect(canUnload()).toBe(true)
    await editor.setValue('Draft comment')
    expect(canUnload()).toBe(false)
    await router.push(detail + '#comment-' + root.id)
    expect(editor.element.value).toBe('Draft comment')
    const leave = router.push('/community/discussions/two')
    await flushPromises()
    for (const locale of ['en', 'zh-CN', 'zh-TW', 'ja'] as const) {
      i18n.global.locale.value = locale
      await flushPromises()
      const dialog = wrapper.get('[role="alertdialog"]')
      const copy = messages[locale].comment
      expect(dialog.get('h3').text()).toBe(copy.discardTitle)
      expect(dialog.get('p').text()).toBe(copy.discardMessage)
      expect(dialog.get('button:last-child').text()).toBe(copy.discardAndLeave)
    }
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
    const blocker = 'discussion-comment-form:one:' + root.id
    expect(getActiveUpdateBlockerIds()).not.toContain(blocker)
    await replies[1]!.setValue('')
    await replies[1]!.setValue('@author ')
    expect(canUnload()).toBe(false)
    expect(getActiveUpdateBlockerIds()).toContain(blocker)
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
    expect(getActiveUpdateBlockerIds()).toContain(blocker)
    await wrapper.get(cancel).trigger('click')
    expect(canUnload()).toBe(true)
    expect(getActiveUpdateBlockerIds()).not.toContain(blocker)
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
})
