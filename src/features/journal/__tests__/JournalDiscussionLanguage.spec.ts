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
  auth: { user: { id: 'owner' as string | undefined }, isAuthenticated: true, isInitialized: true },
  ensureAccount: vi.fn(),
  push: vi.fn(),
  get: vi.fn(),
  getComments: vi.fn(),
  addComment: vi.fn(),
}))
vi.mock('@/stores', () => ({ useAuthStore: () => mocks.auth }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ fullPath: '/community' }),
  useRouter: () => ({ push: mocks.push }),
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
const reply = (id: string) => ({ id, user: { username: '作者' }, created_at: '', content: id })
const replyTexts = () =>
  Array.from(document.querySelectorAll('#journal-comments p'), (p) => p.textContent)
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
  mocks.ensureAccount.mockResolvedValue(undefined)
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
  it.each(['success', 'failure'] as const)(
    'keeps close focus and the reply draft after detail load %s',
    async (outcome) => {
      const detail = Promise.withResolvers<unknown>()
      mocks.get.mockReturnValueOnce(detail.promise)
      discussion.open(item())
      const input = document.querySelector<HTMLInputElement>('#comment-form input')!
      input.value = 'Unsent reply'
      input.setSelectionRange(2, 5)
      const close = host.dialog.querySelector<HTMLButtonElement>('[data-close]')!
      close.focus()
      host.content.scrollTop = 120

      if (outcome === 'success') detail.resolve({ ...item(), is_closed: false })
      else detail.reject(new Error('Offline'))
      await flushPromises()

      const restored = document.querySelector<HTMLInputElement>('#comment-form input')!
      expect(document.activeElement).toBe(close)
      expect(restored.value).toBe('Unsent reply')
      expect([restored.selectionStart, restored.selectionEnd]).toEqual([2, 5])
      expect(host.content.scrollTop).toBe(120)
      expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(
        outcome === 'failure'
      )
    }
  )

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
    const restored = document.querySelector<HTMLInputElement>('#comment-form input')!
    expect(restored.value).toBe('まだ送信しない草稿 <&>')
    expect(document.activeElement).toBe(restored)
    expect([restored.selectionStart, restored.selectionEnd]).toEqual([2, 5])
    expect(document.querySelector('#comment-form button')!.textContent).toBe(
      i18n.global.t('comment.reply')
    )
  })

  it('allows drafting but waits for the first page of replies before enabling submission', async () => {
    const page = Promise.withResolvers<unknown>()
    mocks.getComments.mockReturnValueOnce(page.promise)
    discussion.open(item())
    await flushPromises()
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    form.querySelector('input')!.value = '先写草稿'
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(mocks.ensureAccount).not.toHaveBeenCalled()
    const button = form.querySelector('button')!
    expect(button.disabled).toBe(true)
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(button.textContent).toBe(i18n.global.t('common.loading'))

    page.resolve({ items: [], has_more: false })
    await flushPromises()
    expect(document.querySelector<HTMLInputElement>('#comment-form input')!.value).toBe('先写草稿')
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(false)
    expect(mocks.addComment).not.toHaveBeenCalled()
  })

  it('resumes an interrupted discussion load on back and ignores the earlier result', async () => {
    const first = Promise.withResolvers<unknown>()
    mocks.get.mockReturnValueOnce(first.promise).mockResolvedValueOnce(item('刷新后的讨论'))
    discussion.open(item())
    document.querySelector<HTMLInputElement>('#comment-form input')!.value = '未发送草稿'
    runtime.UI.openDialog('<h2 id="dialog-title">新弹窗</h2>', 'other-dialog', {
      key: 'other',
      render: vi.fn(),
    })
    expect(mocks.get.mock.calls[0]?.[1].signal.aborted).toBe(true)
    host.dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    await flushPromises()
    expect(mocks.get).toHaveBeenCalledTimes(2)
    first.resolve({ ...item('旧数据'), is_closed: true })
    await flushPromises()
    expect(document.querySelector('#dialog-title')!.textContent).toBe('刷新后的讨论')
    expect(document.querySelector<HTMLInputElement>('#comment-form input')!.value).toBe(
      '未发送草稿'
    )
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(false)
  })

  it('retries a failed discussion without sending or losing the draft', async () => {
    const detail = Promise.withResolvers<unknown>()
    mocks.get.mockReturnValueOnce(detail.promise)
    discussion.open(item())
    document.querySelector<HTMLInputElement>('#comment-form input')!.value = '重试时保留'
    detail.reject(new Error('Unavailable'))
    await flushPromises()
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    expect(form.querySelector('button')!.disabled).toBe(true)
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(mocks.ensureAccount).not.toHaveBeenCalled()
    i18n.global.locale.value = 'ja'
    await nextTick()
    const retry = document.querySelector<HTMLButtonElement>('[data-discussion-retry]')!
    expect(retry.textContent).toBe(i18n.global.t('common.retry'))
    expect(host.content.textContent).toContain(i18n.global.t('journal.toast.discussionFailed'))
    retry.click()
    retry.click()
    await flushPromises()
    expect(mocks.get).toHaveBeenCalledTimes(2)
    expect(mocks.getComments).toHaveBeenCalledTimes(2)
    expect(document.querySelector('[data-discussion-retry]')).toBeNull()
    expect(document.querySelector<HTMLInputElement>('#comment-form input')!.value).toBe(
      '重试时保留'
    )
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(false)
    expect(mocks.addComment).not.toHaveBeenCalled()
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
    expect(submit.getAttribute('aria-busy')).toBe('true')
    const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
    expect(more.getAttribute('aria-disabled')).toBe('true')
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(form.querySelector('input')).toBe(input)
    expect(submit.disabled).toBe(true)
    expect(submit.textContent).toBe(i18n.global.t('common.loading'))
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
      id,
      { content: '作者原回复 <&>' },
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )
    finish({
      user: { username: '原作者 <&>' },
      created_at: '2026-11-11T00:00:00Z',
      content: '作者原回复 <&>',
    })
    await flushPromises()
    expect(submit.disabled).toBe(false)
    expect(submit.hasAttribute('aria-busy')).toBe(false)
    expect(submit.textContent).toBe(i18n.global.t('comment.reply'))
    expect(more.disabled).toBe(false)
    expect(input.value).toBe('')
    expect(document.querySelector('#journal-comments')!.textContent).toContain('作者原回复 <&>')
    expect(document.querySelector('#journal-comments')!.textContent).toContain('原作者 <&>')
    expect(runtime.UI.toast).toHaveBeenCalledWith(i18n.global.t('comment.submitSuccess'))
  })

  it.each(['reply input', 'dialog close', 'blurred control'] as const)(
    'keeps focus on the %s when a reply finishes',
    async (destination) => {
      discussion.open(item())
      await flushPromises()
      const pending = Promise.withResolvers<unknown>()
      mocks.addComment.mockReturnValueOnce(pending.promise)
      const form = document.querySelector<HTMLFormElement>('#comment-form')!
      const input = form.querySelector('input')!
      input.value = 'Sent reply'
      input.focus()
      form.dispatchEvent(new Event('submit', { cancelable: true }))
      await flushPromises()
      const target =
        destination === 'dialog close'
          ? host.dialog.querySelector<HTMLButtonElement>('[data-close]')!
          : input
      target.focus()
      if (destination === 'blurred control') target.blur()

      pending.resolve(reply('Sent reply'))
      await flushPromises()
      expect(document.activeElement).toBe(target)
      expect(input.value).toBe('')
      expect(replyTexts()).toEqual(['Sent reply'])
    }
  )

  it('restores the reply action after a failed submission and keeps the draft', async () => {
    discussion.open(item())
    await flushPromises()
    const pending = Promise.withResolvers<unknown>()
    mocks.addComment.mockReturnValueOnce(pending.promise)
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    const input = form.querySelector('input')!
    const submit = form.querySelector('button')!
    input.value = 'Retry this reply'
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(submit.getAttribute('aria-busy')).toBe('true')
    expect(submit.textContent).toBe(i18n.global.t('common.loading'))

    pending.reject(new Error('Offline'))
    await flushPromises()
    expect(submit.disabled).toBe(false)
    expect(submit.hasAttribute('aria-busy')).toBe(false)
    expect(submit.textContent).toBe(i18n.global.t('comment.reply'))
    expect(input.value).toBe('Retry this reply')
    expect(runtime.UI.toast).toHaveBeenCalledWith(i18n.global.t('comment.error.addFailed'))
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

  it.each(['replace', 'guest', 'session reset', 'unmount'])(
    'discards an obsolete reply while checking the account after %s',
    async (change) => {
      if (change === 'guest') {
        mocks.auth.user.id = undefined
        mocks.auth.isAuthenticated = false
      }
      discussion.open(item())
      await flushPromises()
      const check = Promise.withResolvers<void>()
      mocks.ensureAccount.mockReturnValueOnce(check.promise)
      const form = document.querySelector<HTMLFormElement>('#comment-form')!
      form.querySelector('input')!.value = '旧回复'
      form.dispatchEvent(new Event('submit', { cancelable: true }))
      expect(mocks.ensureAccount).toHaveBeenCalledOnce()

      if (change === 'unmount') wrapper.unmount()
      else if (change === 'session reset') resetPrivateSessionState()
      else runtime.UI.openDialog('<h2 id="dialog-title">新弹窗</h2>', 'other-dialog')
      const wasOpen = host.dialog.open
      check.resolve()
      await flushPromises()

      expect(mocks.addComment).not.toHaveBeenCalled()
      expect(mocks.push).not.toHaveBeenCalled()
      expect(runtime.UI.toast).not.toHaveBeenCalled()
      expect(host.dialog.open).toBe(wasOpen)
    }
  )

  it.each(['unresolved', 'rejected'])(
    'keeps the draft available for retry when the account check is %s',
    async (outcome) => {
      mocks.auth.user.id = undefined
      mocks.auth.isAuthenticated = false
      mocks.auth.isInitialized = false
      if (outcome === 'rejected') mocks.ensureAccount.mockRejectedValueOnce(new Error('Offline'))
      discussion.open(item())
      await flushPromises()
      const form = document.querySelector<HTMLFormElement>('#comment-form')!
      const input = form.querySelector('input')!
      input.value = '保留草稿'
      form.dispatchEvent(new Event('submit', { cancelable: true }))
      await flushPromises()

      expect(mocks.push).not.toHaveBeenCalled()
      expect(mocks.addComment).not.toHaveBeenCalled()
      expect(host.dialog.open).toBe(true)
      expect(input.value).toBe('保留草稿')
      expect(form.querySelector('button')!.disabled).toBe(false)
      expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
        i18n.global.t('journal.toast.connectFailed'),
        undefined,
        { type: 'error' }
      )

      mocks.auth.user.id = 'owner'
      mocks.auth.isAuthenticated = true
      mocks.auth.isInitialized = true
      mocks.addComment.mockResolvedValueOnce(reply('保留草稿'))
      form.dispatchEvent(new Event('submit', { cancelable: true }))
      await flushPromises()
      expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(
        id,
        { content: '保留草稿' },
        expect.any(Object)
      )
      expect(input.value).toBe('')
      expect(replyTexts()).toEqual(['保留草稿'])
    }
  )

  it('still redirects a guest submitting from the current dialog', async () => {
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    discussion.open(item())
    await flushPromises()
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    form.querySelector('input')!.value = '回复'
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith({
      path: '/login',
      query: { redirect: '/community' },
    })
    expect(host.dialog.open).toBe(false)
    expect(mocks.addComment).not.toHaveBeenCalled()
  })

  it('allows initial account restoration but ignores a reply after a later session reset', async () => {
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    mocks.auth.isInitialized = false
    discussion.open(item())
    await flushPromises()
    const check = Promise.withResolvers<void>()
    const reply = Promise.withResolvers<unknown>()
    mocks.ensureAccount.mockReturnValueOnce(check.promise)
    mocks.addComment.mockReturnValueOnce(reply.promise)
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    const input = form.querySelector('input')!
    input.value = '保留草稿'
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    mocks.auth.user.id = 'owner'
    mocks.auth.isAuthenticated = true
    mocks.auth.isInitialized = true
    check.resolve()
    await flushPromises()
    expect(mocks.addComment).toHaveBeenCalledOnce()

    resetPrivateSessionState()
    reply.resolve({ user: { username: '作者' }, created_at: '', content: '保留草稿' })
    await flushPromises()
    expect(document.querySelector('#journal-comments')!.textContent).toBe('')
    expect(input.value).toBe('保留草稿')
    expect(form.querySelector('button')!.disabled).toBe(false)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it('aborts a pending reply submission when a different discussion replaces the dialog', async () => {
    discussion.open(item())
    await flushPromises()

    let finish!: (value: unknown) => void
    mocks.addComment.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    const input = form.querySelector<HTMLInputElement>('input')!
    input.value = '待取消回复'
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()

    const signal = mocks.addComment.mock.calls[0]?.[2]?.signal as AbortSignal
    expect(signal.aborted).toBe(false)
    const otherId = '019ab001-0000-7000-8000-000000000002'
    mocks.get.mockResolvedValueOnce({ ...item('另一个讨论'), id: otherId, is_closed: false })
    discussion.open({ ...item(), id: otherId, title: '另一个讨论' })
    expect(signal.aborted).toBe(true)

    finish({
      user: { username: '迟到作者' },
      created_at: '2026-11-11T00:00:00Z',
      content: '待取消回复',
    })
    await flushPromises()
    expect(document.querySelector('#dialog-title')?.textContent).toBe('另一个讨论')
    expect(document.querySelector('#journal-comments')?.textContent).not.toContain('待取消回复')
  })

  describe('reply pagination focus', () => {
    it('keeps the pending control focused and hands off to the first new reply on the final page', async () => {
      const page = Promise.withResolvers<unknown>()
      mocks.getComments
        .mockResolvedValueOnce({ items: [reply('existing')], has_more: true, next_cursor: 'p2' })
        .mockReturnValueOnce(page.promise)
      discussion.open(item())
      await flushPromises()
      const firstRow = document.querySelector('#journal-comments .comment-entry')!
      const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
      more.focus()
      more.click()
      expect(document.activeElement).toBe(more)
      expect(more.textContent).toBe(i18n.global.t('common.loading'))
      more.click()
      expect(mocks.getComments).toHaveBeenCalledTimes(2)
      expect(mocks.getComments.mock.calls[1]?.[1]).toEqual({ limit: 20, cursor: 'p2' })

      page.resolve({
        items: [reply('existing'), reply('first new'), reply('first new'), reply('second new')],
        has_more: false,
      })
      await flushPromises()
      expect(replyTexts()).toEqual(['existing', 'first new', 'second new'])
      expect.soft(document.querySelector('#journal-comments .comment-entry')).toBe(firstRow)
      expect(more.hidden).toBe(true)
      expect(
        document.activeElement?.closest('.comment-entry')?.querySelector('p')?.textContent
      ).toBe('first new')
    })

    it.each(['reply input', 'dialog close'] as const)(
      'leaves focus on the %s when reply pagination completes',
      async (destination) => {
        const page = Promise.withResolvers<unknown>()
        mocks.getComments
          .mockResolvedValueOnce({ items: [reply('existing')], has_more: true, next_cursor: 'p2' })
          .mockReturnValueOnce(page.promise)
        discussion.open(item())
        await flushPromises()
        const input = document.querySelector<HTMLInputElement>('#comment-form input')!
        input.value = 'Unsent reply'
        input.setSelectionRange(2, 5)
        const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
        more.focus()
        more.click()
        const target =
          destination === 'dialog close'
            ? host.dialog.querySelector<HTMLButtonElement>('[data-close]')!
            : input
        target.focus()

        page.resolve({ items: [reply('existing'), reply('new')], has_more: false })
        await flushPromises()
        expect(replyTexts()).toEqual(['existing', 'new'])
        expect(more.hidden).toBe(true)
        expect(document.activeElement).toBe(target)
        expect(document.querySelector('#comment-form input')).toBe(input)
        expect(input.value).toBe('Unsent reply')
        expect([input.selectionStart, input.selectionEnd]).toEqual([2, 5])
      }
    )

    it('hands focus to the completion status when the final page only repeats existing replies', async () => {
      const page = Promise.withResolvers<unknown>()
      mocks.getComments
        .mockResolvedValueOnce({ items: [reply('existing')], has_more: true, next_cursor: 'p2' })
        .mockReturnValueOnce(page.promise)
      discussion.open(item())
      await flushPromises()
      const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
      more.focus()
      more.click()

      page.resolve({ items: [reply('existing'), reply('existing')], has_more: false })
      await flushPromises()
      expect(replyTexts()).toEqual(['existing'])
      expect(more.hidden).toBe(true)
      const status = host.content.querySelector<HTMLElement>('[role="status"]')
      expect.soft(status?.textContent).toBe(i18n.global.t('common.noMoreItems'))
      expect(document.activeElement).toBe(status)

      i18n.global.locale.value = 'ja'
      await nextTick()
      expect(status?.textContent).toBe(i18n.global.t('common.noMoreItems'))
      expect(document.activeElement).toBe(status)
    })
  })

  it('merges overlapping replies once and stops on a terminal page with a stale cursor', async () => {
    mocks.getComments
      .mockResolvedValueOnce({ items: [reply('a'), reply('a')], has_more: true, next_cursor: 'p2' })
      .mockResolvedValueOnce({
        items: [reply('a'), reply('sent'), reply('b'), reply('b')],
        has_more: false,
        next_cursor: 'stale',
      })
    discussion.open(item())
    await flushPromises()
    expect(replyTexts()).toEqual(['a'])
    const firstRow = document.querySelector('#journal-comments .comment-entry')

    mocks.addComment.mockResolvedValueOnce(reply('sent'))
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    form.querySelector('input')!.value = 'sent'
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(replyTexts()).toEqual(['a', 'sent'])
    expect(document.querySelector('#journal-comments .comment-entry')).toBe(firstRow)

    const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
    more.click()
    await flushPromises()
    expect(replyTexts()).toEqual(['a', 'sent', 'b'])
    expect(more.hidden).toBe(true)
    more.click()
    expect(mocks.getComments).toHaveBeenCalledTimes(2)
  })

  it('rejects a cursor cycle without appending its rows and retries the last valid cursor', async () => {
    mocks.getComments
      .mockResolvedValueOnce({ items: [reply('a')], has_more: true, next_cursor: 'p2' })
      .mockResolvedValueOnce({ items: [reply('b')], has_more: true, next_cursor: 'p3' })
      .mockResolvedValueOnce({ items: [reply('invalid')], has_more: true, next_cursor: 'p2' })
      .mockResolvedValueOnce({ items: [reply('c')], has_more: false })
    discussion.open(item())
    await flushPromises()
    const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
    more.click()
    await flushPromises()
    more.click()
    await flushPromises()
    expect(replyTexts()).toEqual(['a', 'b'])
    expect(runtime.UI.toast).toHaveBeenCalledWith(i18n.global.t('comment.error.fetchRepliesFailed'))
    expect(more.hidden).toBe(false)

    more.click()
    await flushPromises()
    expect(mocks.getComments.mock.calls.slice(1).map((call) => call[1].cursor)).toEqual([
      'p2',
      'p3',
      'p3',
    ])
    expect(replyTexts()).toEqual(['a', 'b', 'c'])
    expect(more.hidden).toBe(true)
  })

  it('allows an invalid initial cursor to be retried without showing an incomplete page', async () => {
    mocks.getComments
      .mockResolvedValueOnce({ items: [reply('invalid')], has_more: true, next_cursor: '  ' })
      .mockResolvedValueOnce({ items: [reply('valid')], has_more: false, next_cursor: 'stale' })
    discussion.open(item())
    await flushPromises()
    expect(replyTexts()).toEqual([])
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(true)
    document.querySelector<HTMLButtonElement>('[data-discussion-retry]')!.click()
    await flushPromises()
    expect(replyTexts()).toEqual(['valid'])
    expect(document.querySelector<HTMLButtonElement>('[data-more-comments]')!.hidden).toBe(true)
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(false)
  })

  it('shows when reply pagination blocks submission and restores both controls on failure', async () => {
    const page = Promise.withResolvers<unknown>()
    const retry = Promise.withResolvers<unknown>()
    mocks.getComments.mockResolvedValueOnce({
      items: [reply('existing')],
      has_more: true,
      next_cursor: 'p2',
    })
    discussion.open(item())
    await flushPromises()
    mocks.getComments.mockReturnValueOnce(page.promise).mockReturnValueOnce(retry.promise)
    const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')!
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    const input = form.querySelector('input')!
    input.value = '草稿'
    input.setSelectionRange(0, 1)
    more.focus()
    more.click()
    expect.soft(more.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(more)
    more.click()
    expect(mocks.getComments).toHaveBeenCalledTimes(2)
    expect(form.querySelector('button')!.disabled).toBe(true)
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(mocks.ensureAccount).not.toHaveBeenCalled()
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(more.textContent).toBe(i18n.global.t('common.loading'))
    page.reject(new Error('offline'))
    await flushPromises()
    expect(more.textContent).toBe(i18n.global.t('comment.loadMoreReplies'))
    expect(more.disabled).toBe(false)
    expect(more.getAttribute('aria-disabled')).not.toBe('true')
    expect(more.hidden).toBe(false)
    expect(form.querySelector('button')!.disabled).toBe(false)
    expect(document.activeElement).toBe(more)
    expect(input.value).toBe('草稿')
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 1])
    expect(replyTexts()).toEqual(['existing'])
    expect(runtime.UI.toast).toHaveBeenCalledWith(i18n.global.t('comment.error.fetchRepliesFailed'))

    more.click()
    expect(mocks.getComments).toHaveBeenCalledTimes(3)
    expect(mocks.getComments.mock.calls[2]?.[1]).toEqual({ limit: 20, cursor: 'p2' })
    retry.resolve({ items: [reply('new')], has_more: false })
    await flushPromises()
    expect(replyTexts()).toEqual(['existing', 'new'])
    expect(input.value).toBe('草稿')
  })

  it('aborts reply pagination when a different dialog replaces the discussion', async () => {
    discussion.open(item())
    await flushPromises()

    let finish!: (value: unknown) => void
    mocks.getComments.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    document.querySelector<HTMLButtonElement>('[data-more-comments]')!.click()
    await vi.waitFor(() => expect(mocks.getComments).toHaveBeenCalledTimes(2))
    const config = mocks.getComments.mock.calls[1]?.[2]
    expect(config?.signal).toBeInstanceOf(AbortSignal)

    mocks.get.mockResolvedValueOnce({ ...item('Different discussion'), is_closed: false })
    discussion.open(item('Different discussion'))
    expect(config?.signal?.aborted).toBe(true)

    finish({ items: [{ user: { username: 'stale reply' }, created_at: '', content: 'stale' }] })
    await flushPromises()

    expect(document.querySelector('#dialog-title')?.textContent).toBe('Different discussion')
    expect(document.querySelector('#journal-comments')?.textContent).not.toContain('stale')
  })
})
