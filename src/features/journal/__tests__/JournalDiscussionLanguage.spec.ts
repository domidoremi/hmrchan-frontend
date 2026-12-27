import { defineComponent, h, nextTick, reactive, shallowRef } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createJournalRuntime, type JournalRuntime } from '../runtime'
import { useJournalDiscussion } from '../useJournalDiscussion'
import type { JournalDiscussion } from '../models'
import { createJournalTestI18n } from './journalTestI18n'
import { prepareJournalDialogHost } from './journalDialogHost'

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'owner' }, isAuthenticated: true },
  ensureAccount: vi.fn(),
  get: vi.fn(),
  getComments: vi.fn(),
  addComment: vi.fn(),
}))
vi.mock('@/stores', () => ({ useAuthStore: () => mocks.auth }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ fullPath: '/community' }),
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock('@/services/authSurface', () => ({ ensureAuthStoreLoaded: mocks.ensureAccount }))
vi.mock('@/api/discussionService', () => ({
  discussionService: {
    get: mocks.get,
    getComments: mocks.getComments,
    addComment: mocks.addComment,
  },
}))
vi.mock('../models', () => ({ discussionModel: (item: JournalDiscussion) => item }))
vi.mock('@/utils/modernAPIs', () => ({
  createVisibilityObserver: () => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }),
}))
vi.mock('../runtime/viewport-motion.js', () => ({
  installViewportMotion: () => ({ refresh: vi.fn(), dispose: vi.fn() }),
}))
vi.mock('../runtime/layout-motion.js', () => ({
  createLayoutMotion: () => ({ layout: vi.fn(), cancel: vi.fn() }),
}))
vi.mock('../runtime/motion.js', () => ({
  createMotionPreference: ({ changed }: { changed(value: string): void }) => {
    changed('reduced')
    return { set: vi.fn() }
  },
  motionTiming: {},
}))

const id = '019ab001-0000-7000-8000-000000000001'
const item = (title = '作者原討論「夏」'): JournalDiscussion => ({
  id,
  title,
  text: '原文本文 <&>',
  author: '原名',
  category: '作者自訂分類',
  replies: 0,
  time: '原時間',
  avatar: '',
  tone: 'purple',
})
let runtime: JournalRuntime
let wrapper: VueWrapper
let discussion: ReturnType<typeof useJournalDiscussion>
let i18n: ReturnType<typeof createJournalTestI18n>
let host: ReturnType<typeof prepareJournalDialogHost>
beforeEach(() => {
  vi.clearAllMocks()
  mocks.auth = reactive({ user: { id: 'owner' }, isAuthenticated: true })
  mocks.ensureAccount.mockResolvedValue(undefined)
  mocks.get.mockResolvedValue({ ...item(), is_closed: false })
  mocks.getComments.mockResolvedValue({ items: [], next_cursor: 'next-page' })
  host = prepareJournalDialogHost()
  i18n = createJournalTestI18n('en')
  runtime = createJournalRuntime(vi.fn(), {
    translate: (key, named) => i18n.global.t(key, named ?? {}),
  })
  vi.spyOn(runtime.UI, 'toast').mockImplementation(() => undefined)
  vi.spyOn(runtime.UI, 'openDialog')
  wrapper = mount(
    defineComponent({
      setup() {
        discussion = useJournalDiscussion(shallowRef(runtime))
        return () => h('div')
      },
    }),
    { global: { plugins: [i18n] } }
  )
})
afterEach(() => {
  wrapper.unmount()
  runtime.dispose()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('discussion dialog language', () => {
  it('preserves a draft, caret, focus, scroll and detail request during language change', async () => {
    let finish!: (value: unknown) => void
    mocks.get.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    discussion.open(item())
    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    input.value = 'まだ送信しない草稿 <&>'
    input.focus()
    input.setSelectionRange(2, 5)
    host.content.scrollTop = 203
    const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(document.querySelector('#comment-form input')).toBe(input)
    expect(input.value).toBe('まだ送信しない草稿 <&>')
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 5])
    expect(document.activeElement).toBe(input)
    expect(host.content.scrollTop).toBe(203)
    expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
    expect(host.dialog.showModal).toHaveBeenCalledOnce()
    expect(mocks.get).toHaveBeenCalledOnce()
    expect(mocks.getComments).toHaveBeenCalledOnce()
    expect(mocks.ensureAccount).not.toHaveBeenCalled()
    expect(input.getAttribute('aria-label')).toBe(i18n.global.t('journal.community.replyLabel'))
    finish({ ...item('取得した原題'), is_closed: false })
    await flushPromises()
    expect(document.querySelector('#dialog-title')!.textContent).toBe('取得した原題')
    expect(document.querySelector<HTMLInputElement>('#comment-form input')!.value).toBe(
      'まだ送信しない草稿 <&>'
    )
    expect(document.querySelector('#comment-form button')!.textContent).toBe(
      i18n.global.t('comment.reply')
    )
  })

  it('keeps pending submission disabled and uses the current locale when the reply finishes', async () => {
    discussion.open(item())
    await flushPromises()
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    const input = form.querySelector<HTMLInputElement>('input')!
    const submit = form.querySelector<HTMLButtonElement>('button')!
    let finish!: (value: unknown) => void
    mocks.addComment.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    input.value = '作者原回复 <&>'
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(submit.disabled).toBe(true)
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(form.querySelector('input')).toBe(input)
    expect(submit.disabled).toBe(true)
    expect(submit.textContent).toBe(i18n.global.t('comment.reply'))
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: '作者原回复 <&>' })
    finish({
      user: { username: '原作者 <&>' },
      created_at: '2026-11-11T00:00:00Z',
      content: '作者原回复 <&>',
    })
    await flushPromises()
    expect(submit.disabled).toBe(false)
    expect(input.value).toBe('')
    expect(document.querySelector('#journal-comments')!.textContent).toContain('作者原回复 <&>')
    expect(document.querySelector('#journal-comments')!.textContent).toContain('原作者 <&>')
    expect(runtime.UI.toast).toHaveBeenCalledWith(i18n.global.t('comment.submitSuccess'))
  })

  it('localizes a closed discussion and more-replies control without treating author content as keys', async () => {
    mocks.get.mockResolvedValueOnce({ ...item('common.search'), is_closed: true })
    discussion.open(item())
    await flushPromises()
    const heading = document.querySelector('#dialog-title')!
    const more = document.querySelector('[data-more-comments]')!
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(document.querySelector('#dialog-title')).toBe(heading)
    expect(heading.textContent).toBe('common.search')
    expect(document.querySelector('.badge')!.textContent).toBe('作者自訂分類')
    expect(document.querySelector('.discussion-closed')!.textContent).toBe(
      i18n.global.t('journal.community.closed')
    )
    expect(more.textContent).toBe(i18n.global.t('comment.loadMoreReplies'))
    expect(document.querySelector('#comment-form')).toBeNull()
    expect(mocks.get).toHaveBeenCalledOnce()
  })
})

describe('discussion dialog loading', () => {
  const reply = {
    id: '019ab001-0000-7000-8000-000000000002',
    discussion_id: id,
    user: { id: 'owner', username: 'Reply author' },
    content: 'Reply submitted while details are loading',
    created_at: '2026-12-01T00:00:00Z',
    like_count: 0,
    reply_count: 0,
  }

  function delayDetails() {
    let finish!: (value: unknown) => void
    mocks.get.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    return () => finish({ ...item('Loaded discussion'), is_closed: false })
  }

  function submitReply() {
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    const input = form.querySelector<HTMLInputElement>('input')!
    const button = form.querySelector<HTMLButtonElement>('button')!
    input.value = reply.content
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    return { input, button }
  }

  it.each(['success', 'failure'])(
    'restores replies when details rerender during pagination (%s)',
    async (outcome) => {
      const finishDetails = delayDetails()
      const nextPage = Promise.withResolvers<unknown>()
      mocks.getComments
        .mockResolvedValueOnce({ items: [], next_cursor: 'more' })
        .mockReturnValueOnce(nextPage.promise)
      mocks.addComment.mockResolvedValueOnce(reply)
      discussion.open(item())
      await flushPromises()
      document.querySelector<HTMLButtonElement>('[data-more-comments]')!.click()
      expect(mocks.getComments).toHaveBeenCalledTimes(2)
      expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(true)
      finishDetails()
      await flushPromises()
      const submit = document.querySelector<HTMLButtonElement>('#comment-form button')!
      expect(submit.disabled).toBe(true)

      if (outcome === 'success') nextPage.resolve({ items: [], next_cursor: null })
      else nextPage.reject(new Error('Page unavailable'))
      await flushPromises()

      expect(submit.disabled).toBe(false)
      const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
      expect(more.disabled).toBe(false)
      expect(more.hidden).toBe(outcome === 'success')
      document.querySelector<HTMLInputElement>('#comment-form input')!.value = reply.content
      submit.click()
      await flushPromises()
      expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: reply.content })
      expect(document.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
    }
  )

  it('shows a closed discussion even if its comments fail to load', async () => {
    mocks.get.mockResolvedValueOnce({ ...item('Closed discussion'), is_closed: true })
    mocks.getComments.mockRejectedValueOnce(new Error('Comments unavailable'))
    discussion.open(item())
    await flushPromises()

    expect(document.querySelector('#dialog-title')?.textContent).toBe('Closed discussion')
    expect(document.querySelector('.discussion-closed')?.textContent).toBe(
      i18n.global.t('journal.community.closed')
    )
    expect(document.querySelector('#comment-form')).toBeNull()
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
      i18n.global.t('comment.error.fetchRepliesFailed')
    )
  })

  it('keeps loaded comments and the draft when only the full discussion fails', async () => {
    mocks.get.mockRejectedValueOnce(new Error('Full discussion unavailable'))
    mocks.getComments.mockResolvedValueOnce({ items: [reply], next_cursor: null })
    discussion.open(item())
    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    input.value = 'Keep my draft'
    await flushPromises()

    expect(document.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
    expect(document.querySelector('#comment-form input')).toBe(input)
    expect(input.value).toBe('Keep my draft')
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
      i18n.global.t('journal.toast.discussionFailed')
    )
  })

  it('stops a reply waiting for sign-in state if the discussion closes before comments load', async () => {
    let finishDetails!: (value: unknown) => void
    let finishComments!: (value: unknown) => void
    let finishAuth!: () => void
    mocks.get.mockReturnValueOnce(
      new Promise((resolve) => {
        finishDetails = resolve
      })
    )
    mocks.getComments.mockReturnValueOnce(
      new Promise((resolve) => {
        finishComments = resolve
      })
    )
    mocks.ensureAccount.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishAuth = resolve
      })
    )
    discussion.open(item())
    const { button } = submitReply()
    expect(button.disabled).toBe(true)

    finishDetails({ ...item('Closed discussion'), is_closed: true })
    await flushPromises()
    expect.soft(document.querySelector('.discussion-closed')).not.toBeNull()
    expect.soft(document.querySelector('#comment-form')).toBeNull()

    finishAuth()
    await flushPromises()
    expect(mocks.addComment).not.toHaveBeenCalled()

    finishComments({ items: [reply], next_cursor: null })
    await flushPromises()
    expect(document.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
    expect(document.querySelector('#comment-form')).toBeNull()
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it.each([
    { snapshot: 'an older empty snapshot', comments: [] },
    { snapshot: 'a snapshot containing the same reply ID', comments: [reply] },
  ])('retains one submitted reply when details arrive after $snapshot', async ({ comments }) => {
    const finishDetails = delayDetails()
    mocks.getComments.mockResolvedValueOnce({ items: comments, next_cursor: null })
    mocks.addComment.mockResolvedValueOnce(reply)
    discussion.open(item())
    await flushPromises()

    submitReply()
    await flushPromises()

    expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(1)
    expect(document.querySelector('#journal-comments p')!.textContent).toBe(reply.content)
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: reply.content })
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(i18n.global.t('comment.submitSuccess'))

    finishDetails()
    await flushPromises()

    expect(document.querySelector('#dialog-title')!.textContent).toBe('Loaded discussion')
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(i18n.global.t('comment.submitSuccess'))
    expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(1)
    expect(document.querySelector('#journal-comments p')!.textContent).toBe(reply.content)
  })

  it('keeps a pending reply disabled through detail rendering and completes in the current form', async () => {
    const finishDetails = delayDetails()
    let finishReply!: (value: unknown) => void
    mocks.addComment.mockReturnValueOnce(
      new Promise((resolve) => {
        finishReply = resolve
      })
    )
    discussion.open(item())
    await flushPromises()
    const initial = submitReply()
    await flushPromises()
    expect(initial.button.disabled).toBe(true)

    finishDetails()
    await flushPromises()

    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    const button = document.querySelector<HTMLButtonElement>('#comment-form button')!
    expect(document.querySelector('#dialog-title')!.textContent).toBe('Loaded discussion')
    expect(input.value).toBe(reply.content)
    expect.soft(button.disabled).toBe(true)
    expect(runtime.UI.toast).not.toHaveBeenCalled()

    finishReply(reply)
    await flushPromises()

    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: reply.content })
    expect.soft(button.disabled).toBe(false)
    expect.soft(input.value).toBe('')
    expect.soft(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(1)
    expect(document.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(i18n.global.t('comment.submitSuccess'))
  })

  it('keeps one reply when the initial snapshot contains its ID before the POST completes', async () => {
    const finishDetails = delayDetails()
    let finishReply!: (value: unknown) => void
    mocks.getComments.mockResolvedValueOnce({ items: [{ ...reply }], next_cursor: null })
    mocks.addComment.mockReturnValueOnce(
      new Promise((resolve) => {
        finishReply = resolve
      })
    )
    discussion.open(item())
    await flushPromises()
    submitReply()
    await flushPromises()

    finishDetails()
    await flushPromises()
    expect(document.querySelector('#dialog-title')!.textContent).toBe('Loaded discussion')
    expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(1)
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(true)
    expect(runtime.UI.toast).not.toHaveBeenCalled()

    finishReply(reply)
    await flushPromises()
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: reply.content })
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(i18n.global.t('comment.submitSuccess'))
    expect(document.querySelector<HTMLInputElement>('#comment-form input')!.value).toBe('')
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(false)
    expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(1)
    expect(document.querySelector('#journal-comments p')!.textContent).toBe(reply.content)
  })

  it('ignores an old pending reply after detail rendering and switching discussions', async () => {
    const finishDetails = delayDetails()
    let finishOldReply!: (value: unknown) => void
    let finishNewReply!: (value: unknown) => void
    mocks.addComment
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishOldReply = resolve
        })
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishNewReply = resolve
        })
      )
    discussion.open(item())
    await flushPromises()
    submitReply()
    await flushPromises()
    finishDetails()
    await flushPromises()

    const nextDiscussion = {
      ...item('Another discussion'),
      id: '019ab001-0000-7000-8000-000000000003',
    }
    mocks.get.mockResolvedValueOnce({ ...nextDiscussion, is_closed: false })
    discussion.open(nextDiscussion)
    await flushPromises()
    const current = submitReply()
    await flushPromises()

    finishOldReply(reply)
    await flushPromises()

    expect(document.querySelector('#dialog-title')!.textContent).toBe('Another discussion')
    expect(document.querySelector('#comment-form input')).toBe(current.input)
    expect(current.input.value).toBe(reply.content)
    expect(current.button.disabled).toBe(true)
    expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(0)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
    expect(mocks.addComment.mock.calls).toEqual([
      [id, { content: reply.content }],
      [nextDiscussion.id, { content: reply.content }],
    ])

    finishNewReply({
      ...reply,
      id: '019ab001-0000-7000-8000-000000000004',
      discussion_id: nextDiscussion.id,
    })
    await flushPromises()
    expect(current.input.value).toBe('')
    expect(current.button.disabled).toBe(false)
    expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(1)
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(i18n.global.t('comment.submitSuccess'))
  })
})
