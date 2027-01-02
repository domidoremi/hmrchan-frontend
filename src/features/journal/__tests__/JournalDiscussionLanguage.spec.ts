import { defineComponent, h, nextTick, reactive, shallowRef } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, matchedRouteKey } from 'vue-router'
import { ApiError } from '@/api/client'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import {
  getActiveUpdateBlockerIds,
  resetUpdateBlockersForTest,
} from '@/utils/app-update/updateBlockers'
import { createJournalRuntime, type JournalRuntime } from '../runtime'
import { useJournalDiscussion } from '../useJournalDiscussion'
import { canFollowDialogLink } from '../dialogNavigation'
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
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => ({ path: '/community', fullPath: '/community?q=summer#threads' }),
  useRouter: () => ({ resolve: linkRouter.resolve, push: mocks.push }),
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

function createDialogRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/community', component: {} },
      { path: '/login', name: 'login', component: {} },
      { path: '/community/discussions/:id', name: 'discussion-detail', component: {} },
      { path: '/post/:id', name: 'post-detail', component: {} },
    ],
  })
}
let linkRouter: ReturnType<typeof createDialogRouter>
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
  mocks.push.mockReset()
  linkRouter = createDialogRouter()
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
    {
      global: {
        plugins: [i18n],
        provide: {
          [matchedRouteKey as symbol]: shallowRef(linkRouter.resolve('/community').matched[0]),
        },
      },
    }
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
      render: vi.fn(),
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
        false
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

  it('allows submitting while the first reply page loads and preserves the confirmed reply', async () => {
    const page = Promise.withResolvers<unknown>()
    const submission = Promise.withResolvers<unknown>()
    mocks.getComments.mockReturnValueOnce(page.promise)
    mocks.addComment.mockReturnValueOnce(submission.promise)
    discussion.open(item())
    await flushPromises()
    expect(getActiveUpdateBlockerIds()).toEqual([])
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    await setReplyDraft('先写草稿', form.querySelector('input')!)
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(mocks.ensureAccount).toHaveBeenCalledOnce()
    const button = form.querySelector('button')!
    expect(button.disabled).toBe(true)
    i18n.global.locale.value = 'ja'
    await flushPromises()
    expect(button.textContent).toBe(i18n.global.t('common.loading'))
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: '先写草稿' })
    submission.resolve(reply('posted'))
    await flushPromises()
    expect(document.querySelector<HTMLInputElement>('#comment-form input')!.value).toBe('')
    expect(getActiveUpdateBlockerIds()).toEqual([])
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(false)
    expect(replyTexts()).toEqual(['posted'])
    page.resolve({ items: [reply('existing')], has_more: false })
    await flushPromises()
    expect(replyTexts()).toEqual(['posted', 'existing'])
    expect(mocks.addComment).toHaveBeenCalledOnce()
  })

  it.each(['ready', 'closed', 'failed'])(
    'waits for reply composition before replacing the loading view (%s)',
    async (result) => {
      const page = Promise.withResolvers<unknown>()
      const detail = Promise.withResolvers<unknown>()
      mocks.get.mockReturnValueOnce(detail.promise)
      mocks.getComments.mockReturnValueOnce(page.promise)
      discussion.open(item())
      const input = await setReplyDraft('Evening ')
      input.focus()
      input.dispatchEvent(new Event('compositionstart'))
      await setReplyDraft('Evening jihua', input)
      detail.resolve({ ...item(), is_closed: result === 'closed' })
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
      expect(host.content.querySelector<HTMLElement>('#replies-error')!.hidden).toBe(
        result !== 'failed'
      )
      expect(replyTexts()).toEqual(result === 'failed' ? [] : ['First reply'])
      expect(field.form?.querySelector('button')?.disabled).toBe(
        result === 'closed' ? undefined : false
      )
      expect(mocks.addComment).not.toHaveBeenCalled()
    }
  )

  it('keeps the independent reply request alive when details fail during composition', async () => {
    const page = Promise.withResolvers<unknown>()
    mocks.getComments.mockReturnValueOnce(page.promise)
    mocks.get.mockRejectedValueOnce(new Error('Unavailable'))
    discussion.open(item())
    const input = host.content.querySelector<HTMLInputElement>('#comment-form input')!
    input.focus()
    input.dispatchEvent(new Event('compositionstart'))
    await flushPromises()
    expect(mocks.getComments.mock.calls[0]?.[2].signal.aborted).toBe(false)
    expect(document.activeElement).toBe(input)
    input.blur()
    page.resolve({ items: [reply('Late')], has_more: false })
    await flushPromises()
    expect(host.content.querySelector<HTMLButtonElement>('[data-retry-discussion]')!.hidden).toBe(
      false
    )
    expect(replyTexts()).toEqual(['Late'])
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

  it('keeps a reply selectable when details reveal a closed discussion while replies load', async () => {
    const page = Promise.withResolvers<unknown>()
    const detail = Promise.withResolvers<unknown>()
    mocks.get.mockReturnValueOnce(detail.promise)
    mocks.getComments.mockReturnValueOnce(page.promise)
    discussion.open(item())
    await flushPromises()
    const draft = '  先写草稿 <&>  '
    const field = await setReplyDraft(draft)
    field.focus()
    field.setSelectionRange(2, 5, 'backward')

    detail.resolve({ ...item(), is_closed: true })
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
    expect(form.querySelector('button')!.disabled).toBe(false)
    expect(mocks.ensureAccount).not.toHaveBeenCalled()
    i18n.global.locale.value = 'ja'
    await nextTick()
    const retry = document.querySelector<HTMLButtonElement>('[data-retry-discussion]')!
    expect(retry.textContent).toBe(i18n.global.t('common.retry'))
    expect(host.content.textContent).toContain(i18n.global.t('journal.toast.discussionFailed'))
    retry.click()
    retry.click()
    await flushPromises()
    expect(mocks.get).toHaveBeenCalledTimes(2)
    expect(mocks.getComments).toHaveBeenCalledOnce()
    expect(document.querySelector<HTMLButtonElement>('[data-retry-discussion]')!.hidden).toBe(true)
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
    expect(more.getAttribute('aria-disabled')).toBe('false')
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(form.querySelector('input')).toBe(input)
    expect(submit.disabled).toBe(true)
    expect(submit.textContent).toBe(i18n.global.t('common.loading'))
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: '作者原回复 <&>' })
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

  it('protects unsent replies on reload, including a failed copy behind another view', async () => {
    const canLeave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    discussion.open(item())
    await flushPromises()
    expect(canLeave()).toBe(true)
    await setReplyDraft('Draft')
    expect(canLeave()).toBe(false)
    await setReplyDraft('  ')
    expect(canLeave()).toBe(true)
    await failEditedReply('Keep this copy', '')
    runtime.UI.openDialog('<h2 id="dialog-title">Another view</h2>', 'another-dialog', {
      key: 'another-view',
      render: vi.fn(),
    })
    await nextTick()
    expect(canLeave()).toBe(false)
    host.dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    host.content.querySelector<HTMLButtonElement>('[data-clear-reply]')!.click()
    await nextTick()
    expect(canLeave()).toBe(true)
    await setReplyDraft('Another draft')
    expect(canLeave()).toBe(false)
    wrapper.unmount()
    expect(canLeave()).toBe(true)
  })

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
    expect(runtime.UI.toast).toHaveBeenCalledWith(
      i18n.global.t('comment.error.addFailed'),
      undefined,
      { type: 'error' }
    )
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
      if (change !== 'guest') form.querySelector('input')!.value = '旧回复'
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
      expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: '保留草稿' })
      expect(input.value).toBe('')
      expect(replyTexts()).toEqual(['保留草稿'])
      expect(getActiveUpdateBlockerIds()).toEqual([])
    }
  )

  async function startGuestRedirect() {
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    mocks.auth.isInitialized = false
    mocks.ensureAccount.mockImplementation(async () => {
      mocks.auth.isInitialized = true
    })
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

  async function loginRouter() {
    await linkRouter.push('/community?q=summer#threads')
    linkRouter.beforeResolve(canFollowDialogLink)
    mocks.push.mockImplementation(linkRouter.push)
    return linkRouter
  }

  it('does not offer a broken full discussion link for a fixture without a public ID', () => {
    discussion.open({ ...item(), id: 'example' })
    expect(host.dialog.querySelector('.discussion-links')).toBeNull()
    expect(mocks.get).not.toHaveBeenCalled()
  })

  it('keeps a failed detail link retryable without closing the discussion or dropping a draft', async () => {
    const router = await loginRouter()
    mocks.push.mockRejectedValueOnce(new Error('Navigation failed'))
    discussion.open(item())
    await flushPromises()
    const input = await setReplyDraft('Still editing')
    const link = host.dialog.querySelector<HTMLAnchorElement>('#discussion-details')!
    link.click()
    await flushPromises()
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(i18n.global.t('toast.actionFailed'))
    expect(host.dialog.open).toBe(true)
    expect(input.value).toBe('Still editing')
    link.click()
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/community/discussions/' + id)
  })

  it('offers guests a localized login action and returns directly to the selected discussion', async () => {
    const router = await loginRouter()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    discussion.open(item())
    await flushPromises()
    const form = document.querySelector<HTMLFormElement>('#comment-form')!
    const input = form.querySelector('input')!
    const button = form.querySelector('button')!
    expect(input.hidden).toBe(true)
    expect(input.disabled).toBe(true)
    expect(button.textContent).toBe(i18n.global.t('comment.loginRequiredTitle'))
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(button.textContent).toBe(i18n.global.t('comment.loginRequiredTitle'))
    button.click()
    button.click()
    expect(getActiveUpdateBlockerIds()).toEqual([])
    await flushPromises()
    const redirect = '/community/discussions/' + id
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith({
      path: '/login',
      query: { redirect },
    })
    expect(router.currentRoute.value.query).toEqual({ redirect })
    expect(router.resolve(redirect)).toMatchObject({ name: 'discussion-detail', params: { id } })
    expect(host.dialog.open).toBe(false)
    expect(confirm).not.toHaveBeenCalled()
    expect(mocks.addComment).not.toHaveBeenCalled()
  })

  it('keeps an edited draft and focus when the author declines to leave for login', async () => {
    const router = await loginRouter()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const ready = Promise.withResolvers<void>()
    router.beforeEach(() => ready.promise)
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    mocks.auth.isInitialized = false
    mocks.ensureAccount.mockImplementationOnce(async () => {
      mocks.auth.isInitialized = true
    })
    discussion.open(item())
    await flushPromises()
    const input = await setReplyDraft('第一版')
    const submit = input.form!.querySelector('button')!
    submit.click()
    await flushPromises()
    expect(confirm).not.toHaveBeenCalled()
    await setReplyDraft('补充后 & 私人回复', input)
    input.setSelectionRange(2, 4)
    ready.resolve()
    await flushPromises()
    expect(confirm).toHaveBeenCalledOnce()
    expect(confirm.mock.calls[0]![0]).toContain(i18n.global.t('journal.community.discardReplies'))
    expect(router.currentRoute.value.path).toBe('/community')
    expect(host.dialog.open).toBe(true)
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe('补充后 & 私人回复')
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 4])
    expect(input.disabled).toBe(false)
    expect(submit.textContent).toBe(i18n.global.t('comment.loginRequiredTitle'))
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
    expect(runtime.UI.toast).not.toHaveBeenCalled()
    submit.click()
    await flushPromises()
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(router.currentRoute.value.query).toEqual({ redirect: '/community/discussions/' + id })
    expect(getActiveUpdateBlockerIds()).toEqual([])
    expect(host.dialog.open).toBe(false)
    expect(mocks.addComment).not.toHaveBeenCalled()
  })

  it('lets a guest sign in elsewhere and reply without reopening the dialog', async () => {
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    discussion.open(item())
    await flushPromises()
    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    expect(input.disabled).toBe(true)
    mocks.auth.user.id = 'owner'
    mocks.auth.isAuthenticated = true
    await nextTick()
    expect(input.hidden).toBe(false)
    expect(input.disabled).toBe(false)
    const submit = input.form!.querySelector('button')!
    expect(submit.textContent).toBe(i18n.global.t('comment.reply'))
    await setReplyDraft('新回复', input)
    mocks.addComment.mockResolvedValueOnce(reply('新回复'))
    submit.click()
    await flushPromises()
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: '新回复' })
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('also protects a draft in a previous discussion when signing in from a new one', async () => {
    const router = await loginRouter()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    mocks.auth.isInitialized = false
    discussion.open(item())
    await flushPromises()
    await setReplyDraft('上一条讨论的回复')
    mocks.auth.isInitialized = true
    const next = { ...item('新讨论'), id: '019ab001-0000-7000-8000-000000000002' }
    mocks.get.mockResolvedValueOnce({ ...next, is_closed: false })
    discussion.open(next)
    await flushPromises()
    document.querySelector<HTMLButtonElement>('#comment-form button')!.click()
    await flushPromises()
    expect(confirm).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.path).toBe('/community')
    host.dialog.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    expect(input.hidden).toBe(false)
    expect(input.value).toBe('上一条讨论的回复')
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
  })

  it('does not navigate away from a replacement dialog while login is loading', async () => {
    const router = await loginRouter()
    const ready = Promise.withResolvers<void>()
    router.beforeEach(() => ready.promise)
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    discussion.open(item())
    await flushPromises()
    document.querySelector<HTMLButtonElement>('#comment-form button')!.click()
    await flushPromises()
    expect(mocks.push).toHaveBeenCalledOnce()
    runtime.UI.openDialog('<h2 id="dialog-title">新弹窗</h2>', 'other-dialog')
    ready.resolve()
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/community')
    expect(host.dialog.open).toBe(true)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
    expect(mocks.addComment).not.toHaveBeenCalled()
  })

  it('allows a new login attempt in the same discussion while an old navigation finishes', async () => {
    const router = await loginRouter()
    const first = Promise.withResolvers<void>()
    router.beforeEach(vi.fn().mockReturnValueOnce(first.promise))
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) runtime.UI.closeDialog()
      discussion.open(item())
      await flushPromises()
      document.querySelector<HTMLButtonElement>('#comment-form button')!.click()
      await flushPromises()
    }
    first.resolve()
    await flushPromises()
    expect(mocks.push).toHaveBeenCalledTimes(2)
    expect(router.currentRoute.value.name).toBe('login')
    expect(host.dialog.open).toBe(false)
    expect(runtime.UI.toast).not.toHaveBeenCalled()
    expect(mocks.addComment).not.toHaveBeenCalled()
  })

  it('allows retry from the keyboard after a blocked guest login', async () => {
    const router = await loginRouter()
    const allow = router.beforeEach(() => false)
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    discussion.open(item())
    await flushPromises()
    const login = document.querySelector<HTMLButtonElement>('#comment-form button')!
    login.focus()
    login.click()
    // A browser drops focus when the submit button is disabled.
    login.blur()
    await flushPromises()
    expect(document.activeElement).toBe(login)
    expect(login.disabled).toBe(false)
    expect(login.textContent).toBe(i18n.global.t('comment.loginRequiredTitle'))
    expect(getActiveUpdateBlockerIds()).toEqual([])
    expect(host.dialog.open).toBe(true)
    expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
      i18n.global.t('journal.toast.connectFailed'),
      undefined,
      { type: 'error' }
    )
    allow()
    login.click()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('login')
    expect(host.dialog.open).toBe(false)
    expect(mocks.addComment).not.toHaveBeenCalled()
  })

  it('keeps a live composition when the account settles as a guest and focuses login when cleared', async () => {
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    mocks.auth.isInitialized = false
    discussion.open(item())
    await flushPromises()
    const input = document.querySelector<HTMLInputElement>('#comment-form input')!
    const login = input.form!.querySelector('button')!
    input.focus()
    input.dispatchEvent(new Event('compositionstart'))
    mocks.auth.isInitialized = true
    await nextTick()
    expect(input.disabled).toBe(false)
    expect(login.disabled).toBe(true)
    expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
    await setReplyDraft('想留下的文字', input)
    input.dispatchEvent(new Event('compositionend'))
    expect(input.hidden).toBe(false)
    expect(input.value).toBe('想留下的文字')
    expect(login.textContent).toBe(i18n.global.t('comment.loginRequiredTitle'))
    await setReplyDraft('', input)
    expect(document.activeElement).toBe(login)
    expect(input.hidden).toBe(true)
    expect(getActiveUpdateBlockerIds()).toEqual([])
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

  it('finishes an already sent reply for its original discussion without polluting the replacement', async () => {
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

    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: '待取消回复' })
    const otherReplies = vi.fn()
    const otherId = '019ab001-0000-7000-8000-000000000002'
    mocks.get.mockResolvedValueOnce({ ...item('另一个讨论'), id: otherId, is_closed: false })
    discussion.open({ ...item(), id: otherId, title: '另一个讨论' }, otherReplies)
    expect(mocks.addComment.mock.calls[0]).toHaveLength(2)

    finish({
      user: { username: '迟到作者' },
      created_at: '2026-11-11T00:00:00Z',
      content: '待取消回复',
    })
    await flushPromises()
    expect(document.querySelector('#dialog-title')?.textContent).toBe('另一个讨论')
    expect(document.querySelector('#journal-comments')?.textContent).not.toContain('待取消回复')
    expect(onReplies).toHaveBeenCalledExactlyOnceWith(1)
    expect(otherReplies.mock.calls.every(([total]) => total === 0)).toBe(true)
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
      expect(more.textContent).toBe(i18n.global.t('common.loadingMore'))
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
      const status = host.content.querySelector<HTMLElement>('[data-comment-status]')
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
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(false)
    document.querySelector<HTMLButtonElement>('[data-more-comments]')!.click()
    await flushPromises()
    expect(replyTexts()).toEqual(['valid'])
    expect(document.querySelector<HTMLButtonElement>('[data-more-comments]')!.hidden).toBe(true)
    expect(document.querySelector<HTMLButtonElement>('#comment-form button')!.disabled).toBe(false)
  })

  it('keeps reply submission independent of pagination failure and retry', async () => {
    const page = Promise.withResolvers<unknown>()
    const retry = Promise.withResolvers<unknown>()
    const submission = Promise.withResolvers<unknown>()
    mocks.addComment.mockReturnValueOnce(submission.promise)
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
    expect(form.querySelector('button')!.disabled).toBe(false)
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: '草稿' })
    expect(form.querySelector('button')!.disabled).toBe(true)
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(more.textContent).toBe(i18n.global.t('common.loadingMore'))
    page.reject(new Error('offline'))
    await flushPromises()
    expect(more.textContent).toBe(i18n.global.t('common.retry'))
    expect(more.disabled).toBe(false)
    expect(more.getAttribute('aria-disabled')).not.toBe('true')
    expect(more.hidden).toBe(false)
    expect(form.querySelector('button')!.disabled).toBe(true)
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
    submission.resolve(reply('草稿'))
    await flushPromises()
    expect(replyTexts()).toEqual(['existing', 'new', '草稿'])
    expect(input.value).toBe('')
    expect(form.querySelector('button')!.disabled).toBe(false)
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

  it('preserves keyboard focus on guest sign-in when the full discussion loads', async () => {
    const finishDetails = delayDetails()
    mocks.auth.user.id = undefined
    mocks.auth.isAuthenticated = false
    discussion.open(item())
    const login = document.querySelector<HTMLButtonElement>('#comment-form button')!
    login.focus()
    finishDetails()
    await flushPromises()
    expect(login.isConnected).toBe(false)
    expect(document.activeElement).toBe(document.querySelector('#comment-form button'))
    expect(document.querySelector<HTMLInputElement>('#comment-form input')!.hidden).toBe(true)
  })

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
    expect(more.disabled).toBe(false)
    expect(more.getAttribute('aria-disabled')).toBe('true')
    expect(more.getAttribute('aria-busy')).toBe('true')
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

  it.each([
    { first: 'failure', draft: 'Newer draft' },
    { first: 'failure', draft: '' },
    { first: 'closure', draft: 'Newer draft' },
    { first: 'closure', draft: '' },
  ])(
    'keeps failed text available after closure ($first first, draft: "$draft")',
    async ({ first, draft }) => {
      const pending = Promise.withResolvers<typeof reply>()
      const details = Promise.withResolvers<JournalDiscussion & { is_closed: boolean }>()
      mocks.get.mockReturnValueOnce(details.promise)
      mocks.addComment.mockReturnValueOnce(pending.promise)
      discussion.open(item())
      const { input } = submitReply()
      await flushPromises()
      await setReplyDraft(draft, input)
      const fail = () => pending.reject(new Error('Reply rejected'))
      const close = () => details.resolve({ ...item(), is_closed: true })
      for (const finish of first === 'failure' ? [fail, close] : [close, fail]) {
        finish()
        await flushPromises()
      }

      const copies = host.content.querySelectorAll('[data-failed-reply] p')
      expect(Array.from(copies, (copy) => copy.textContent)).toEqual([reply.content])
      expect(host.content.querySelector('#comment-form, [data-edit-reply]')).toBeNull()
      const newer = host.content.querySelector<HTMLInputElement>('[data-closed-draft] input')
      expect(newer?.value).toBe(draft || undefined)
      expect(newer?.readOnly).toBe(draft ? true : undefined)
      expect(getActiveUpdateBlockerIds()).toEqual(['journal-discussion'])
      const clear = host.content.querySelector<HTMLButtonElement>('[data-clear-reply]')!
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
      runtime.UI.closeDialog()
      expect(confirm).toHaveBeenCalledOnce()
      expect(host.dialog.open).toBe(true)
      clear.focus()
      clear.click()
      await nextTick()
      expect(host.content.querySelector('[data-failed-reply]')).toBeNull()
      expect(document.activeElement).toBe(newer ?? host.content.querySelector('#discussion-closed'))
      expect(newer?.value).toBe(draft || undefined)
      expect(getActiveUpdateBlockerIds()).toEqual(draft ? ['journal-discussion'] : [])
      runtime.UI.closeDialog()
      expect(confirm).toHaveBeenCalledTimes(draft ? 2 : 1)
      expect(host.dialog.open).toBe(Boolean(draft))
      expect(mocks.addComment).toHaveBeenCalledExactlyOnceWith(id, { content: reply.content })
    }
  )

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
