import { onBeforeUnmount, onMounted, reactive, watch, type ShallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  discussionService,
  type DiscussionComment,
  type DiscussionCommentListResponse,
} from '@/api/discussionService'
import { isUuidV7String } from '@/types/publicId'
import { useUpdateBlocker } from '@/utils/app-update/updateBlockers'
import { mergeById, readFeedCursor } from '@/utils/feedPagination'
import { journalCategoryLabel } from './controlLabels'
import { discussionModel, type JournalDiscussion } from './models'
import type { JournalRuntime } from './runtime'
import { useJournalAccount } from './useJournalAccount'

export function useJournalDiscussion(runtime: ShallowRef<JournalRuntime | null>) {
  const { locale, t } = useI18n({ useScope: 'global' })
  const lifetime = new AbortController()
  const failedReplies = reactive(new Map<symbol, Set<string>>())
  const operations = useJournalAccount(runtime, 'dialog', () => {
    failedReplies.clear()
    document.querySelectorAll('#app-dialog [data-failed-reply]').forEach((row) => row.remove())
  })
  const protectedReplies = reactive(new Set<symbol>())
  const hasProtectedReplies = () => protectedReplies.size > 0 || failedReplies.size > 0
  useUpdateBlocker('journal-discussion', hasProtectedReplies)
  let dialogController: AbortController | null = null
  function open(item: JournalDiscussion, onReplies?: (total: number) => void) {
    const ui = runtime.value?.UI
    if (!ui) return
    const esc = ui.escape
    const protection = Symbol()
    let discarded = false
    let viewController: AbortController | null = null
    function onDiscard() {
      discarded = true
      failedReplies.delete(protection)
      viewController?.abort()
      protectedReplies.delete(protection)
    }
    let discussion = item,
      comments: DiscussionComment[] = [],
      cursor: string | null = null
    const cursors = new Set<string>()
    function applyPage(page: DiscussionCommentListResponse) {
      const next = readFeedCursor(page, cursors)
      comments = mergeById(comments, page.items)
      if (next) cursors.add(next)
      cursor = next
    }
    let state: 'preview' | 'loading' | 'ready' | 'closed' | 'failed' = isUuidV7String(item.id)
      ? 'loading'
      : 'preview'
    let finished = false
    let hasClosedDraft = false
    const rows = (items = comments) =>
      items
        .map(
          (comment) =>
            `<div class="comment-entry"><b>${esc(comment.user.username)}</b><small>${esc(comment.created_at.slice(0, 10))}</small><p>${esc(comment.content).replace(/\n/g, '<br>')}</p></div>`
        )
        .join('')
    function appendRows(start: number) {
      const target = document.querySelector('#journal-comments')
      target?.insertAdjacentHTML('beforeend', rows(comments.slice(start)))
      return target?.children.item(start)
    }
    function replyMarkup() {
      const label = esc(t('journal.community.replyLabel'))
      if (state === 'closed') {
        const draft = hasClosedDraft
          ? `<div class="comment-form"><input name="comment" aria-label="${label}" aria-describedby="discussion-closed" readonly></div>`
          : ''
        return `<p id="discussion-closed" class="dialog-copy discussion-closed" role="status">${esc(t('journal.community.closed'))}</p>${draft}`
      }
      return `<form id="comment-form" class="comment-form"><input name="comment" placeholder="${esc(t('comment.placeholder'))}" aria-label="${label}" maxlength="500" required><button type="submit" class="button button-dark button-small" ${state === 'ready' ? '' : 'disabled'} ${state === 'loading' ? 'aria-busy="true"' : ''}>${esc(t(state === 'loading' ? 'common.loading' : 'comment.reply'))}</button></form>`
    }
    const render = () => {
      const failure =
        state === 'failed'
          ? `<p class="dialog-copy" role="status" data-discussion-error>${esc(t('journal.toast.discussionFailed'))}</p><button class="text-button" data-discussion-retry>${esc(t('common.retry'))}</button>`
          : ''
      const reply = replyMarkup()
      ui.openDialog(
        `<span class="badge badge-purple discussion-category" data-category="${esc(discussion.category)}">${esc(journalCategoryLabel(discussion.category, t))}</span><h2 id="dialog-title" style="margin-top:14px">${esc(discussion.title)}</h2><div class="discussion-meta"><span>${esc(discussion.author)}</span><span>·</span><span>${esc(discussion.time)}</span></div><p class="dialog-copy">${esc(discussion.text).replace(/\n/g, '<br>')}</p><div id="journal-comments">${rows()}</div><p class="dialog-copy" role="status" tabindex="-1" data-comment-status ${finished ? '' : 'hidden'}>${esc(t('common.noMoreItems'))}</p><button class="text-button" data-more-comments ${cursor ? '' : 'hidden'}>${esc(t('comment.loadMoreReplies'))}</button>${failure}${reply}`,
        'discussion-dialog',
        { key: `discussion:${item.id}`, labelKey: 'journal.nav.discussions', render, onDiscard }
      )
      let pending = false
      let replyPending = false
      let draftRevision = 0
      let composing = false
      let refreshPending = false
      const input = document.querySelector<HTMLInputElement>('#app-dialog .comment-form input')
      const submit = document.querySelector<HTMLButtonElement>('#comment-form button')
      const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')
      const status = document.querySelector<HTMLElement>('[data-comment-status]')
      const failures = document.createElement('div')
      const canRestore = () => !pending && !composing && input?.value === ''
      function syncReplyState() {
        if (submit) submit.disabled = pending || composing || state !== 'ready'
        for (const edit of failures.querySelectorAll<HTMLButtonElement>('[data-edit-reply]')) {
          edit.disabled = !canRestore()
        }
        if (!discarded && (replyPending || composing || Boolean(input?.value.trim()))) {
          protectedReplies.add(protection)
        } else protectedReplies.delete(protection)
      }
      function setPending(action: 'reply' | 'more' | null) {
        pending = action !== null
        replyPending = action === 'reply'
        syncReplyState()
        if (submit) {
          if (action === 'reply') submit.setAttribute('aria-busy', 'true')
          else submit.removeAttribute('aria-busy')
          submit.textContent = t(action === 'reply' ? 'common.loading' : 'comment.reply')
        }
        if (more) {
          more.setAttribute('aria-disabled', String(pending))
          if (action === 'more') more.setAttribute('aria-busy', 'true')
          else more.removeAttribute('aria-busy')
          more.textContent = t(action === 'more' ? 'common.loading' : 'comment.loadMoreReplies')
        }
      }
      const controller = new AbortController()
      dialogController = controller
      viewController = controller
      const options = { signal: controller.signal }
      function removeFailure(content: string) {
        const saved = failedReplies.get(protection)
        if (!saved?.delete(content)) return
        if (!saved.size) failedReplies.delete(protection)
        for (const row of failures.children) {
          if (row.getAttribute('data-failed-reply') === content) {
            row.remove()
            break
          }
        }
      }
      let failureId = 0
      function showFailure(content: string) {
        if (!input?.form) return
        // Use text rather than extra fields: the dialog snapshots controls by index on Back.
        const id = `failed-reply-${++failureId}`
        const row = document.createElement('div')
        row.className = 'comment-entry'
        row.dataset['failedReply'] = content
        row.innerHTML = `<b>${esc(t('comment.error.addFailed'))}</b><p id="${id}" style="white-space:pre-wrap;user-select:text">${esc(content)}</p><div class="dialog-actions"><button type="button" class="text-button" data-edit-reply aria-describedby="${id}">${esc(t('common.edit'))}</button><button type="button" class="text-button" data-clear-reply aria-describedby="${id}">${esc(t('spatial.clearDraft'))}</button></div>`
        failures.append(row)
        if (!failures.isConnected) input.form.after(failures)
      }
      failures.addEventListener(
        'click',
        (event) => {
          if (!input || !(event.target instanceof Element)) return
          const button = event.target.closest('[data-edit-reply],[data-clear-reply]')
          const content = button?.closest('[data-failed-reply]')?.getAttribute('data-failed-reply')
          if (!button || !content || !failedReplies.get(protection)?.has(content)) return
          if (button.hasAttribute('data-edit-reply')) {
            if (!canRestore()) return
            input.value = content
            edited()
          }
          removeFailure(content)
          input.focus()
        },
        options
      )
      for (const content of failedReplies.get(protection) ?? []) showFailure(content)
      function edited() {
        draftRevision++
        syncReplyState()
      }
      function finishComposition() {
        if (!composing) return
        composing = false
        if (refreshPending) refresh()
        else syncReplyState()
      }
      input?.addEventListener('input', edited, options)
      input?.addEventListener(
        'compositionstart',
        () => {
          composing = true
          edited()
        },
        options
      )
      input?.addEventListener('compositionend', finishComposition, options)
      input?.addEventListener('blur', finishComposition, options)
      controller.signal.addEventListener(
        'abort',
        () => {
          replyPending = false
          composing = false
          failures.remove()
          // Back can restore this view before a deferred refresh has rendered its read-only field.
          if (refreshPending && state === 'closed') hasClosedDraft = Boolean(input?.value.trim())
          syncReplyState()
        },
        { once: true }
      )
      if (!input) syncReplyState()
      if (state === 'loading') {
        void load(controller.signal, () => {
          // Replacing the input mid-composition would turn the candidate into plain text.
          if (composing) refreshPending = true
          else refresh()
        })
      }
      document.querySelector('[data-discussion-retry]')?.addEventListener('click', () => {
        if (controller.signal.aborted || state !== 'failed') return
        state = 'loading'
        refresh()
      })
      document.querySelector('#comment-form')?.addEventListener('submit', (event) => {
        event.preventDefault()
        const form = event.currentTarget as HTMLFormElement
        const input = form.elements.namedItem('comment') as HTMLInputElement
        const submitted = input.value
        const content = submitted.trim()
        if (!content || pending || composing || controller.signal.aborted || state !== 'ready')
          return
        const submittedRevision = draftRevision
        const hadReplyFocus = form.contains(document.activeElement)
        setPending('reply')
        void (async () => {
          let currentSession: (() => boolean) | undefined
          const active = () => !controller.signal.aborted && currentSession?.()
          try {
            currentSession = await operations.requireAccount(() => !controller.signal.aborted)
            if (!active()) return
            const response = await discussionService.addComment(
              item.id,
              { content },
              { signal: controller.signal, skipErrorToast: true }
            )
            if (!active()) return
            const start = comments.length
            comments = mergeById(comments, [response])
            if (comments.length > start) {
              appendRows(start)
              discussion.replies++
              onReplies?.(discussion.replies)
            }
            if (draftRevision === submittedRevision && input.value === submitted) input.value = ''
            removeFailure(content)
            if (
              form.contains(document.activeElement) ||
              (hadReplyFocus && document.activeElement === document.body)
            ) {
              input.focus({ preventScroll: true })
            }
            ui.toast(t('comment.submitSuccess'))
          } catch {
            if (!active()) return
            const saved = failedReplies.get(protection) ?? new Set<string>()
            if (input.value.trim() !== content && !saved.has(content)) {
              saved.add(content)
              failedReplies.set(protection, saved)
              showFailure(content)
            }
            ui.toast(t('comment.error.addFailed'))
          } finally {
            if (!controller.signal.aborted) setPending(null)
          }
        })()
      })
      more?.addEventListener('click', () => {
        if (!cursor || pending || controller.signal.aborted) return
        setPending('more')
        void discussionService
          .getComments(
            item.id,
            { limit: 20, cursor },
            { signal: controller.signal, skipErrorToast: true }
          )
          .then((page) => {
            if (controller.signal.aborted) return
            const start = comments.length
            applyPage(page)
            const firstNew = appendRows(start)
            finished = !cursor
            if (status) status.hidden = !finished
            if (document.activeElement === more) {
              const target = firstNew ?? (finished ? status : null)
              if (target instanceof HTMLElement) {
                target.tabIndex = -1
                target.focus()
              }
            }
            more.hidden = finished
          })
          .catch(() => {
            if (!controller.signal.aborted) {
              ui.toast(t('comment.error.fetchRepliesFailed'))
            }
          })
          .finally(() => {
            if (!controller.signal.aborted) setPending(null)
          })
      })
    }
    function refresh() {
      const field = document.querySelector<HTMLInputElement>('#comment-form input')
      const focused = field === document.activeElement
      // Back navigation restores the value from the dialog snapshot by field index.
      if (state === 'closed') hasClosedDraft = Boolean(field?.value.trim())
      render()
      const restored = document.querySelector<HTMLInputElement>('#app-dialog .comment-form input')
      if (field && restored) {
        restored.value = field.value
        restored.dispatchEvent(new Event('input', { bubbles: true }))
        restored.setSelectionRange(
          field.selectionStart,
          field.selectionEnd,
          field.selectionDirection ?? 'none'
        )
        if (focused) restored.focus({ preventScroll: true })
      }
    }
    async function load(signal: AbortSignal, onSettled: () => void) {
      const requests = new AbortController()
      signal.addEventListener('abort', () => requests.abort(), { once: true })
      const config = { signal: requests.signal, skipErrorToast: true }
      try {
        const [full, page] = await Promise.all([
          discussionService.get(item.id, config),
          discussionService.getComments(item.id, { limit: 20 }, config),
        ])
        if (signal.aborted) return
        discussion = discussionModel(full)
        applyPage(page)
        onReplies?.(discussion.replies)
        state = full.is_closed ? 'closed' : 'ready'
      } catch {
        if (signal.aborted) return
        requests.abort()
        state = 'failed'
      }
      onSettled()
    }
    render()
  }
  function refreshLocalizedControls() {
    const root = document.querySelector('#app-dialog.discussion-dialog[open]')
    if (!root) return
    const category = root.querySelector<HTMLElement>('.discussion-category')
    if (category) category.textContent = journalCategoryLabel(category.dataset['category']!, t)
    const more = root.querySelector('[data-more-comments]')
    if (more)
      more.textContent = t(
        more.hasAttribute('aria-busy') ? 'common.loading' : 'comment.loadMoreReplies'
      )
    const status = root.querySelector('[data-comment-status]')
    if (status) status.textContent = t('common.noMoreItems')
    const closed = root.querySelector('.discussion-closed')
    if (closed) closed.textContent = t('journal.community.closed')
    const input = root.querySelector<HTMLInputElement>('.comment-form input')
    if (input) {
      if (!input.readOnly) input.placeholder = t('comment.placeholder')
      input.setAttribute('aria-label', t('journal.community.replyLabel'))
    }
    const submit = root.querySelector('#comment-form button[type="submit"]')
    if (submit)
      submit.textContent = t(submit.hasAttribute('aria-busy') ? 'common.loading' : 'comment.reply')
    for (const label of root.querySelectorAll('[data-failed-reply] b')) {
      label.textContent = t('comment.error.addFailed')
    }
    for (const edit of root.querySelectorAll('[data-edit-reply]'))
      edit.textContent = t('common.edit')
    for (const clear of root.querySelectorAll('[data-clear-reply]'))
      clear.textContent = t('spatial.clearDraft')
    const failure = root.querySelector('[data-discussion-error]')
    if (failure) failure.textContent = t('journal.toast.discussionFailed')
    const retry = root.querySelector('[data-discussion-retry]')
    if (retry) retry.textContent = t('common.retry')
  }
  watch(locale, refreshLocalizedControls, { flush: 'post' })
  onMounted(() => {
    document.querySelector('#app-dialog')?.addEventListener(
      'journalbeforeclose',
      (event) => {
        if (hasProtectedReplies() && !window.confirm(t('journal.community.discardReplies'))) {
          event.preventDefault()
        }
      },
      { signal: lifetime.signal }
    )
    document.addEventListener(
      'dialogwillchange',
      () => {
        dialogController?.abort()
        dialogController = null
      },
      { signal: lifetime.signal }
    )
  })
  onBeforeUnmount(() => {
    dialogController?.abort()
    lifetime.abort()
  })
  return { open }
}
