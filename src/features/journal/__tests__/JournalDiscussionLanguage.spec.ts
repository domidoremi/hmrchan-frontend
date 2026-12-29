import { defineComponent, h, nextTick, reactive, shallowRef } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { resetPrivateSessionState } from '@/services/privateSessionState'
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
  vi.resetAllMocks()
  mocks.auth = reactive({ user: { id: 'owner' }, isAuthenticated: true })
  mocks.ensureAccount.mockResolvedValue(undefined)
  mocks.get.mockResolvedValue({ ...item(), is_closed: false })
  mocks.getComments.mockResolvedValue({ items: [], has_more: true, next_cursor: 'next-page' })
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

  it('respects the closed list entry until the full discussion confirms it reopened', async () => {
    const finishDetails = delayDetails()
    discussion.open({ ...item(), closed: true })
    expect(host.content.querySelector('#comment-form')).toBeNull()
    expect(host.content.querySelector('.discussion-closed')?.textContent).toBe(
      i18n.global.t('journal.community.closed')
    )

    finishDetails()
    await flushPromises()
    expect(host.content.querySelector('#comment-form')).not.toBeNull()
    expect(host.content.querySelector('.discussion-closed')).toBeNull()
  })

  it('applies a closed detail immediately and retries only the failed replies without losing a draft', async () => {
    const first = Promise.withResolvers<never>()
    const retry = Promise.withResolvers<{
      items: (typeof reply)[]
      has_more: false
      next_cursor: null
    }>()
    mocks.getComments.mockReturnValueOnce(first.promise).mockReturnValueOnce(retry.promise)
    mocks.get.mockResolvedValueOnce({ ...item('Closed thread'), is_closed: true })
    discussion.open(item())
    const field = host.content.querySelector<HTMLInputElement>('#comment-form input')!
    field.value = 'Unsent message'
    field.focus()
    field.setSelectionRange(1, 5)
    await flushPromises()

    expect(host.content.querySelector('#dialog-title')?.textContent).toBe('Closed thread')
    expect(host.content.querySelector('#comment-form')).toBeNull()
    const draft = host.content.querySelector<HTMLInputElement>('[data-closed-draft] input')!
    first.reject(new Error('offline'))
    await flushPromises()
    const more = host.content.querySelector<HTMLButtonElement>('[data-more-comments]')!
    expect(more.hidden).toBe(false)
    expect(more.textContent).toBe(i18n.global.t('common.retry'))
    expect(host.content.textContent).toContain(i18n.global.t('comment.error.fetchRepliesFailed'))
    more.click()
    more.click()
    expect(more.disabled).toBe(true)
    expect(more.hidden).toBe(false)
    expect(mocks.getComments).toHaveBeenCalledTimes(2)
    expect(mocks.get).toHaveBeenCalledOnce()
    retry.resolve({ items: [reply], has_more: false, next_cursor: null })
    await flushPromises()

    expect(host.content.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
    expect(host.content.textContent).not.toContain(
      i18n.global.t('comment.error.fetchRepliesFailed')
    )
    expect(more.hidden).toBe(true)
    expect(document.activeElement).toBe(draft)
    expect(draft.value).toBe('Unsent message')
    expect([draft.selectionStart, draft.selectionEnd]).toEqual([1, 5])
    expect(mocks.addComment).not.toHaveBeenCalled()
  })

  it('keeps loaded replies and the typed draft through a localized detail retry', async () => {
    mocks.get.mockRejectedValueOnce(new Error('detail unavailable'))
    mocks.getComments.mockResolvedValueOnce({
      items: [reply],
      has_more: true,
      next_cursor: 'page-2',
    })
    discussion.open(item())
    const input = host.content.querySelector<HTMLInputElement>('#comment-form input')!
    input.value = 'Next reply'
    input.focus()
    input.setSelectionRange(1, 4)
    await flushPromises()

    expect(host.content.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
    const retry = host.content.querySelector<HTMLButtonElement>('[data-retry-discussion]')!
    expect(retry.hidden).toBe(false)
    expect(host.content.textContent).toContain(i18n.global.t('journal.toast.discussionFailed'))
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(retry.textContent).toBe(i18n.global.t('common.retry'))
    expect(host.content.textContent).toContain(i18n.global.t('journal.toast.discussionFailed'))
    const finishDetails = delayDetails()
    retry.click()
    retry.click()
    expect(mocks.get).toHaveBeenCalledTimes(2)
    finishDetails()
    await flushPromises()

    expect(host.content.querySelector('#dialog-title')?.textContent).toBe('Loaded discussion')
    expect(host.content.textContent).not.toContain(i18n.global.t('journal.toast.discussionFailed'))
    expect(host.content.querySelectorAll('.comment-entry')).toHaveLength(1)
    expect(host.content.querySelector<HTMLButtonElement>('[data-more-comments]')!.hidden).toBe(
      false
    )
    const current = host.content.querySelector<HTMLInputElement>('#comment-form input')!
    expect(current.value).toBe('Next reply')
    expect([current.selectionStart, current.selectionEnd]).toEqual([1, 4])
    expect(document.activeElement).toBe(current)
    expect(mocks.getComments).toHaveBeenCalledOnce()
    expect(mocks.addComment).not.toHaveBeenCalled()
  })

  it('retries the failed cursor without duplicating a reply posted during pagination', async () => {
    const older = { ...reply, id: 'older', content: 'Older response' }
    const last = { ...reply, id: 'last', content: 'Last response' }
    const pending = Promise.withResolvers<never>()
    mocks.getComments
      .mockResolvedValueOnce({ items: [older], has_more: true, next_cursor: 'after-first' })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ items: [older, last], has_more: true, next_cursor: 'after-first' })
      .mockResolvedValueOnce({ items: [older, last, reply], has_more: false, next_cursor: null })
    mocks.addComment.mockResolvedValueOnce(reply)
    discussion.open(item())
    await flushPromises()
    const more = host.content.querySelector<HTMLButtonElement>('[data-more-comments]')!
    const contents = () =>
      Array.from(host.content.querySelectorAll('.comment-entry p'), (p) => p.textContent)
    more.click()
    more.click()
    submitReply()
    await flushPromises()

    expect(mocks.getComments).toHaveBeenCalledTimes(2)
    expect(mocks.addComment).toHaveBeenCalledOnce()
    expect(contents()).toEqual([older.content, reply.content])
    pending.reject(new Error('offline'))
    await flushPromises()
    expect(more.textContent).toBe(i18n.global.t('common.retry'))
    more.click()
    await flushPromises()
    expect(more.textContent).toBe(i18n.global.t('common.retry'))
    expect(contents()).toEqual([older.content, reply.content])
    more.click()
    await flushPromises()

    expect(contents()).toEqual([older.content, reply.content, last.content])
    expect(more.hidden).toBe(true)
    expect(mocks.getComments.mock.calls.map(([, params]) => params.cursor)).toEqual([
      undefined,
      'after-first',
      'after-first',
      'after-first',
    ])
    expect(mocks.get).toHaveBeenCalledOnce()
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: reply.content })
  })

  it('keeps stale retry results out of another discussion and recovers on Back', async () => {
    const retry = Promise.withResolvers<unknown>()
    const other = { ...item('Other thread'), id: '019ab001-0000-7000-8000-000000000003' }
    mocks.get
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockReturnValueOnce(retry.promise)
      .mockResolvedValueOnce({ ...other, is_closed: false })
      .mockResolvedValueOnce({ ...item('Restored'), is_closed: true })
    mocks.getComments.mockResolvedValueOnce({ items: [reply], has_more: false })
    discussion.open(item())
    await flushPromises()
    host.content.querySelector<HTMLInputElement>('#comment-form input')!.value = 'Draft here'
    host.content.querySelector<HTMLButtonElement>('[data-retry-discussion]')!.click()
    discussion.open(other)
    await flushPromises()
    retry.resolve({ ...item('Late title'), is_closed: true })
    await flushPromises()
    expect(host.content.querySelector('#dialog-title')?.textContent).toBe(other.title)
    expect(host.content.querySelector('#comment-form')).not.toBeNull()
    expect(host.content.querySelector('#journal-comments')?.textContent).toBe('')
    host.dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    await flushPromises()

    expect(host.content.querySelector('#dialog-title')?.textContent).toBe('Restored')
    expect(host.content.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
    expect(host.content.querySelector<HTMLInputElement>('[data-closed-draft] input')?.value).toBe(
      'Draft here'
    )
    expect(mocks.getComments).toHaveBeenCalledTimes(2)
    expect(mocks.get.mock.calls.map(([key]) => key)).toEqual([id, id, other.id, id])
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it.each([
    { snapshot: 'an older empty snapshot', comments: [] },
    { snapshot: 'a snapshot containing the same reply ID', comments: [reply] },
  ])('retains one submitted reply when details arrive after $snapshot', async ({ comments }) => {
    const finishDetails = delayDetails()
    mocks.getComments.mockResolvedValueOnce({ items: comments, has_more: false, next_cursor: null })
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

  it.each([
    { edit: 'retyping the original text', draft: reply.content },
    { edit: 'changing only the surrounding whitespace', draft: ' ' + reply.content + ' ' },
  ])('preserves the new draft after $edit while a reply is pending', async ({ draft }) => {
    const finishDetails = delayDetails()
    const pending = Promise.withResolvers<typeof reply>()
    mocks.addComment.mockReturnValueOnce(pending.promise)
    discussion.open(item())
    const { input } = submitReply()
    await flushPromises()
    input.value = ''
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.value = draft
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.focus()
    input.setSelectionRange(2, 5, 'backward')

    finishDetails()
    await flushPromises()
    const current = document.querySelector<HTMLInputElement>('#comment-form input')!
    pending.resolve(reply)
    await flushPromises()

    expect(current.value).toBe(draft)
    expect([current.selectionStart, current.selectionEnd]).toEqual([2, 5])
    expect(current.selectionDirection).toBe('backward')
    expect(document.activeElement).toBe(current)
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: reply.content })
    expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(1)
  })

  it('preserves a new composition even before its first input event', async () => {
    const pending = Promise.withResolvers<typeof reply>()
    mocks.addComment.mockReturnValueOnce(pending.promise)
    discussion.open(item())
    await flushPromises()
    const { input } = submitReply()
    await flushPromises()
    input.focus()
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))

    pending.resolve(reply)
    await flushPromises()

    expect(input.value).toBe(reply.content)
    expect(document.activeElement).toBe(input)
    expect(mocks.addComment).toHaveBeenCalledOnce()
  })

  it('clears the submitted draft without stealing focus from Close', async () => {
    const pending = Promise.withResolvers<typeof reply>()
    mocks.addComment.mockReturnValueOnce(pending.promise)
    discussion.open(item())
    await flushPromises()
    const { input } = submitReply()
    await flushPromises()
    const close = host.dialog.querySelector<HTMLButtonElement>('[data-close]')!
    close.focus()

    pending.resolve(reply)
    await flushPromises()

    expect(input.value).toBe('')
    expect(document.activeElement).toBe(close)
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(i18n.global.t('comment.submitSuccess'))
  })

  it('keeps a typed draft available to copy when the discussion turns out to be closed', async () => {
    mocks.get.mockResolvedValueOnce({ ...item(), is_closed: true })
    discussion.open(item())
    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    input.value = '原稿 <&> 未送信'
    input.focus()
    input.setSelectionRange(1, 4)
    await flushPromises()

    const draft = host.content.querySelector<HTMLInputElement>('[data-closed-draft] input')!
    expect(draft).not.toBeNull()
    expect(draft.readOnly).toBe(true)
    expect(draft.value).toBe('原稿 <&> 未送信')
    expect(draft.getAttribute('aria-describedby')).toBe('discussion-closed')
    expect(document.activeElement).toBe(draft)
    expect([draft.selectionStart, draft.selectionEnd]).toEqual([1, 4])
    expect(host.content.querySelector('#comment-form')).toBeNull()

    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(host.content.querySelector('[data-closed-draft] span')!.textContent).toBe(
      i18n.global.t('journal.community.draft')
    )
    expect(host.content.querySelector('#discussion-closed')!.textContent).toBe(
      i18n.global.t('journal.community.closed')
    )
    expect(document.activeElement).toBe(draft)
    expect(mocks.addComment).not.toHaveBeenCalled()
  })

  it('does not post after the discussion closes during account initialization', async () => {
    const auth = Promise.withResolvers<void>()
    mocks.ensureAccount.mockReturnValueOnce(auth.promise)
    mocks.get.mockResolvedValueOnce({ ...item(), is_closed: true })
    discussion.open(item())
    submitReply()
    await flushPromises()
    auth.resolve()
    await flushPromises()

    expect(mocks.addComment).not.toHaveBeenCalled()
    expect(host.content.querySelector<HTMLInputElement>('[data-closed-draft] input')?.value).toBe(
      reply.content
    )
  })

  it.each([true, false])('reconciles a pending reply on closure (edited: %s)', async (edited) => {
    const pending = Promise.withResolvers<typeof reply>()
    const details = Promise.withResolvers<JournalDiscussion & { is_closed: boolean }>()
    mocks.get.mockReturnValueOnce(details.promise)
    mocks.addComment.mockReturnValueOnce(pending.promise)
    discussion.open(item())
    const { input } = submitReply()
    await flushPromises()
    if (edited) {
      input.value = 'New draft'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    details.resolve({ ...item(), is_closed: true })
    await flushPromises()
    pending.resolve(reply)
    await flushPromises()

    expect(host.content.querySelector<HTMLInputElement>('[data-closed-draft] input')?.value).toBe(
      edited ? 'New draft' : undefined
    )
    expect(host.content.querySelector('#comment-form')).toBeNull()
    expect(host.content.querySelectorAll('.comment-entry')).toHaveLength(1)
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: reply.content })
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
    mocks.getComments.mockResolvedValueOnce({
      items: [{ ...reply }],
      has_more: false,
      next_cursor: null,
    })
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

  it('keeps the draft and shows the localized reply error once in the active discussion', async () => {
    const message = 'Try again in 30 seconds'
    mocks.addComment.mockRejectedValueOnce(new ApiError(message, 429))
    discussion.open(item())
    await flushPromises()
    const { input, button } = submitReply()
    await flushPromises()

    expect(input.value).toBe(reply.content)
    expect(button.disabled).toBe(false)
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(message, undefined, { type: 'error' })
  })

  function openSearchShortcut() {
    document.addEventListener(
      'journalsearch',
      () => {
        runtime.UI.openDialog(
          '<h2 id="dialog-title">Search</h2><input name="q">',
          'search-dialog',
          {
            key: 'search',
            render: vi.fn(),
          }
        )
      },
      { once: true }
    )
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))
    const query = host.content.querySelector<HTMLInputElement>('input[name="q"]')!
    query.value = 'Other search'
    query.focus()
    return query
  }

  function returnToDiscussion() {
    host.dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    return host.content.querySelector<HTMLInputElement>('#comment-form input')!
  }

  it.each(['before', 'after'])(
    'reconciles a reply confirmed %s returning from search',
    async (when) => {
      const pending = Promise.withResolvers<typeof reply>()
      mocks.addComment.mockReturnValueOnce(pending.promise)
      discussion.open(item())
      await flushPromises()
      const { input } = submitReply()
      input.focus()
      await flushPromises()
      const query = openSearchShortcut()
      if (when === 'before') pending.resolve(reply)
      await flushPromises()
      expect(document.activeElement).toBe(query)
      expect(query.value).toBe('Other search')
      expect(runtime.UI.toast).not.toHaveBeenCalled()

      const restored = returnToDiscussion()
      expect(restored.value).toBe(when === 'after' ? reply.content : '')
      expect(host.content.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(
        when === 'after'
      )
      if (when === 'after') pending.resolve(reply)
      await flushPromises()
      expect(restored.value).toBe('')
      expect(document.activeElement).toBe(restored)
      expect(host.content.querySelectorAll('.comment-entry')).toHaveLength(1)
      expect(host.content.querySelector('#journal-comments p')!.textContent).toBe(reply.content)
      restored.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await flushPromises()
      expect(mocks.addComment).toHaveBeenCalledOnce()
    }
  )

  it.each(['edited', 'failed'])(
    'keeps the %s draft and caret when returning from search',
    async (outcome) => {
      const pending = Promise.withResolvers<typeof reply>()
      mocks.addComment.mockReturnValueOnce(pending.promise)
      discussion.open(item())
      await flushPromises()
      const { input } = submitReply()
      await flushPromises()
      if (outcome === 'edited') {
        input.value = ''
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.value = reply.content
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
      input.focus()
      input.setSelectionRange(2, 6, 'backward')
      openSearchShortcut()
      if (outcome === 'edited') pending.resolve(reply)
      else pending.reject(new Error('Unavailable'))
      await flushPromises()
      const restored = returnToDiscussion()
      expect(restored.value).toBe(reply.content)
      expect([restored.selectionStart, restored.selectionEnd, restored.selectionDirection]).toEqual(
        [2, 6, 'backward']
      )
      expect(host.content.querySelectorAll('.comment-entry')).toHaveLength(
        outcome === 'edited' ? 1 : 0
      )
      expect(host.content.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(
        false
      )
      expect(mocks.addComment).toHaveBeenCalledOnce()
      expect(runtime.UI.toast).not.toHaveBeenCalled()
    }
  )

  it('does not start a POST when authentication finishes after leaving and returning', async () => {
    const auth = Promise.withResolvers<void>()
    mocks.ensureAccount.mockReturnValueOnce(auth.promise)
    discussion.open(item())
    await flushPromises()
    submitReply()
    openSearchShortcut()
    const restored = returnToDiscussion()
    auth.resolve()
    await flushPromises()
    expect(mocks.addComment).not.toHaveBeenCalled()
    expect(restored.value).toBe(reply.content)
    expect(host.content.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(
      false
    )
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it('does not send under a different account while authentication is pending', async () => {
    const auth = Promise.withResolvers<void>()
    mocks.ensureAccount.mockReturnValueOnce(auth.promise)
    discussion.open(item())
    await flushPromises()
    const { input, button } = submitReply()
    mocks.auth.user.id = 'another-user'
    auth.resolve()
    await flushPromises()
    expect(mocks.addComment).not.toHaveBeenCalled()
    expect(input.value).toBe(reply.content)
    expect(button.disabled).toBe(false)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it.each(['success', 'failure'])(
    'ignores a previous session %s after the same user signs in again',
    async (outcome) => {
      const pending = Promise.withResolvers<typeof reply>()
      mocks.addComment.mockReturnValueOnce(pending.promise)
      discussion.open(item())
      await flushPromises()
      submitReply()
      await flushPromises()
      openSearchShortcut()
      resetPrivateSessionState()
      const restored = returnToDiscussion()
      if (outcome === 'success') pending.resolve(reply)
      else pending.reject(new Error('Unavailable'))
      await flushPromises()
      expect(restored.value).toBe(reply.content)
      expect(host.content.querySelector('.comment-entry')).toBeNull()
      expect(host.content.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(
        false
      )
      expect(runtime.UI.toast).not.toHaveBeenCalled()
    }
  )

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
