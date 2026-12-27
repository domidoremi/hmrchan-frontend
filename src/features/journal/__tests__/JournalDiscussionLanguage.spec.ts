import { defineComponent, h, nextTick, reactive, shallowRef } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { createJournalRuntime, type JournalRuntime } from '../runtime'
import { useJournalDiscussion } from '../useJournalDiscussion'
import type { JournalDiscussion } from '../models'
import { createJournalTestI18n } from './journalTestI18n'
import { prepareJournalDialogHost } from './journalDialogHost'

const mocks = vi.hoisted(() => ({
  auth: {
    user: { id: 'owner' } as { id: string } | undefined,
    isAuthenticated: true,
    isInitialized: true,
  },
  resolve: vi.fn(),
  ensureAccount: vi.fn(),
  push: vi.fn(),
  get: vi.fn(),
  getComments: vi.fn(),
  addComment: vi.fn(),
  post: vi.fn(),
}))
vi.mock('@/stores', () => ({ useAuthStore: () => mocks.auth }))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mocks.push, resolve: mocks.resolve }),
}))
vi.mock('@/services/authSurface', () => ({ ensureAuthStoreLoaded: mocks.ensureAccount }))
vi.mock('@/api/client', () => ({ apiClient: { post: mocks.post } }))
vi.mock('@/api/discussionService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/discussionService')>()),
  discussionService: {
    get: mocks.get,
    getComments: mocks.getComments,
    addComment: mocks.addComment,
  },
}))
vi.mock('../models', () => ({
  discussionModel: ({ is_closed, ...item }: JournalDiscussion & { is_closed: boolean }) => ({
    ...item,
    closed: is_closed,
  }),
}))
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
const replyConfig = { signal: expect.any(AbortSignal), skipErrorToast: true }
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
  mocks.auth = reactive({ user: { id: 'owner' }, isAuthenticated: true, isInitialized: true })
  mocks.resolve.mockReturnValue({ fullPath: `/community/discussions/${id}` })
  mocks.ensureAccount.mockReset().mockResolvedValue(undefined)
  mocks.addComment.mockReset()
  mocks.post.mockReset()
  mocks.get.mockResolvedValue({ ...item(), is_closed: false })
  mocks.getComments
    .mockReset()
    .mockResolvedValue({ items: [], has_more: true, next_cursor: 'next-page' })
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
    const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
    expect(more.getAttribute('aria-disabled')).toBe('true')
    more.click()
    expect(mocks.getComments).toHaveBeenCalledOnce()
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(form.querySelector('input')).toBe(input)
    expect(submit.disabled).toBe(true)
    expect(submit.textContent).toBe(i18n.global.t('comment.reply'))
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
      id,
      { content: '作者原回复 <&>' },
      replyConfig
    )
    finish({
      user: { username: '原作者 <&>' },
      created_at: '2026-11-11T00:00:00Z',
      content: '作者原回复 <&>',
    })
    await flushPromises()
    expect(submit.disabled).toBe(false)
    expect(more.getAttribute('aria-disabled')).not.toBe('true')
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

  const olderReply = { ...reply, id: reply.id.toUpperCase(), content: 'Older reply snapshot' }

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

  it.each([
    { destination: 'the reply input', selector: '#comment-form input', returnToInput: true },
    { destination: 'the close control', selector: '[data-close]', returnToInput: false },
    { destination: 'more replies', selector: '[data-more-comments]', returnToInput: false },
    { destination: 'an unfocused page', selector: '', returnToInput: true },
  ])(
    'respects focus on $destination when a reply completes',
    async ({ selector, returnToInput }) => {
      const request = Promise.withResolvers<typeof reply>()
      mocks.addComment.mockReturnValueOnce(request.promise)
      discussion.open(item())
      await flushPromises()
      const { input, button } = submitReply()
      input.focus()
      await flushPromises()
      const target = selector ? host.dialog.querySelector<HTMLElement>(selector)! : document.body
      if (target === document.body) input.blur()
      else target.focus()
      expect(document.activeElement).toBe(target)

      request.resolve(reply)
      await flushPromises()

      expect(document.activeElement).toBe(returnToInput ? input : target)
      expect(input.value).toBe('')
      expect(button.disabled).toBe(false)
      expect(document.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
      expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
        i18n.global.t('comment.submitSuccess')
      )
    }
  )

  it('retains focus on an existing comment when a reply completes', async () => {
    const existing = {
      ...reply,
      id: '019ab001-0000-7000-8000-000000000003',
      content: 'Existing reply being read',
    }
    mocks.getComments.mockResolvedValueOnce({ items: [existing], has_more: false })
    const request = Promise.withResolvers<typeof reply>()
    mocks.addComment.mockReturnValueOnce(request.promise)
    discussion.open(item())
    await flushPromises()
    const { input, button } = submitReply()
    input.focus()
    await flushPromises()
    const focused = document.getElementById(`journal-comment-${existing.id}`)!
    focused.focus()
    expect(document.activeElement).toBe(focused)

    request.resolve(reply)
    await flushPromises()

    const restored = document.getElementById(focused.id)
    expect(restored).not.toBeNull()
    expect(document.activeElement).toBe(restored)
    expect(restored?.querySelector('p')?.textContent).toBe(existing.content)
    expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(2)
    expect(input.value).toBe('')
    expect(button.disabled).toBe(false)
  })

  function coverDiscussion() {
    runtime.UI.openDialog('<h2 id="dialog-title">Search overlay</h2>', 'search-dialog', {
      key: 'search:overlay',
      labelKey: 'common.search',
      render: vi.fn(),
    })
  }

  function returnToDiscussion() {
    document.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
  }

  it.each(['compositionend', 'change', 'input'])(
    'blocks reply submission during composition until %s and a manual submit',
    async (commit) => {
      mocks.addComment.mockResolvedValueOnce(reply)
      discussion.open(item())
      await flushPromises()
      const form = document.querySelector<HTMLFormElement>('#comment-form')!
      const input = form.querySelector('input')!
      const button = form.querySelector('button')!
      input.value = 'hou'
      if (commit === 'input') input.dispatchEvent(new InputEvent('input', { isComposing: true }))
      else {
        input.dispatchEvent(new Event('compositionstart'))
        input.dispatchEvent(new Event('input'))
      }
      form.dispatchEvent(new Event('submit', { cancelable: true }))
      await flushPromises()
      expect(mocks.ensureAccount).not.toHaveBeenCalled()
      expect(button.disabled).toBe(true)
      input.value = '候補'
      input.dispatchEvent(new Event(commit))
      await flushPromises()
      expect(button.disabled).toBe(false)
      expect(mocks.addComment).not.toHaveBeenCalled()
      button.click()
      await flushPromises()
      expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: '候補' }, replyConfig)
    }
  )

  async function finishCompositionAfterDetails(closed: boolean) {
    mocks.get.mockResolvedValueOnce({ ...item('Loaded discussion'), is_closed: closed })
    discussion.open(item())
    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    input.focus()
    input.dispatchEvent(new Event('compositionstart'))
    input.value = 'hou'
    await flushPromises()
    expect(document.querySelector('#comment-form input')).toBe(input)
    expect(document.activeElement).toBe(input)
    input.value = '候補'
    input.setSelectionRange(1, 2, 'backward')
    input.dispatchEvent(new Event('compositionend'))
    await flushPromises()
    expect(document.querySelector('#dialog-title')?.textContent).toBe('Loaded discussion')
    expect(mocks.ensureAccount).not.toHaveBeenCalled()
  }

  it('restores the draft and selection after composition delays a details refresh', async () => {
    await finishCompositionAfterDetails(false)
    const restored = document.querySelector<HTMLInputElement>('#comment-form input')!
    expect(restored.value).toBe('候補')
    expect(document.activeElement).toBe(restored)
    expect([restored.selectionStart, restored.selectionEnd, restored.selectionDirection]).toEqual([
      1,
      2,
      'backward',
    ])
  })

  it('waits for composition to end before replacing the form in a closed discussion', async () => {
    await finishCompositionAfterDetails(true)
    expect(document.querySelector('#comment-form')).toBeNull()
    expect(document.querySelector('.discussion-closed')).not.toBeNull()
  })

  it('ignores stale composition events after returning to a discussion', async () => {
    discussion.open(item())
    const previous = document.querySelector<HTMLInputElement>('#comment-form input')!
    previous.dispatchEvent(new Event('compositionstart'))
    await flushPromises()
    coverDiscussion()
    returnToDiscussion()
    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    const button = document.querySelector<HTMLButtonElement>('#comment-form button')!
    expect(button.disabled).toBe(false)
    input.dispatchEvent(new Event('compositionstart'))
    previous.dispatchEvent(new Event('compositionend'))
    expect(document.querySelector('#comment-form input')).toBe(input)
    expect(button.disabled).toBe(true)
    input.dispatchEvent(new Event('compositionend'))
    expect(button.disabled).toBe(false)
  })

  it('keeps the next composition intact when an in-flight reply finishes', async () => {
    const submission = Promise.withResolvers<typeof reply>()
    mocks.addComment.mockReturnValueOnce(submission.promise)
    discussion.open(item())
    await flushPromises()
    const { input, button } = submitReply()
    await flushPromises()
    input.dispatchEvent(new Event('compositionstart'))
    submission.resolve(reply)
    await flushPromises()
    expect(document.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
    expect(input.value).toBe(reply.content)
    expect(button.disabled).toBe(true)
    input.value = '下一條'
    input.dispatchEvent(new Event('compositionend'))
    expect(button.disabled).toBe(false)
    expect(input.value).toBe('下一條')
    expect(mocks.addComment).toHaveBeenCalledOnce()
  })

  it('aborts hidden discussion reads on close and lets an in-flight reply finish', async () => {
    const finishDetails = delayDetails()
    const page = Promise.withResolvers<unknown>()
    const submission = Promise.withResolvers<typeof reply>()
    mocks.getComments.mockReturnValueOnce(page.promise)
    mocks.addComment.mockReturnValueOnce(submission.promise)
    const entry = item()
    discussion.open(entry)
    submitReply()
    await flushPromises()
    const detailsSignal = mocks.get.mock.calls[0]![1].signal as AbortSignal
    const pageSignal = mocks.getComments.mock.calls[0]![2].signal as AbortSignal
    const replySignal = mocks.addComment.mock.calls[0]![2].signal as AbortSignal
    coverDiscussion()
    expect(detailsSignal.aborted).toBe(false)
    expect(pageSignal.aborted).toBe(false)
    host.dialog.close = () => {
      host.dialog.open = false
    }
    runtime.UI.closeDialog(true)
    expect(detailsSignal.aborted).toBe(true)
    expect(pageSignal.aborted).toBe(true)
    expect(replySignal.aborted).toBe(false)

    discussion.open(entry)
    host.dialog.dispatchEvent(new Event('close'))
    expect(mocks.get.mock.calls[1]![1].signal.aborted).toBe(false)
    expect(mocks.getComments.mock.calls[1]![2].signal.aborted).toBe(false)
    finishDetails()
    page.reject(new Error('Aborted'))
    submission.resolve(reply)
    await flushPromises()
    expect(entry.replies).toBe(1)
    expect(document.querySelector('#dialog-title')?.textContent).toBe(entry.title)
    expect(document.querySelector('.comment-entry')).toBeNull()
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it.each(['details', 'comments'] as const)(
    'keeps the discussion closed when %s settle before the native close event',
    async (completion) => {
      const finishDetails = delayDetails()
      const page = Promise.withResolvers<unknown>()
      mocks.getComments.mockReturnValueOnce(page.promise)
      discussion.open(item())
      const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length
      const content = host.content.innerHTML
      const signals = [
        mocks.get.mock.calls[0]![1].signal as AbortSignal,
        mocks.getComments.mock.calls[0]![2].signal as AbortSignal,
      ]
      // Native close() queues its close event after clearing the open state.
      host.dialog.close = () => {
        host.dialog.open = false
      }
      host.dialog.close()
      if (completion === 'details') finishDetails()
      else page.resolve({ items: [reply], has_more: false, next_cursor: null })
      await flushPromises()

      expect.soft(host.dialog.open).toBe(false)
      expect.soft(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
      expect.soft(host.content.innerHTML).toBe(content)
      expect.soft(runtime.UI.toast).not.toHaveBeenCalled()
      host.dialog.dispatchEvent(new Event('close'))
      expect(signals.every((signal) => signal.aborted)).toBe(true)
    }
  )

  it('keeps paging through refresh and back navigation until a native close', async () => {
    const finishDetails = delayDetails()
    discussion.open(item())
    await flushPromises()
    const page = Promise.withResolvers<unknown>()
    mocks.getComments.mockReturnValueOnce(page.promise)
    document.querySelector<HTMLButtonElement>('[data-more-comments]')!.click()
    const signal = mocks.getComments.mock.calls[1]![2].signal as AbortSignal
    finishDetails()
    await flushPromises()
    coverDiscussion()
    returnToDiscussion()
    expect(signal.aborted).toBe(false)
    host.dialog.close()
    expect(signal.aborted).toBe(true)
    page.reject(new Error('Aborted'))
    await flushPromises()
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it('aborts discussion reads and the pending reply on unmount', async () => {
    const finishDetails = delayDetails()
    const page = Promise.withResolvers<unknown>()
    const submission = Promise.withResolvers<typeof reply>()
    mocks.getComments.mockReturnValueOnce(page.promise)
    mocks.addComment.mockReturnValueOnce(submission.promise)
    const entry = item()
    discussion.open(entry)
    submitReply()
    await flushPromises()
    wrapper.unmount()
    expect(mocks.get.mock.calls[0]![1].signal.aborted).toBe(true)
    expect(mocks.getComments.mock.calls[0]![2].signal.aborted).toBe(true)
    expect(mocks.addComment.mock.calls[0]![2].signal.aborted).toBe(true)
    finishDetails()
    page.reject(new Error('Aborted'))
    submission.resolve(reply)
    await flushPromises()
    expect(entry.replies).toBe(0)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it.each(['success', 'failure'] as const)(
    'ignores a same-account session reset while account loading completes with %s and allows retry',
    async (completion) => {
      discussion.open(item())
      await flushPromises()
      const account = Promise.withResolvers<void>()
      mocks.ensureAccount.mockReturnValueOnce(account.promise)
      mocks.addComment.mockResolvedValue(reply)
      const initial = submitReply()
      await flushPromises()
      expect(mocks.ensureAccount).toHaveBeenCalledExactlyOnceWith({ initialize: true })
      expect(initial.button.disabled).toBe(true)

      resetPrivateSessionState()
      if (completion === 'success') account.resolve()
      else account.reject(new Error('Account temporarily unavailable'))
      await flushPromises()

      expect.soft(mocks.addComment).not.toHaveBeenCalled()
      expect.soft(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(0)
      expect.soft(initial.input.value).toBe(reply.content)
      expect.soft(initial.button.disabled).toBe(false)
      expect.soft(runtime.UI.toast).not.toHaveBeenCalled()
      expect(mocks.push).not.toHaveBeenCalled()

      mocks.addComment.mockClear()
      vi.mocked(runtime.UI.toast).mockClear()
      const retry = submitReply()
      await flushPromises()

      expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
        id,
        { content: reply.content },
        replyConfig
      )
      expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(1)
      expect(retry.input.value).toBe('')
      expect(retry.button.disabled).toBe(false)
      expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
        i18n.global.t('comment.submitSuccess')
      )
    }
  )

  it.each(['success', 'failure'] as const)(
    'ignores a pending reply completed with %s after a same-account session reset',
    async (completion) => {
      const request = Promise.withResolvers<typeof reply>()
      mocks.addComment.mockReturnValueOnce(request.promise)
      discussion.open(item())
      await flushPromises()
      const current = submitReply()
      await flushPromises()
      expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
        id,
        { content: reply.content },
        replyConfig
      )
      expect(current.button.disabled).toBe(true)

      resetPrivateSessionState()
      if (completion === 'success') request.resolve(reply)
      else request.reject(new Error('Reply temporarily unavailable'))
      await flushPromises()

      expect.soft(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(0)
      expect.soft(current.input.value).toBe(reply.content)
      expect.soft(current.button.disabled).toBe(false)
      expect.soft(runtime.UI.toast).not.toHaveBeenCalled()
      expect(mocks.push).not.toHaveBeenCalled()
    }
  )

  it.each(['account lookup', 'reply'])(
    'unlocks the draft on reset before the old %s settles',
    async (stage) => {
      const account = Promise.withResolvers<void>()
      const previous = Promise.withResolvers<typeof reply>()
      const current = Promise.withResolvers<typeof reply>()
      if (stage === 'account lookup') mocks.ensureAccount.mockReturnValueOnce(account.promise)
      else mocks.addComment.mockReturnValueOnce(previous.promise)
      mocks.addComment.mockReturnValueOnce(current.promise)
      const entry = item()
      discussion.open(entry)
      await flushPromises()
      const { input, button } = submitReply()
      await flushPromises()
      const oldSignal = mocks.addComment.mock.calls[0]?.[2]?.signal as AbortSignal | undefined
      expect(button.disabled).toBe(true)

      resetPrivateSessionState()
      expect(oldSignal?.aborted).toBe(stage === 'reply' ? true : undefined)
      expect(button.disabled).toBe(false)
      expect(input.value).toBe(reply.content)

      input.value = 'New reply'
      input.form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await flushPromises()
      expect(mocks.addComment.mock.lastCall?.[2]?.signal).toMatchObject({ aborted: false })
      expect(button.disabled).toBe(true)
      account.resolve()
      previous.resolve(reply)
      await flushPromises()
      expect(button.disabled).toBe(true)
      expect(input.value).toBe('New reply')
      expect(entry.replies).toBe(0)
      expect(runtime.UI.toast).not.toHaveBeenCalled()
      expect(mocks.addComment).toHaveBeenCalledTimes(stage === 'reply' ? 2 : 1)

      current.resolve({ ...reply, id: 'new-reply', content: 'New reply' })
      await flushPromises()
      expect(document.querySelector('#journal-comments p')?.textContent).toBe('New reply')
      expect(button.disabled).toBe(false)
      expect(input.value).toBe('')
      expect(entry.replies).toBe(1)
      expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
        i18n.global.t('comment.submitSuccess')
      )
    }
  )

  it('aborts the previous account’s reply even when the dialog was already closed', async () => {
    const previous = Promise.withResolvers<typeof reply>()
    mocks.addComment.mockReturnValueOnce(previous.promise).mockResolvedValueOnce(reply)
    const entry = item()
    discussion.open(entry)
    await flushPromises()
    submitReply()
    await flushPromises()
    const oldSignal = mocks.addComment.mock.calls[0]![2].signal as AbortSignal
    host.dialog.close()
    expect(oldSignal.aborted).toBe(false)
    mocks.auth.user = { id: 'another' }
    expect(oldSignal.aborted).toBe(true)

    discussion.open(entry)
    previous.resolve(reply)
    await flushPromises()
    expect(entry.replies).toBe(0)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
    expect(document.querySelector('.comment-entry')).toBeNull()

    submitReply()
    await flushPromises()
    expect(mocks.addComment.mock.lastCall?.[2].signal).toMatchObject({ aborted: false })
    expect(entry.replies).toBe(1)
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(i18n.global.t('comment.submitSuccess'))
  })

  it('uses the list closure until fresh details confirm that replies are open again', async () => {
    const finishDetails = delayDetails()
    discussion.open({ ...item(), closed: true })
    expect.soft(document.querySelector('#comment-form')).toBeNull()
    expect
      .soft(document.querySelector('.discussion-closed')?.textContent)
      .toBe(i18n.global.t('journal.community.closed'))

    finishDetails()
    await flushPromises()
    expect(document.querySelector('.discussion-closed')).toBeNull()
    expect(document.querySelector('#comment-form input')).not.toBeNull()
  })

  it('keeps replies and the known closure when only the detail request fails', async () => {
    mocks.get.mockRejectedValueOnce(new Error('Details unavailable'))
    mocks.getComments.mockResolvedValueOnce({ items: [reply], has_more: true, next_cursor: 'more' })
    discussion.open({ ...item(), closed: true })
    await flushPromises()

    expect.soft(document.querySelector('#comment-form')).toBeNull()
    expect.soft(document.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
    expect(document.querySelector<HTMLButtonElement>('[data-more-comments]')!.hidden).toBe(false)
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
      i18n.global.t('journal.toast.discussionFailed')
    )
  })

  it.each(['offline', 'invalid cursor'])(
    'applies a closure during account restoration even when replies are delayed and then %s',
    async (failure) => {
      const account = Promise.withResolvers<void>()
      const page = Promise.withResolvers<unknown>()
      mocks.ensureAccount.mockReturnValueOnce(account.promise)
      mocks.get.mockResolvedValueOnce({ ...item('Now closed'), is_closed: true })
      mocks.getComments.mockReturnValueOnce(page.promise)
      discussion.open(item())
      submitReply()
      await flushPromises()

      expect.soft(document.querySelector('#dialog-title')?.textContent).toBe('Now closed')
      expect.soft(document.querySelector('#comment-form')).toBeNull()
      account.resolve()
      await flushPromises()
      expect.soft(mocks.addComment).not.toHaveBeenCalled()

      if (failure === 'offline') page.reject(new Error('Offline'))
      else page.resolve({ items: [reply], has_more: true, next_cursor: null })
      await flushPromises()
      expect(document.querySelector('#comment-form')).toBeNull()
      expect(document.querySelector('#journal-comments p')).toBeNull()
      expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
        i18n.global.t('comment.error.fetchRepliesFailed')
      )
    }
  )

  it.each(['offline', 'invalid cursor'])(
    'retries only the first comment page after %s and resumes paging without losing replies',
    async (failure) => {
      if (failure === 'offline') mocks.getComments.mockRejectedValueOnce(new Error('Offline'))
      else
        mocks.getComments.mockResolvedValueOnce({
          items: [reply],
          has_more: true,
          next_cursor: null,
        })
      discussion.open(item())
      await flushPromises()
      const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
      expect(more.hidden).toBe(false)
      expect(more.textContent).toBe(i18n.global.t('common.retry'))
      expect(document.querySelector('.comment-entry')).toBeNull()

      mocks.addComment.mockResolvedValueOnce(reply)
      const { input, button } = submitReply()
      await flushPromises()
      input.value = 'Another draft'
      i18n.global.locale.value = 'ja'
      await nextTick()
      expect(more.textContent).toBe(i18n.global.t('common.retry'))
      const retry = Promise.withResolvers<unknown>()
      mocks.getComments.mockReturnValueOnce(retry.promise)
      more.focus()
      more.click()
      more.click()
      expect(button.disabled).toBe(true)
      expect(more.textContent).toBe(i18n.global.t('common.loading'))
      expect(mocks.getComments).toHaveBeenCalledTimes(2)
      expect(mocks.getComments).toHaveBeenNthCalledWith(2, id, { limit: 20 }, replyConfig)

      const first = { ...reply, id: 'first', content: 'First reply' }
      retry.resolve({
        items: [first, { ...reply, content: 'Older snapshot' }],
        has_more: true,
        next_cursor: 'more',
      })
      await flushPromises()
      expect([...document.querySelectorAll('.comment-entry p')].map((p) => p.textContent)).toEqual([
        first.content,
        reply.content,
      ])
      expect(document.activeElement).toBe(document.querySelector('.comment-entry'))
      expect(more.textContent).toBe(i18n.global.t('comment.loadMoreReplies'))
      expect(button.disabled).toBe(false)
      expect(input.value).toBe('Another draft')
      more.click()
      await flushPromises()
      expect(mocks.getComments.mock.calls[2]![1]).toEqual({ limit: 20, cursor: 'more' })
      expect(mocks.get).toHaveBeenCalledOnce()
      expect(mocks.addComment).toHaveBeenCalledOnce()
    }
  )

  it.each([
    { hasNew: true, more: false, focus: '#journal-comment-new' },
    { hasNew: false, more: true, focus: '[data-more-comments]' },
    { hasNew: false, more: false, focus: '.discussion-end' },
  ])(
    'skips an already visible reply and focuses $focus on first-page retry',
    async ({ hasNew, more, focus }) => {
      const added = { ...reply, id: 'new', content: 'New reply' }
      mocks.getComments.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({
        items: hasNew ? [olderReply, added] : [olderReply],
        has_more: more,
        next_cursor: more ? 'more' : null,
      })
      mocks.addComment.mockResolvedValueOnce(reply)
      discussion.open(item())
      await flushPromises()
      const { input } = submitReply()
      await flushPromises()
      input.value = 'Next draft'
      const retry = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
      retry.focus()
      retry.click()
      await flushPromises()

      expect(document.activeElement).toBe(document.querySelector(focus))
      expect([...document.querySelectorAll('.comment-entry p')].map((p) => p.textContent)).toEqual(
        hasNew ? [reply.content, added.content] : [reply.content]
      )
      expect(input.value).toBe('Next draft')
      expect(retry.hidden).toBe(!more)
    }
  )

  it('does not unlock an in-flight reply when the first comment request fails', async () => {
    const page = Promise.withResolvers<unknown>()
    const submission = Promise.withResolvers<unknown>()
    mocks.getComments.mockReturnValueOnce(page.promise)
    mocks.addComment.mockReturnValueOnce(submission.promise)
    discussion.open(item())
    await flushPromises()
    const { button } = submitReply()
    await flushPromises()
    page.reject(new Error('Offline'))
    await flushPromises()
    const retry = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
    expect(retry.hidden).toBe(false)
    expect(retry.getAttribute('aria-disabled')).toBe('true')
    expect(button.disabled).toBe(true)
    retry.click()
    expect(mocks.getComments).toHaveBeenCalledOnce()
    submission.resolve(reply)
    await flushPromises()
    expect(retry.getAttribute('aria-disabled')).toBe('false')
    expect(button.disabled).toBe(false)
    retry.click()
    document.querySelector<HTMLElement>('.comment-entry')!.focus()
    await flushPromises()
    expect(mocks.getComments).toHaveBeenCalledTimes(2)
    expect(document.activeElement).toBe(document.querySelector('.comment-entry'))
    expect(document.querySelector('.comment-entry p')?.textContent).toBe(reply.content)
  })

  it('restores a hidden first-page failure and focuses the end after an empty retry', async () => {
    const finishDetails = delayDetails()
    mocks.getComments.mockRejectedValueOnce(new Error('Offline'))
    discussion.open(item())
    coverDiscussion()
    await flushPromises()
    expect(runtime.UI.toast).not.toHaveBeenCalled()
    returnToDiscussion()
    const retry = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
    expect(retry.hidden).toBe(false)
    expect(retry.textContent).toBe(i18n.global.t('common.retry'))
    retry.focus()
    mocks.getComments.mockResolvedValueOnce({ items: [], has_more: false, next_cursor: null })
    retry.click()
    await flushPromises()
    expect(retry.hidden).toBe(true)
    expect(document.activeElement).toBe(document.querySelector('.discussion-end'))
    finishDetails()
    await flushPromises()
    expect(document.querySelector<HTMLElement>('.discussion-end')!.hidden).toBe(false)
    expect(document.activeElement).toBe(document.querySelector('.discussion-end'))
  })

  it('keeps retry available after repeated failures and respects focus moved to the draft', async () => {
    mocks.getComments
      .mockRejectedValueOnce(new Error('Offline'))
      .mockRejectedValueOnce(new Error('Offline'))
    discussion.open(item())
    await flushPromises()
    const retry = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
    retry.focus()
    retry.click()
    await flushPromises()
    expect(retry.hidden).toBe(false)
    expect(retry.getAttribute('aria-busy')).toBe('false')
    expect(retry.textContent).toBe(i18n.global.t('common.retry'))
    expect(document.activeElement).toBe(retry)
    mocks.getComments.mockResolvedValueOnce({ items: [reply], has_more: false, next_cursor: null })
    retry.click()
    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    input.focus()
    await flushPromises()
    expect(document.querySelector('.comment-entry p')?.textContent).toBe(reply.content)
    expect(document.activeElement).toBe(input)
  })

  it.each(['[data-more-comments]', '.comment-entry', '.discussion-end'])(
    'retains focus on %s when details arrive after comments',
    async (selector) => {
      const finishDetails = delayDetails()
      discussion.open(item())
      await flushPromises()
      const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
      more.focus()
      if (selector !== '[data-more-comments]') {
        mocks.getComments.mockResolvedValueOnce({
          items: selector === '.comment-entry' ? [reply] : [],
          has_more: false,
          next_cursor: null,
        })
        more.click()
        await flushPromises()
      }
      expect(document.activeElement).toBe(document.querySelector(selector))
      finishDetails()
      await flushPromises()
      expect(document.querySelector('#dialog-title')?.textContent).toBe('Loaded discussion')
      expect(document.activeElement).toBe(document.querySelector(selector))
    }
  )

  it('does not count or clear an unconfirmed reply when the receipt omits its text', async () => {
    const { discussionService } =
      await vi.importActual<typeof import('@/api/discussionService')>('@/api/discussionService')
    mocks.addComment.mockImplementationOnce(discussionService.addComment)
    mocks.post.mockResolvedValueOnce({ id: 'created' })
    const entry = item()
    discussion.open(entry)
    await flushPromises()
    const current = submitReply()
    await flushPromises()

    expect(mocks.post).toHaveBeenCalledOnce()
    expect(current.input.value).toBe(reply.content)
    expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(0)
    expect(entry.replies).toBe(0)
    expect(current.button.disabled).toBe(false)
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
      i18n.global.t('comment.error.addUnconfirmed')
    )
  })

  it('reports a current reply failure and keeps the draft available for retry', async () => {
    mocks.addComment.mockRejectedValueOnce(new Error('Reply temporarily unavailable'))
    const entry = item()
    discussion.open(entry)
    await flushPromises()
    const current = submitReply()
    await flushPromises()

    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
      id,
      { content: reply.content },
      replyConfig
    )
    expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(0)
    expect(current.input.value).toBe(reply.content)
    expect(entry.replies).toBe(0)
    expect(current.button.disabled).toBe(false)
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
      i18n.global.t('comment.error.addFailed')
    )
    expect(mocks.push).not.toHaveBeenCalled()
  })

  const replyAccess = () => document.querySelector<HTMLButtonElement>('[data-reply-access]')!

  it('asks guests to sign in before typing and returns them to the same discussion', async () => {
    mocks.auth.user = undefined
    mocks.auth.isAuthenticated = false
    const finishDetails = delayDetails()
    discussion.open(item())
    await flushPromises()

    expect.soft(document.querySelector('#comment-form input')).toBeNull()
    expect.soft(mocks.push).not.toHaveBeenCalled()
    expect.soft(mocks.addComment).not.toHaveBeenCalled()
    expect.soft(mocks.ensureAccount).not.toHaveBeenCalled()
    expect(host.dialog.open).toBe(true)
    const signIn = replyAccess()
    expect(signIn?.textContent).toBe(i18n.global.t('nav.login'))
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(replyAccess()).toBe(signIn)
    expect(signIn.textContent).toBe(i18n.global.t('nav.login'))
    signIn.focus()
    finishDetails()
    await flushPromises()
    expect(replyAccess()).toBe(document.activeElement)
    replyAccess().click()
    await flushPromises()

    expect(mocks.resolve).toHaveBeenCalledWith({ name: 'discussion-detail', params: { id } })
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith({
      path: '/login',
      query: { redirect: `/community/discussions/${id}` },
    })
    expect(host.dialog.open).toBe(false)
  })

  it('retries unavailable session restoration before enabling manual reply submission', async () => {
    mocks.auth.user = undefined
    mocks.auth.isAuthenticated = false
    mocks.auth.isInitialized = false
    const account = Promise.withResolvers<void>()
    mocks.ensureAccount.mockReturnValueOnce(account.promise)
    mocks.addComment.mockResolvedValue(reply)
    discussion.open(item())
    await flushPromises()
    expect.soft(mocks.ensureAccount).toHaveBeenCalledExactlyOnceWith({ initialize: true })
    expect.soft(document.querySelector('#comment-form input')).toBeNull()
    expect.soft(replyAccess()?.getAttribute('aria-disabled')).toBe('true')
    account.resolve()
    await flushPromises()

    expect.soft(document.querySelector('#comment-form input')).toBeNull()
    expect.soft(mocks.push).not.toHaveBeenCalled()
    expect.soft(mocks.addComment).not.toHaveBeenCalled()
    const retry = replyAccess()
    expect(retry?.textContent).toBe(i18n.global.t('common.retry'))
    const restored = Promise.withResolvers<void>()
    mocks.ensureAccount.mockReturnValueOnce(restored.promise)
    retry.focus()
    retry.click()
    resetPrivateSessionState()
    mocks.auth.user = { id: 'owner' }
    mocks.auth.isAuthenticated = true
    mocks.auth.isInitialized = true
    restored.resolve()
    await flushPromises()

    const input = document.querySelector('#comment-form input')
    expect(input).toBe(document.activeElement)
    expect(mocks.addComment).not.toHaveBeenCalled()
    expect(mocks.push).not.toHaveBeenCalled()
    submitReply()
    await flushPromises()
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
      id,
      { content: reply.content },
      replyConfig
    )
  })

  it('keeps a reply copyable after losing the session without passing it to another account', async () => {
    discussion.open(item())
    await flushPromises()
    document.querySelector<HTMLInputElement>('#comment-form input')!.value = reply.content
    mocks.auth.user = undefined
    mocks.auth.isAuthenticated = false
    await nextTick()

    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    expect.soft(input.value).toBe(reply.content)
    expect.soft(input.readOnly).toBe(true)
    expect.soft(replyAccess()?.textContent).toBe(i18n.global.t('nav.login'))
    input.form?.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect.soft(mocks.addComment).not.toHaveBeenCalled()
    expect.soft(mocks.push).not.toHaveBeenCalled()
    expect(host.dialog.open).toBe(true)

    mocks.auth.user = { id: 'another' }
    mocks.auth.isAuthenticated = true
    await nextTick()
    const newInput = document.querySelector<HTMLInputElement>('#comment-form input')!
    expect(newInput.value).toBe('')
    expect(newInput.readOnly).toBe(false)
  })

  it('finishes input composition before showing the sign-in prompt when the session ends', async () => {
    discussion.open(item())
    await flushPromises()
    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    input.focus()
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    input.value = '候'
    mocks.auth.user = undefined
    mocks.auth.isAuthenticated = false
    await nextTick()

    expect(document.querySelector('#comment-form input')).toBe(input)
    input.form?.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(mocks.addComment).not.toHaveBeenCalled()
    input.value = '候補'
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    await flushPromises()

    const readOnly = document.querySelector<HTMLInputElement>('#comment-form input')!
    expect(readOnly.value).toBe('候補')
    expect(readOnly.readOnly).toBe(true)
    expect(readOnly).toBe(document.activeElement)
    expect(replyAccess().textContent).toBe(i18n.global.t('nav.login'))
  })

  it('does not restore the previous account’s draft from the dialog trail', async () => {
    discussion.open(item())
    await flushPromises()
    document.querySelector<HTMLInputElement>('#comment-form input')!.value = reply.content
    coverDiscussion()
    mocks.auth.user = { id: 'another' }
    await nextTick()
    returnToDiscussion()
    await flushPromises()

    expect(document.querySelector<HTMLInputElement>('#comment-form input')?.value).toBe('')
  })

  it('keeps the draft when returning to a hidden reply completed after a same-account session reset', async () => {
    const request = Promise.withResolvers<typeof reply>()
    mocks.addComment.mockReturnValueOnce(request.promise)
    const entry = item()
    discussion.open(entry)
    await flushPromises()
    submitReply()
    await flushPromises()
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
      id,
      { content: reply.content },
      replyConfig
    )
    coverDiscussion()
    const overlay = document.querySelector('#dialog-title')!

    resetPrivateSessionState()
    request.resolve(reply)
    await flushPromises()

    expect(entry.replies).toBe(0)
    expect(document.querySelector('#dialog-title')).toBe(overlay)
    expect(document.querySelector('#journal-comments')).toBeNull()
    expect(runtime.UI.toast).not.toHaveBeenCalled()
    returnToDiscussion()
    await flushPromises()

    expect(document.querySelector('#dialog-title')!.textContent).toBe(item().title)
    expect.soft(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(0)
    expect
      .soft(document.querySelector<HTMLInputElement>('#comment-form input')!.value)
      .toBe(reply.content)
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(false)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
    expect(mocks.addComment).toHaveBeenCalledOnce()
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('keeps details received while hidden and renders them when returning', async () => {
    const finishDetails = delayDetails()
    mocks.getComments.mockResolvedValueOnce({
      items: [reply],
      has_more: true,
      next_cursor: 'hidden-page',
    })
    discussion.open(item())
    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    input.value = 'Draft kept in the discussion trail'
    coverDiscussion()
    const overlay = document.querySelector('#dialog-title')!

    finishDetails()
    await flushPromises()

    expect(document.querySelector('#dialog-title')).toBe(overlay)
    expect(overlay.textContent).toBe('Search overlay')
    expect(document.querySelector('#journal-comments')).toBeNull()
    expect(runtime.UI.toast).not.toHaveBeenCalled()
    returnToDiscussion()
    await flushPromises()

    expect(document.querySelector('#dialog-title')!.textContent).toBe('Loaded discussion')
    expect(document.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
    expect(document.querySelector<HTMLInputElement>('#comment-form input')!.value).toBe(
      'Draft kept in the discussion trail'
    )
    expect(document.querySelector<HTMLButtonElement>('[data-more-comments]')!.hidden).toBe(false)
    expect(mocks.get).toHaveBeenCalledOnce()
    expect(mocks.getComments).toHaveBeenCalledOnce()
    document.querySelector<HTMLButtonElement>('[data-more-comments]')!.click()
    await flushPromises()
    expect(mocks.getComments.mock.calls[1]![1]).toEqual({ limit: 20, cursor: 'hidden-page' })
  })

  it.each(['before returning', 'after returning'])(
    'keeps a comment page completed %s and enables reply submission',
    async (completion) => {
      const first = { ...reply, id: 'first-reply', content: 'First reply' }
      const next = { ...reply, id: 'next-reply', content: 'Next reply' }
      let finishPage!: (value: unknown) => void
      mocks.getComments
        .mockResolvedValueOnce({ items: [first], has_more: true, next_cursor: 'next-page' })
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finishPage = resolve
          })
        )
      mocks.addComment.mockResolvedValueOnce(reply)
      discussion.open(item())
      await flushPromises()
      document.querySelector<HTMLButtonElement>('[data-more-comments]')!.click()
      coverDiscussion()

      if (completion === 'after returning') returnToDiscussion()
      finishPage({ items: [next], has_more: false, next_cursor: null })
      await flushPromises()
      expect(document.querySelector('#dialog-title')!.textContent).toBe(
        completion === 'before returning' ? 'Search overlay' : item().title
      )
      if (completion === 'before returning') returnToDiscussion()

      expect(
        [...document.querySelectorAll('#journal-comments .comment-entry p')].map(
          (node) => node.textContent
        )
      ).toEqual([first.content, next.content])
      expect(document.querySelector<HTMLButtonElement>('[data-more-comments]')!.hidden).toBe(true)
      expect(document.querySelector<HTMLElement>('.discussion-end')?.hidden).toBe(false)
      expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(
        false
      )
      submitReply()
      await flushPromises()
      expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
        id,
        { content: reply.content },
        replyConfig
      )
      expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(3)
    }
  )

  it('keeps paging feedback localized and preserves the draft and focus for retry', async () => {
    discussion.open(item())
    await flushPromises()
    const page = Promise.withResolvers<unknown>()
    mocks.getComments.mockReturnValueOnce(page.promise)
    const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
    const submit = document.querySelector<HTMLButtonElement>('#comment-form button')!
    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    input.value = 'Draft reply'
    more.focus()
    more.click()
    expect(submit.disabled).toBe(true)
    expect(more.getAttribute('aria-disabled')).toBe('true')
    expect(more.getAttribute('aria-busy')).toBe('true')
    expect(more.textContent).toBe(i18n.global.t('common.loading'))
    more.click()
    expect(mocks.getComments).toHaveBeenCalledTimes(2)

    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(more.textContent).toBe(i18n.global.t('common.loading'))
    page.reject(new Error('Offline'))
    await flushPromises()
    expect(more.getAttribute('aria-disabled')).not.toBe('true')
    expect(more.getAttribute('aria-busy')).not.toBe('true')
    expect(more.textContent).toBe(i18n.global.t('comment.loadMoreReplies'))
    expect(document.activeElement).toBe(more)
    expect(input.value).toBe('Draft reply')
    expect(submit.disabled).toBe(false)

    mocks.getComments.mockResolvedValueOnce({ items: [reply], has_more: false, next_cursor: null })
    more.click()
    await flushPromises()
    expect(more.hidden).toBe(true)
    expect(document.activeElement).toBe(document.querySelector('.comment-entry'))
    expect(submit.disabled).toBe(false)
    expect(input.value).toBe('Draft reply')
  })

  it('keeps the first spelling of a reply UUID without folding ordinary comment IDs', async () => {
    mocks.getComments.mockResolvedValueOnce({
      items: [reply, olderReply, { ...reply, id: 'legacy' }, { ...reply, id: 'LEGACY' }],
      has_more: false,
    })
    discussion.open(item())
    await flushPromises()
    expect([...document.querySelectorAll('.comment-entry')].map((node) => node.id)).toEqual([
      'journal-comment-' + reply.id,
      'journal-comment-legacy',
      'journal-comment-LEGACY',
    ])
    expect(document.querySelector('.comment-entry p')?.textContent).toBe(reply.content)
  })

  it('focuses the first new reply and then the localized end message on a duplicate-only page', async () => {
    const next = { ...reply, id: 'next', content: 'Next reply' }
    mocks.getComments
      .mockResolvedValueOnce({ items: [reply], has_more: true, next_cursor: 'a' })
      .mockResolvedValueOnce({ items: [olderReply, next], has_more: true, next_cursor: 'b' })
      .mockResolvedValueOnce({ items: [next, olderReply], has_more: true, next_cursor: 'c' })
      .mockResolvedValueOnce({ items: [olderReply], has_more: false, next_cursor: null })
    discussion.open(item())
    await flushPromises()
    const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
    const first = document.querySelector('.comment-entry')
    more.focus()
    more.click()
    await flushPromises()
    expect(document.querySelector('.comment-entry')).toBe(first)
    expect(document.activeElement?.querySelector('p')?.textContent).toBe(next.content)
    expect(more.hidden).toBe(false)

    more.focus()
    more.click()
    await flushPromises()
    expect(document.activeElement).toBe(more)
    expect(more.hidden).toBe(false)
    expect(document.querySelector<HTMLElement>('.discussion-end')?.hidden).toBe(true)
    more.click()
    await flushPromises()
    expect(more.hidden).toBe(true)
    expect(document.querySelectorAll('.comment-entry')).toHaveLength(2)
    const end = document.querySelector('.discussion-dialog [role="status"]')!
    expect(document.activeElement).toBe(end)
    expect(end.hasAttribute('hidden')).toBe(false)
    expect(end.textContent).toBe(i18n.global.t('common.noMoreItems'))
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(document.activeElement).toBe(end)
    expect(end.textContent).toBe(i18n.global.t('common.noMoreItems'))
  })

  it.each(['#comment-form input', '[data-close]'])(
    'keeps focus on %s when a page arrives',
    async (selector) => {
      discussion.open(item())
      await flushPromises()
      const page = Promise.withResolvers<unknown>()
      mocks.getComments.mockReturnValueOnce(page.promise)
      const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
      more.focus()
      more.click()
      const destination = document.querySelector<HTMLElement>(selector)!
      destination.focus()
      page.resolve({ items: [reply], has_more: false, next_cursor: null })
      await flushPromises()
      expect(document.querySelector('.comment-entry p')?.textContent).toBe(reply.content)
      expect(document.activeElement).toBe(destination)
    }
  )

  it('re-enables reply submission after returning to a failed comment page', async () => {
    let failPage!: (cause: Error) => void
    mocks.getComments
      .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'next-page' })
      .mockReturnValueOnce(
        new Promise((_, reject) => {
          failPage = reject
        })
      )
    mocks.addComment.mockResolvedValueOnce(reply)
    discussion.open(item())
    await flushPromises()
    document.querySelector<HTMLButtonElement>('[data-more-comments]')!.click()
    coverDiscussion()
    returnToDiscussion()
    const button = document.querySelector<HTMLButtonElement>('#comment-form button')!
    expect(button.disabled).toBe(true)
    expect(document.querySelector('[data-more-comments]')!.textContent).toBe(
      i18n.global.t('common.loading')
    )

    failPage(new Error('Comment page unavailable'))
    await flushPromises()

    expect(button.disabled).toBe(false)
    expect(document.querySelector<HTMLButtonElement>('[data-more-comments]')!.hidden).toBe(false)
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
      i18n.global.t('comment.error.fetchRepliesFailed')
    )
    submitReply()
    await flushPromises()
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
      id,
      { content: reply.content },
      replyConfig
    )
    expect(document.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
  })

  it.each([
    { start: 4, end: 4, direction: 'none' as const, focused: true },
    { start: 2, end: 7, direction: 'backward' as const, focused: true },
    { start: 1, end: 5, direction: 'forward' as const, focused: false },
  ])(
    'preserves the draft selection when details arrive: $direction, focused=$focused',
    async ({ start, end, direction, focused }) => {
      const finishDetails = delayDetails()
      discussion.open(item())
      const input = document.querySelector<HTMLInputElement>('#comment-form input')!
      const draft = 'An unfinished reply'
      input.value = draft
      input.focus()
      input.setSelectionRange(start, end, direction)
      if (!focused) host.dialog.querySelector<HTMLButtonElement>('[data-close]')!.focus()

      finishDetails()
      await flushPromises()

      const restored = document.querySelector<HTMLInputElement>('#comment-form input')!
      expect(restored.value).toBe(draft)
      expect([restored.selectionStart, restored.selectionEnd, restored.selectionDirection]).toEqual(
        [start, end, direction]
      )
      expect(document.activeElement).toBe(
        focused ? restored : host.dialog.querySelector('[data-close]')
      )
    }
  )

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
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
      id,
      { content: reply.content },
      replyConfig
    )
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

    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
      id,
      { content: reply.content },
      replyConfig
    )
    expect.soft(button.disabled).toBe(false)
    expect.soft(input.value).toBe('')
    expect.soft(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(1)
    expect(document.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(i18n.global.t('comment.submitSuccess'))
  })

  it.each([
    { draft: reply.content, expected: '', completion: 'before returning' },
    { draft: 'A newer draft', expected: 'A newer draft', completion: 'before returning' },
    { draft: reply.content, expected: '', completion: 'after returning' },
    { draft: 'A newer draft', expected: 'A newer draft', completion: 'after returning' },
  ])(
    'keeps a reply completed $completion with draft "$draft"',
    async ({ draft, expected, completion }) => {
      let finishReply!: (value: unknown) => void
      mocks.addComment.mockReturnValueOnce(
        new Promise((resolve) => {
          finishReply = resolve
        })
      )
      const entry = item()
      discussion.open(entry)
      await flushPromises()
      submitReply()
      await flushPromises()
      document.querySelector<HTMLInputElement>('#comment-form input')!.value = draft

      coverDiscussion()
      if (completion === 'after returning') returnToDiscussion()
      const currentHeading = document.querySelector('#dialog-title')!
      const currentButton = document.querySelector<HTMLButtonElement>('#comment-form button')
      expect(currentButton?.disabled).toBe(completion === 'after returning' ? true : undefined)
      finishReply(reply)
      await flushPromises()

      expect(entry.replies).toBe(1)
      expect(document.querySelector('#dialog-title')).toBe(currentHeading)
      expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(
        completion === 'before returning' ? 0 : 1
      )
      const expectedToasts =
        completion === 'before returning' ? [] : [[i18n.global.t('comment.submitSuccess')]]
      expect(vi.mocked(runtime.UI.toast).mock.calls).toEqual(expectedToasts)
      if (completion === 'before returning') returnToDiscussion()
      await flushPromises()

      expect(document.querySelector('#dialog-title')!.textContent).toBe(item().title)
      expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(1)
      expect(document.querySelector('#journal-comments p')!.textContent).toBe(reply.content)
      expect(document.querySelector<HTMLInputElement>('#comment-form input')!.value).toBe(expected)
      expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(
        false
      )
      expect(vi.mocked(runtime.UI.toast).mock.calls).toEqual(expectedToasts)
      expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
        id,
        { content: reply.content },
        replyConfig
      )
    }
  )

  it('keeps one reply when the initial snapshot contains its ID before the POST completes', async () => {
    const finishDetails = delayDetails()
    let finishReply!: (value: unknown) => void
    mocks.getComments.mockResolvedValueOnce({
      items: [olderReply],
      has_more: false,
      next_cursor: null,
    })
    mocks.addComment.mockReturnValueOnce(
      new Promise((resolve) => {
        finishReply = resolve
      })
    )
    const entry = { ...item(), replies: 4 }
    discussion.open(entry)
    await flushPromises()
    submitReply()
    await flushPromises()

    finishDetails()
    await flushPromises()
    expect(document.querySelector('#dialog-title')!.textContent).toBe('Loaded discussion')
    expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(1)
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(true)
    expect(runtime.UI.toast).not.toHaveBeenCalled()

    const focused = document.querySelector<HTMLElement>('.comment-entry')!
    focused.focus()
    finishReply(reply)
    await flushPromises()
    expect(document.activeElement?.id).toBe(focused.id)
    expect(entry.replies).toBe(5)
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
      id,
      { content: reply.content },
      replyConfig
    )
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(i18n.global.t('comment.submitSuccess'))
    expect(document.querySelector<HTMLInputElement>('#comment-form input')!.value).toBe('')
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(false)
    expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(1)
    expect(document.querySelector('#journal-comments p')!.textContent).toBe(reply.content)
  })

  it('counts each confirmed reply once across delayed snapshots and reopening the same row', async () => {
    const entry = reactive({ ...item(), replies: 4 })
    const finishDetails = delayDetails()
    const page = Promise.withResolvers<{ items: (typeof reply)[]; has_more: boolean }>()
    mocks.getComments.mockReturnValueOnce(page.promise)
    mocks.addComment
      .mockResolvedValueOnce(reply)
      .mockResolvedValueOnce({ ...reply, id: olderReply.id })
    discussion.open(entry)
    submitReply()
    await flushPromises()
    expect(entry.replies).toBe(5)
    finishDetails()
    page.resolve({ items: [reply], has_more: false })
    await flushPromises()
    expect(entry.replies).toBe(5)
    runtime.UI.closeDialog(true)
    discussion.open(entry)
    await flushPromises()
    submitReply()
    await flushPromises()
    expect(mocks.addComment).toHaveBeenCalledTimes(2)
    expect(entry.replies).toBe(5)
    mocks.addComment.mockResolvedValueOnce({ ...reply, id: 'second' })
    submitReply()
    await flushPromises()
    expect(entry.replies).toBe(6)
  })

  it('ignores a stale cursor when the first comment page is the last', async () => {
    mocks.getComments.mockResolvedValueOnce({ items: [reply], has_more: false, next_cursor: 'old' })
    discussion.open(item())
    await flushPromises()

    const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
    expect(more.hidden).toBe(true)
    expect(document.querySelector<HTMLElement>('.discussion-end')?.hidden).toBe(true)
    more.click()
    expect(mocks.getComments).toHaveBeenCalledOnce()
    expect(document.querySelector('#journal-comments p')?.textContent).toBe(reply.content)
  })

  it.each(['page-a', 'page-b', '   ', null])(
    'keeps the last valid comment page and retries after an invalid cursor %j',
    async (invalid) => {
      const second = { ...reply, id: 'second', content: 'Second reply' }
      const rejected = { ...reply, id: 'invalid', content: 'Invalid page' }
      const last = { ...reply, id: 'last', content: 'Last reply' }
      mocks.getComments
        .mockResolvedValueOnce({ items: [reply], has_more: true, next_cursor: 'page-a' })
        .mockResolvedValueOnce({ items: [second], has_more: true, next_cursor: 'page-b' })
        .mockResolvedValueOnce({ items: [rejected], has_more: true, next_cursor: invalid })
      discussion.open(item())
      await flushPromises()
      const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
      const contents = () =>
        [...document.querySelectorAll('#journal-comments p')].map((p) => p.textContent)
      more.click()
      await flushPromises()
      more.click()
      await flushPromises()

      expect(contents()).toEqual([reply.content, second.content])
      expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
        i18n.global.t('comment.error.fetchRepliesFailed')
      )
      expect(more.hidden).toBe(false)
      mocks.getComments.mockResolvedValueOnce({
        items: [last],
        has_more: false,
        next_cursor: 'page-b',
      })
      more.click()
      await flushPromises()

      expect(mocks.getComments.mock.calls.map(([, params]) => params.cursor)).toEqual([
        undefined,
        'page-a',
        'page-b',
        'page-b',
      ])
      expect(contents()).toEqual([reply.content, second.content, last.content])
      expect(more.hidden).toBe(true)
    }
  )

  it('keeps one copy of loaded and submitted replies across overlapping comment pages', async () => {
    const first = { ...reply, id: 'first-reply', content: 'Already loaded reply' }
    const next = { ...reply, id: 'next-reply', content: 'Next page reply' }
    mocks.getComments
      .mockResolvedValueOnce({ items: [first], has_more: true, next_cursor: 'next-page' })
      .mockResolvedValueOnce({
        items: [first, { ...reply, content: 'Older reply snapshot' }, next, next],
        has_more: false,
        next_cursor: null,
      })
    mocks.addComment.mockResolvedValueOnce(reply)
    discussion.open(item())
    await flushPromises()
    submitReply()
    await flushPromises()
    expect(document.querySelectorAll('#journal-comments .comment-entry')).toHaveLength(2)

    document.querySelector<HTMLButtonElement>('[data-more-comments]')!.click()
    await flushPromises()

    expect(mocks.getComments).toHaveBeenNthCalledWith(
      2,
      id,
      { limit: 20, cursor: 'next-page' },
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )
    expect(
      [...document.querySelectorAll('#journal-comments .comment-entry p')].map(
        (node) => node.textContent
      )
    ).toEqual([first.content, reply.content, next.content])
    expect(document.querySelector<HTMLButtonElement>('[data-more-comments]')!.hidden).toBe(true)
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
      [id, { content: reply.content }, replyConfig],
      [nextDiscussion.id, { content: reply.content }, replyConfig],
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
