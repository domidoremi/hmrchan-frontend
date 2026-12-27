import { defineComponent, h, nextTick, reactive, shallowRef } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import {
  getActiveUpdateBlockerIds,
  resetUpdateBlockersForTest,
} from '@/utils/app-update/updateBlockers'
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
async function setReplyDraft(
  value: string,
  input = document.querySelector<HTMLInputElement>('#comment-form input')!
) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  return input
}
let runtime: JournalRuntime
let wrapper: VueWrapper
let discussion: ReturnType<typeof useJournalDiscussion>
let i18n: ReturnType<typeof createJournalTestI18n>
let host: ReturnType<typeof prepareJournalDialogHost>
beforeEach(() => {
  resetUpdateBlockersForTest()
  vi.clearAllMocks()
  mocks.auth = reactive({ user: { id: 'owner' }, isAuthenticated: true, isInitialized: true })
  mocks.ensureAccount.mockReset().mockResolvedValue(undefined)
  mocks.get.mockReset().mockResolvedValue({ ...item(), is_closed: false })
  mocks.addComment.mockReset()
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
  resetUpdateBlockersForTest()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('discussion dialog language', () => {
  it('blocks updates for a blurred reply draft until it is cleared', async () => {
    expect(getActiveUpdateBlockerIds()).toEqual([])
    discussion.open(item())
    expect(getActiveUpdateBlockerIds()).toEqual([])
    await flushPromises()
    expect(getActiveUpdateBlockerIds()).toEqual([])

    const input = await setReplyDraft('Unsent reply')
    input.focus()
    input.blur()
    expect(document.activeElement).not.toBe(input)
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])

    await setReplyDraft('', input)
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it.each(['account', 'reply'] as const)(
    'keeps updates blocked during pending %s work after the draft is cleared',
    async (stage) => {
      discussion.open(item())
      await flushPromises()
      const pending = Promise.withResolvers<unknown>()
      if (stage === 'account') {
        mocks.ensureAccount.mockReturnValueOnce(pending.promise)
        mocks.addComment.mockResolvedValueOnce(reply('Submitted reply'))
      } else mocks.addComment.mockReturnValueOnce(pending.promise)
      const form = document.querySelector<HTMLFormElement>('#comment-form')!
      const input = await setReplyDraft('Submitted reply')
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await flushPromises()
      expect(mocks.ensureAccount).toHaveBeenCalledOnce()
      expect(mocks.addComment).toHaveBeenCalledTimes(stage === 'account' ? 0 : 1)

      await setReplyDraft('', input)
      input.blur()
      expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])

      pending.resolve(stage === 'reply' ? reply('Submitted reply') : undefined)
      await flushPromises()
      expect(input.value).toBe('')
      expect(getActiveUpdateBlockerIds()).toEqual([])
    }
  )

  it.each([
    ['different text', 'Next unsent reply'],
    ['a trailing space', 'Submitted reply '],
    ['retyped text', 'Submitted reply'],
  ] as const)('protects %s when an earlier reply succeeds', async (edit, draft) => {
    discussion.open(item())
    await flushPromises()
    const pending = Promise.withResolvers<unknown>()
    mocks.addComment.mockReturnValueOnce(pending.promise)
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    const input = await setReplyDraft('Submitted reply')
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    if (edit === 'retyped text') await setReplyDraft('', input)
    await setReplyDraft(draft, input)

    pending.resolve(reply('Submitted reply'))
    await flushPromises()
    expect(input.value).toBe(draft)
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
    await setReplyDraft('', input)
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it('sends trimmed text and clears the unedited draft on success', async () => {
    discussion.open(item())
    await flushPromises()
    mocks.addComment.mockResolvedValueOnce(reply('Submitted reply'))
    const input = await setReplyDraft('  Submitted reply  ')
    input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(mocks.addComment.mock.calls[0]?.[1]).toEqual({ content: 'Submitted reply' })
    expect(input.value).toBe('')
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it('releases a discussion draft discarded by back navigation', async () => {
    const renderPrevious = () =>
      runtime.UI.openDialog('<h2 id="dialog-title">Previous view</h2>', 'previous-dialog', {
        key: 'previous',
        render: renderPrevious,
      })
    renderPrevious()
    discussion.open(item())
    await flushPromises()
    await setReplyDraft('Discard this draft')
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])

    host.dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    await nextTick()
    expect(document.querySelector('#dialog-title')!.textContent).toBe('Previous view')
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it('releases the replaced draft when the same discussion is opened as a new view', async () => {
    discussion.open(item())
    await flushPromises()
    await setReplyDraft('Replaced draft')
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])

    discussion.open(item('Fresh view'))
    await flushPromises()
    expect(document.querySelector<HTMLInputElement>('#comment-form input')!.value).toBe('')
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it.each(['dialog close', 'native close', 'unmount', 'runtime dispose'] as const)(
    'releases current and historical discussion drafts on %s',
    async (action) => {
      discussion.open(item())
      await flushPromises()
      await setReplyDraft('Historical draft')
      const nextItem = { ...item('Second discussion'), id: '019ab001-0000-7000-8000-000000000002' }
      mocks.get.mockResolvedValueOnce({ ...nextItem, is_closed: false })
      discussion.open(nextItem)
      await flushPromises()
      await setReplyDraft('Current draft')
      expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])

      if (action === 'dialog close') runtime.UI.closeDialog(true)
      else if (action === 'native close') host.dialog.close()
      else if (action === 'unmount') wrapper.unmount()
      else runtime.dispose()
      await nextTick()
      expect(getActiveUpdateBlockerIds()).toEqual([])
    }
  )

  it('asks before closing a discussion with a reply draft and preserves it on cancel', async () => {
    discussion.open(item())
    await flushPromises()
    const input = await setReplyDraft('Unsent reply')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const close = host.dialog.querySelector<HTMLButtonElement>('[data-close]')!

    close.click()
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      i18n.global.t('journal.community.discardReplies')
    )
    expect(host.dialog.open).toBe(true)
    expect(input.value).toBe('Unsent reply')
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])

    close.click()
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(host.dialog.open).toBe(false)
    await vi.waitFor(() => expect(getActiveUpdateBlockerIds()).toEqual([]))
  })

  it('asks before closing from another view when a reply draft is in the dialog trail', async () => {
    discussion.open(item())
    await flushPromises()
    await setReplyDraft('Reply in previous view')
    runtime.UI.openDialog('<h2 id="dialog-title">Another view</h2>', 'another-dialog', {
      key: 'another-view',
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    host.dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    expect(confirm).toHaveBeenCalledOnce()
    expect(host.dialog.open).toBe(true)

    host.dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    expect(input.value).toBe('Reply in previous view')
    await setReplyDraft('', input)
    runtime.UI.closeDialog()
    expect(confirm).toHaveBeenCalledOnce()
    expect(host.dialog.open).toBe(false)
  })

  it.each(['success', 'failure'] as const)(
    'keeps close focus and the reply draft after detail load %s',
    async (outcome) => {
      const detail = Promise.withResolvers<unknown>()
      mocks.get.mockReturnValueOnce(detail.promise)
      discussion.open(item())
      const input = await setReplyDraft('Unsent reply')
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
      expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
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
    const input = await setReplyDraft('まだ送信しない草稿 <&>')
    input.focus()
    input.setSelectionRange(2, 5)
    host.content.scrollTop = 203
    const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(document.querySelector('#comment-form input')).toBe(input)
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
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
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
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
    expect(getActiveUpdateBlockerIds()).toEqual([])
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    await setReplyDraft('先写草稿', form.querySelector('input')!)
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
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(false)
    expect(mocks.addComment).not.toHaveBeenCalled()
  })

  it.each(['ready', 'closed', 'failed'])(
    'waits for reply composition before replacing the loading view (%s)',
    async (result) => {
      const page = Promise.withResolvers<unknown>()
      mocks.get.mockResolvedValueOnce({ ...item(), is_closed: result === 'closed' })
      mocks.getComments.mockReturnValueOnce(page.promise)
      discussion.open(item())
      const input = await setReplyDraft('Evening ')
      input.focus()
      input.dispatchEvent(new Event('compositionstart'))
      await setReplyDraft('Evening jihua', input)
      if (result === 'failed') page.reject(new Error('Unavailable'))
      else page.resolve({ items: [reply('First reply')], has_more: false })
      await flushPromises()
      expect(document.activeElement).toBe(input)
      expect(input.form!.querySelector('button')!.disabled).toBe(true)
      input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
      expect(mocks.ensureAccount).not.toHaveBeenCalled()

      input.value = 'Evening 计划'
      input.dispatchEvent(new Event('compositionend'))
      await flushPromises()
      const field = host.content.querySelector<HTMLInputElement>('input[name=comment]')!
      expect(field.value).toBe('Evening 计划')
      expect(document.activeElement).toBe(field)
      expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
      expect(field.readOnly).toBe(result === 'closed')
      expect(host.content.querySelector('[data-discussion-retry]') !== null).toBe(
        result === 'failed'
      )
      expect(replyTexts()).toEqual(result === 'failed' ? [] : ['First reply'])
      expect(field.form?.querySelector('button')?.disabled).toBe(
        result === 'closed' ? undefined : result !== 'ready'
      )
      expect(mocks.addComment).not.toHaveBeenCalled()
    }
  )

  it('cancels the paired request even if composition delays the error view until blur', async () => {
    const page = Promise.withResolvers<unknown>()
    mocks.getComments.mockReturnValueOnce(page.promise)
    mocks.get.mockRejectedValueOnce(new Error('Unavailable'))
    discussion.open(item())
    const input = host.content.querySelector<HTMLInputElement>('#comment-form input')!
    input.focus()
    input.dispatchEvent(new Event('compositionstart'))
    await flushPromises()
    expect(mocks.getComments.mock.calls[0]?.[2].signal.aborted).toBe(true)
    expect(document.activeElement).toBe(input)
    input.blur()
    page.resolve({ items: [reply('Late')], has_more: false })
    await flushPromises()
    expect(host.content.querySelector('[data-discussion-retry]')).not.toBeNull()
    expect(replyTexts()).toEqual([])
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it('drops a delayed refresh on navigation but restores a closed draft on back', async () => {
    mocks.get.mockResolvedValueOnce({ ...item(), is_closed: true })
    discussion.open(item())
    const input = host.content.querySelector<HTMLInputElement>('#comment-form input')!
    input.dispatchEvent(new Event('compositionstart'))
    await setReplyDraft('Editing', input)
    await flushPromises()
    runtime.UI.openDialog('<h2 id="dialog-title">Other</h2>', 'other-dialog', {
      key: 'other',
      render: vi.fn(),
    })
    input.dispatchEvent(new Event('compositionend'))
    expect(host.content.textContent).toBe('Other')
    host.dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    expect(host.content.querySelector<HTMLInputElement>('input[readonly]')?.value).toBe('Editing')
    expect(mocks.get).toHaveBeenCalledOnce()
  })

  it('does not submit composing text in a ready discussion', async () => {
    discussion.open(item())
    await flushPromises()
    const input = await setReplyDraft('Evening ')
    input.dispatchEvent(new Event('compositionstart'))
    await setReplyDraft('Evening jihua', input)
    input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(mocks.addComment).not.toHaveBeenCalled()
    input.value = 'Evening 计划'
    input.dispatchEvent(new Event('compositionend'))
    mocks.addComment.mockResolvedValueOnce(reply(input.value))
    input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(mocks.addComment.mock.calls[0]?.[1]).toEqual({ content: 'Evening 计划' })
    expect(input.value).toBe('')
  })

  it('keeps a reply selectable when the first page reveals a closed discussion', async () => {
    const page = Promise.withResolvers<unknown>()
    mocks.get.mockResolvedValueOnce({ ...item(), is_closed: true })
    mocks.getComments.mockReturnValueOnce(page.promise)
    discussion.open(item())
    await flushPromises()
    const draft = '  先写草稿 <&>  '
    const field = await setReplyDraft(draft)
    field.focus()
    field.setSelectionRange(2, 5, 'backward')

    page.resolve({ items: [], has_more: false })
    await flushPromises()
    const preserved = host.content.querySelector<HTMLInputElement>('input[name=comment]')!
    expect(preserved?.value).toBe(draft)
    expect(preserved.readOnly).toBe(true)
    expect(preserved.form).toBeNull()
    expect(document.activeElement).toBe(preserved)
    expect([
      preserved.selectionStart,
      preserved.selectionEnd,
      preserved.selectionDirection,
    ]).toEqual([2, 5, 'backward'])
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])

    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(preserved.getAttribute('aria-label')).toBe(i18n.global.t('journal.community.replyLabel'))
    expect(preserved.value).toBe(draft)
    expect(mocks.addComment).not.toHaveBeenCalled()
    runtime.UI.closeDialog(true)
    await nextTick()
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it('restores the read-only reply on back without copying it into another discussion', async () => {
    const detail = Promise.withResolvers<unknown>()
    mocks.get.mockReturnValueOnce(detail.promise)
    discussion.open(item())
    await setReplyDraft('未发送草稿')
    const close = host.dialog.querySelector<HTMLButtonElement>('[data-close]')!
    close.focus()
    detail.resolve({ ...item(), is_closed: true })
    await flushPromises()
    expect(document.activeElement).toBe(close)

    discussion.open({ ...item('Second discussion'), id: '019ab001-0000-7000-8000-000000000002' })
    await flushPromises()
    expect(host.content.querySelector<HTMLInputElement>('#comment-form input')!.value).toBe('')
    host.dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    await nextTick()
    expect(host.content.querySelector<HTMLInputElement>('input[readonly]')?.value).toBe(
      '未发送草稿'
    )
    expect(host.content.querySelector('#comment-form')).toBeNull()
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
  })

  it('resumes an interrupted discussion load on back and ignores the earlier result', async () => {
    const first = Promise.withResolvers<unknown>()
    mocks.get.mockReturnValueOnce(first.promise).mockResolvedValueOnce(item('刷新后的讨论'))
    discussion.open(item())
    await setReplyDraft('未发送草稿')
    runtime.UI.openDialog('<h2 id="dialog-title">新弹窗</h2>', 'other-dialog', {
      key: 'other',
      render: vi.fn(),
    })
    await nextTick()
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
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
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
    await setReplyDraft('')
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it('retries a failed discussion without sending or losing the draft', async () => {
    const detail = Promise.withResolvers<unknown>()
    mocks.get.mockReturnValueOnce(detail.promise)
    discussion.open(item())
    await setReplyDraft('重试时保留')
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
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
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
    await setReplyDraft('作者原回复 <&>', input)
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(submit.disabled).toBe(true)
    expect(submit.getAttribute('aria-busy')).toBe('true')
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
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
    expect(getActiveUpdateBlockerIds()).toEqual([])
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

  async function failEditedReply(submitted: string, next: string) {
    const pending = Promise.withResolvers<unknown>()
    mocks.addComment.mockReturnValueOnce(pending.promise)
    const input = await setReplyDraft(submitted)
    input.focus()
    input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    await setReplyDraft(next, input)
    pending.reject(new Error('Offline'))
    await flushPromises()
    return input
  }

  it('protects a failed reply copy even when the input is empty', async () => {
    discussion.open(item())
    await flushPromises()
    const input = await failEditedReply('Failed reply', '')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)

    runtime.UI.closeDialog()
    expect(confirm).toHaveBeenCalledOnce()
    expect(host.dialog.open).toBe(true)
    expect(input.value).toBe('')
    expect(host.content.querySelector('[data-failed-reply] p')?.textContent).toBe('Failed reply')
    expect(mocks.addComment).toHaveBeenCalledOnce()
  })

  it('keeps the failed text selectable without replacing the new reply or resending it', async () => {
    discussion.open(item())
    await flushPromises()
    const first = 'First reply <&> "草稿"'
    const input = await failEditedReply(first, 'Second reply')
    const saved = host.content.querySelector<HTMLElement>('[data-failed-reply]')!
    expect(saved.querySelector('p')?.textContent).toBe(first)
    expect(saved.closest('form')).toBeNull()
    expect(saved.querySelector('b')?.textContent).toBe(i18n.global.t('comment.error.addFailed'))
    const edit = saved.querySelector<HTMLButtonElement>('[data-edit-reply]')!
    expect(edit.disabled).toBe(true)
    edit.click()
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe('Second reply')
    expect(replyTexts()).toEqual([])
    expect(mocks.addComment).toHaveBeenCalledOnce()

    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(saved.querySelector('b')?.textContent).toBe(i18n.global.t('comment.error.addFailed'))
    expect(saved.querySelector('[data-clear-reply]')?.textContent).toBe(
      i18n.global.t('spatial.clearDraft')
    )
    expect(edit.textContent).toBe(i18n.global.t('common.edit'))
    mocks.addComment.mockResolvedValueOnce(reply('Second reply'))
    input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(replyTexts()).toEqual(['Second reply'])
    expect(input.value).toBe('')
    expect(saved.querySelector('p')?.textContent).toBe(first)
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])

    expect(edit.disabled).toBe(false)
    expect(edit.getAttribute('aria-describedby')).toBe(saved.querySelector('p')?.id)
    saved.querySelector('p')!.textContent = 'Translated preview'
    edit.click()
    await nextTick()
    expect(input.value).toBe(first)
    expect(document.activeElement).toBe(input)
    expect(host.content.querySelector('[data-failed-reply]')).toBeNull()
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
    expect(mocks.addComment).toHaveBeenCalledTimes(2)
    mocks.addComment.mockResolvedValueOnce(reply(first))
    input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(replyTexts()).toEqual(['Second reply', first])
    expect(host.content.querySelector('[data-failed-reply]')).toBeNull()
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it('restores failed replies only in their own view and lets the user clear them individually', async () => {
    discussion.open(item())
    await flushPromises()
    await failEditedReply('First', 'Second')
    await failEditedReply('Second', '')
    const drafts = () =>
      Array.from(
        host.content.querySelectorAll('[data-failed-reply] p'),
        (field) => field.textContent
      )
    expect(drafts()).toEqual(['First', 'Second'])
    const other = { ...item('Other'), id: '019ab001-0000-7000-8000-000000000002' }
    mocks.get.mockResolvedValueOnce({ ...other, is_closed: false })
    discussion.open(other)
    await flushPromises()
    expect(drafts()).toEqual([])
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
    host.dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    await nextTick()
    expect(drafts()).toEqual(['First', 'Second'])
    const clear = () => host.content.querySelector<HTMLButtonElement>('[data-clear-reply]')!.click()
    clear()
    await nextTick()
    expect(drafts()).toEqual(['Second'])
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
    clear()
    await nextTick()
    expect(drafts()).toEqual([])
    expect(document.activeElement).toBe(host.content.querySelector('#comment-form input'))
    expect(getActiveUpdateBlockerIds()).toEqual([])
    expect(mocks.addComment).toHaveBeenCalledTimes(2)
  })

  it('keeps a single copy until the same reply succeeds and never replaces a composition', async () => {
    discussion.open(item())
    await flushPromises()
    const first = 'First   reply'
    await failEditedReply(first, '')
    const input = await failEditedReply(first, '')
    expect(host.content.querySelectorAll('[data-failed-reply]')).toHaveLength(1)
    const edit = host.content.querySelector<HTMLButtonElement>('[data-edit-reply]')!
    input.dispatchEvent(new Event('compositionstart'))
    expect(edit.disabled).toBe(true)
    edit.click()
    expect(input.value).toBe('')
    input.dispatchEvent(new Event('compositionend'))
    expect(edit.disabled).toBe(false)
    await setReplyDraft(' ' + first, input)
    mocks.addComment.mockResolvedValueOnce(reply(first))
    input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(replyTexts()).toEqual([first])
    expect(host.content.querySelector('[data-failed-reply]')).toBeNull()
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it('drops failed copies on session reset, including the ones in dialog history', async () => {
    discussion.open(item())
    await flushPromises()
    await failEditedReply('First', '')
    const other = { ...item('Other'), id: '019ab001-0000-7000-8000-000000000002' }
    mocks.get.mockResolvedValueOnce({ ...other, is_closed: false })
    discussion.open(other)
    await flushPromises()
    const input = await failEditedReply('Second', 'Unsent')
    expect(host.content.querySelector('[data-failed-reply] p')?.textContent).toBe('Second')
    resetPrivateSessionState()
    await nextTick()
    expect(host.content.querySelector('[data-failed-reply]')).toBeNull()
    expect(input.value).toBe('Unsent')
    await setReplyDraft('', input)
    expect(getActiveUpdateBlockerIds()).toEqual([])
    host.dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    await nextTick()
    expect(host.content.querySelector('[data-failed-reply]')).toBeNull()
    expect(getActiveUpdateBlockerIds()).toEqual([])
  })

  it('restores the reply action after a failed submission and keeps the draft', async () => {
    const onReplies = vi.fn()
    discussion.open(item(), onReplies)
    await flushPromises()
    onReplies.mockClear()
    const pending = Promise.withResolvers<unknown>()
    mocks.addComment.mockReturnValueOnce(pending.promise)
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    const input = form.querySelector('input')!
    const submit = form.querySelector('button')!
    await setReplyDraft('Retry this reply', input)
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
    expect(host.content.querySelector('[data-failed-reply]')).toBeNull()
    expect(onReplies).not.toHaveBeenCalled()
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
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
    expect(host.content.querySelector('input[name=comment]')).toBeNull()
    expect(mocks.get).toHaveBeenCalledOnce()
    expect(getActiveUpdateBlockerIds()).toEqual([])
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
      await setReplyDraft('保留草稿', input)
      form.dispatchEvent(new Event('submit', { cancelable: true }))
      await flushPromises()

      expect(mocks.push).not.toHaveBeenCalled()
      expect(mocks.addComment).not.toHaveBeenCalled()
      expect(host.dialog.open).toBe(true)
      expect(input.value).toBe('保留草稿')
      expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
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
      expect(getActiveUpdateBlockerIds()).toEqual([])
    }
  )

  async function startGuestRedirect() {
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    const navigation = Promise.withResolvers<unknown>()
    mocks.push.mockReturnValueOnce(navigation.promise)
    discussion.open(item())
    await flushPromises()
    const input = await setReplyDraft('待发送')
    const form = input.form!
    const submit = form.querySelector('button')!
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(mocks.push).toHaveBeenCalledOnce()
    expect(submit.disabled).toBe(true)
    return { navigation, input, form, submit }
  }

  it.each(['cancelled', 'rejected'])(
    'preserves the latest reply draft when login navigation is %s',
    async (outcome) => {
      const { navigation, input, form, submit } = await startGuestRedirect()
      await setReplyDraft('补充后的回复', input)
      if (outcome === 'cancelled') navigation.resolve(new Error('Navigation aborted'))
      else navigation.reject(new Error('Offline'))
      await flushPromises()

      expect(host.dialog.open).toBe(true)
      expect(host.dialog.querySelector('#comment-form input')).toBe(input)
      expect(input.value).toBe('补充后的回复')
      expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
      expect(submit.disabled).toBe(false)
      expect(submit.hasAttribute('aria-busy')).toBe(false)
      expect(mocks.addComment).not.toHaveBeenCalled()
      expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
        i18n.global.t('journal.toast.connectFailed'),
        undefined,
        { type: 'error' }
      )

      form.dispatchEvent(new Event('submit', { cancelable: true }))
      await flushPromises()
      expect(mocks.push).toHaveBeenCalledTimes(2)
      expect(host.dialog.open).toBe(false)
      expect(getActiveUpdateBlockerIds()).toEqual([])
    }
  )

  it.each(['dialog replacement', 'session reset'])(
    'ignores a late login navigation result after %s',
    async (change) => {
      mocks.auth.isInitialized = false
      mocks.ensureAccount.mockImplementationOnce(async () => {
        mocks.auth.isInitialized = true
      })
      const { navigation } = await startGuestRedirect()
      if (change === 'dialog replacement') {
        runtime.UI.openDialog('<h2 id="dialog-title">新弹窗</h2>', 'other-dialog')
        navigation.resolve(undefined)
      } else {
        resetPrivateSessionState()
        navigation.reject(new Error('Offline'))
      }
      await flushPromises()

      expect(host.dialog.open).toBe(true)
      expect(runtime.UI.toast).not.toHaveBeenCalled()
      expect(mocks.addComment).not.toHaveBeenCalled()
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
    const onReplies = vi.fn()
    discussion.open(item(), onReplies)
    await flushPromises()
    onReplies.mockClear()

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
    expect(onReplies).not.toHaveBeenCalled()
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

  it('syncs the full discussion total and counts only newly accepted replies', async () => {
    const onReplies = vi.fn()
    mocks.get.mockResolvedValueOnce({ ...item(), replies: 5 })
    mocks.getComments
      .mockResolvedValueOnce({ items: [reply('first')], has_more: true, next_cursor: 'p2' })
      .mockResolvedValueOnce({ items: [reply('new'), reply('other')], has_more: false })
    discussion.open({ ...item(), replies: 2 }, onReplies)
    await flushPromises()
    expect(onReplies).toHaveBeenCalledExactlyOnceWith(5)

    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    for (const id of ['new', 'new', 'another']) {
      mocks.addComment.mockResolvedValueOnce(reply(id))
      await setReplyDraft(id)
      form.dispatchEvent(new Event('submit', { cancelable: true }))
      await flushPromises()
    }
    document.querySelector<HTMLButtonElement>('[data-more-comments]')!.click()
    await flushPromises()
    expect(replyTexts()).toEqual(['first', 'new', 'another', 'other'])
    expect(onReplies.mock.calls).toEqual([[5], [6], [7]])
    expect(mocks.get).toHaveBeenCalledOnce()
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
