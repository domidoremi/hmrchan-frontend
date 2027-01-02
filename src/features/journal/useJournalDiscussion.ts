import { onBeforeUnmount, onMounted, reactive, watch, type ShallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { defaultWindow, useEventListener } from '@vueuse/core'
import { ApiError } from '@/api/client'
import { discussionService, type DiscussionComment } from '@/api/discussionService'
import { isUuidV7String } from '@/types/publicId'
import { journalCategoryLabel } from './controlLabels'
import { mergeById, readFeedCursor } from '@/utils/feedPagination'
import { isUnmodifiedPrimaryClick } from '@/utils/linkClick'
import { useUpdateBlocker } from '@/utils/app-update/updateBlockers'
import { discussionModel, type JournalDiscussion } from './models'
import type { JournalResourceState } from './resourceState'
import type { JournalRuntime } from './runtime'
import { useJournalAccount } from './useJournalAccount'
import { useDialogLink } from './dialogNavigation'

export function useJournalDiscussion(runtime: ShallowRef<JournalRuntime | null>) {
  const { locale, t } = useI18n({ useScope: 'global' })
  const router = useRouter()
  const pushLink = useDialogLink(router)
  const lifetime = new AbortController()
  const failedReplies = reactive(new Map<symbol, Set<string>>())
  const protectedReplies = reactive(new Set<symbol>())
  const hasProtectedReplies = () => protectedReplies.size > 0 || failedReplies.size > 0
  useUpdateBlocker('journal-discussion', hasProtectedReplies)
  useEventListener(
    () => (hasProtectedReplies() ? defaultWindow : null),
    'beforeunload',
    (event) => event.preventDefault()
  )
  const operations = useJournalAccount(runtime, 'dialog', () => {
    failedReplies.clear()
    document.querySelectorAll('#app-dialog [data-failed-reply]').forEach((row) => row.remove())
  })
  let changingView: (() => void) | undefined
  let rendering = false
  let version = 0
  let linkAttempt = 0
  let refreshControls: (() => void) | undefined
  function open(item: JournalDiscussion, onReplies?: (total: number) => void) {
    const ui = runtime.value?.UI
    if (!ui) return
    const esc = ui.escape
    const protection = Symbol()
    let discarded = false
    let reads = new AbortController()
    let composing = false
    let refreshPending = false
    let failures: HTMLElement | undefined
    function onDiscard() {
      discarded = true
      reads.abort()
      failedReplies.delete(protection)
      protectedReplies.delete(protection)
    }
    let discussion = item,
      comments: DiscussionComment[] = [],
      cursor: string | null = null,
      pending = false
    let closed = Boolean(item.closed),
      renderedVersion = version
    let details: JournalResourceState = 'idle'
    let replies: JournalResourceState = 'idle'
    const seenCursors = new Set<string>()
    let draftRevision = 0
    let visit = 0
    let savedDraft: ReturnType<typeof readDraft>
    function edited() {
      draftRevision++
      syncReplyState()
    }
    const isCurrent = () => renderedVersion === version && !lifetime.signal.aborted && !discarded
    function updateLoadControls() {
      const root = document.querySelector('#app-dialog.discussion-dialog[open]')
      if (!root || !isCurrent()) return
      const detailError = root.querySelector<HTMLElement>('#discussion-error')!
      detailError.hidden = details !== 'error'
      detailError.textContent = detailError.hidden ? '' : t('journal.toast.discussionFailed')
      const retry = root.querySelector<HTMLButtonElement>('[data-retry-discussion]')!
      retry.hidden = details !== 'error' && (details !== 'loading' || replies === 'loading')
      retry.disabled = details === 'loading'
      retry.textContent = t(retry.disabled ? 'common.loading' : 'common.retry')
      const replyError = root.querySelector<HTMLElement>('#replies-error')!
      replyError.hidden = replies !== 'error'
      replyError.textContent = replyError.hidden ? '' : t('comment.error.fetchRepliesFailed')
      const more = root.querySelector<HTMLButtonElement>('[data-more-comments]')!
      more.hidden = !cursor && replies !== 'error' && replies !== 'loading'
      const replyLoading = replies === 'loading'
      more.textContent = t(
        replyLoading
          ? cursor
            ? 'common.loadingMore'
            : 'common.loading'
          : replies === 'error'
            ? 'common.retry'
            : 'comment.loadMoreReplies'
      )
      more.setAttribute('aria-disabled', String(replyLoading))
      if (replyLoading) more.setAttribute('aria-busy', 'true')
      else more.removeAttribute('aria-busy')
      root.querySelector('#journal-comments')!.setAttribute('aria-busy', String(replyLoading))
      const status = root.querySelector<HTMLElement>('[data-comment-status]')!
      status.hidden = replies !== 'ready' || Boolean(cursor)
      status.textContent = t('common.noMoreItems')
    }
    const rows = (items = comments) =>
      items
        .map(
          (comment) =>
            `<div class="comment-entry" data-comment-id="${esc(comment.id)}"><b>${esc(comment.user.username)}</b><small>${esc(comment.created_at.slice(0, 10))}</small><p>${esc(comment.content).replace(/\n/g, '<br>')}</p></div>`
        )
        .join('')
    function updateRows() {
      const target = document.querySelector('#journal-comments')
      if (!target || !isCurrent()) return
      let firstNew: HTMLElement | undefined
      for (const comment of comments) {
        const existing = Array.from(target.children).find(
          (row) => row.getAttribute('data-comment-id') === comment.id
        )
        if (existing) continue
        target.insertAdjacentHTML('beforeend', rows([comment]))
        firstNew ??= target.lastElementChild as HTMLElement
      }
      return firstNew
    }
    const replyField = () =>
      document.querySelector<HTMLInputElement>(
        '#app-dialog.discussion-dialog[open] .comment-form input'
      )
    function readDraft() {
      const field = replyField()
      if (!field) return
      const { value, selectionStart, selectionEnd, selectionDirection } = field
      return { value, selectionStart, selectionEnd, selectionDirection }
    }
    function syncReplyState() {
      const input = isCurrent() ? replyField() : undefined
      const guest = operations.isGuest()
      const loginOnly = guest && !closed && !input?.value && !composing
      if (
        !discarded &&
        ((pending && !loginOnly) ||
          composing ||
          Boolean((input?.value ?? savedDraft?.value)?.trim()))
      )
        protectedReplies.add(protection)
      else protectedReplies.delete(protection)
      if (!isCurrent()) return
      const submit = document.querySelector<HTMLButtonElement>('#comment-form button')
      if (submit) {
        submit.disabled = pending || composing
        submit.toggleAttribute('aria-busy', pending)
        if (pending) submit.setAttribute('aria-busy', 'true')
        submit.textContent = t(
          pending ? 'common.loading' : guest ? 'comment.loginRequiredTitle' : 'comment.reply'
        )
      }
      if (input && !closed) {
        if (loginOnly && input === document.activeElement) submit?.focus({ preventScroll: true })
        input.hidden = loginOnly
        input.disabled = loginOnly
      }
      for (const edit of failures?.querySelectorAll<HTMLButtonElement>('[data-edit-reply]') ?? []) {
        edit.disabled = !canRestore()
      }
    }
    function canRestore() {
      return !closed && !pending && !composing && replyField()?.value === ''
    }
    function canLeaveForLogin() {
      if (
        !composing &&
        (!hasProtectedReplies() ||
          window.confirm(
            t('comment.loginRequiredTitle') + '\n\n' + t('journal.community.discardReplies')
          ))
      )
        return true
      replyField()?.focus({ preventScroll: true })
      return false
    }
    function removeFailure(content: string) {
      const saved = failedReplies.get(protection)
      if (!saved?.delete(content)) return
      if (!saved.size) failedReplies.delete(protection)
      for (const row of failures?.children ?? []) {
        if (row.getAttribute('data-failed-reply') === content) {
          row.remove()
          break
        }
      }
    }
    let failureId = 0
    function showFailure(content: string) {
      if (!failures) return
      // Use text rather than extra fields: the dialog snapshots controls by index on Back.
      const id = `failed-reply-${++failureId}`
      const row = document.createElement('div')
      row.className = 'comment-entry'
      row.dataset['failedReply'] = content
      row.innerHTML = `<b>${esc(t('comment.error.addFailed'))}</b><p id="${id}" style="white-space:pre-wrap;user-select:text">${esc(content)}</p><div class="dialog-actions"><button type="button" class="text-button" data-edit-reply aria-describedby="${id}">${esc(t('common.edit'))}</button><button type="button" class="text-button" data-clear-reply aria-describedby="${id}">${esc(t('spatial.clearDraft'))}</button></div>`
      if (closed) row.querySelector('[data-edit-reply]')?.remove()
      failures.append(row)
      // Closed discussions have no form, but failed submissions still need to be recoverable.
      if (!failures.isConnected)
        document
          .querySelector('#app-dialog.discussion-dialog[open] #dialog-content')
          ?.append(failures)
    }
    function saveFields() {
      visit++
      savedDraft = readDraft()
      syncReplyState()
    }
    function clearSubmittedDraft(submitted: string, revision: number, hadFocus: boolean) {
      if (draftRevision !== revision) return
      if (!isCurrent()) {
        if (savedDraft?.value === submitted) savedDraft = undefined
        return
      }
      const field = replyField()
      if (!field || field.value !== submitted) return
      if (field.readOnly) {
        if (document.activeElement === field) {
          document.querySelector<HTMLElement>('#discussion-closed')?.focus({ preventScroll: true })
        }
        field.closest('[data-closed-draft]')?.remove()
        return
      }
      field.value = ''
      if (
        field.form?.contains(document.activeElement) ||
        (hadFocus && document.activeElement === document.body)
      ) {
        field.focus({ preventScroll: true })
      }
    }
    const replyArea = () => {
      if (!closed)
        return `<form id="comment-form" class="comment-form"><input name="comment" placeholder="${esc(t('comment.placeholder'))}" aria-label="${esc(t('journal.community.replyLabel'))}" maxlength="500" required><button id="discussion-submit" type="submit" class="button button-dark button-small">${esc(t('comment.reply'))}</button></form>`
      const draft = savedDraft?.value.trim()
        ? `<label class="comment-form" data-closed-draft><span>${esc(t('journal.community.draft'))}</span><input name="comment" aria-label="${esc(t('journal.community.replyLabel'))}" aria-describedby="discussion-closed" readonly></label>`
        : ''
      return `<p id="discussion-closed" class="dialog-copy discussion-closed" role="status" tabindex="-1">${esc(t('journal.community.closed'))}</p>${draft}`
    }
    function discussionLinks() {
      if (!isUuidV7String(item.id)) return []
      const detail = {
        id: 'discussion-details',
        route: router.resolve({ name: 'discussion-detail', params: { id: item.id } }),
        label: () => t('journal.community.openDiscussion'),
        title: undefined,
      }
      const post = discussion.reference
      if (!post || !isUuidV7String(post.id)) return [detail]
      return [
        {
          id: 'discussion-reference',
          route: router.resolve({ name: 'post-detail', params: { id: post.id } }),
          label: () => t('community.referencedPost'),
          title: () => post.title || t('post.untitled'),
        },
        detail,
      ]
    }
    async function followLink(path: string) {
      const attempt = ++linkAttempt
      const fromVisit = visit
      // Hydration may replace the anchor, the reference, or the entire discussion.
      const stillOpen = () =>
        isCurrent() &&
        visit === fromVisit &&
        discussionLinks().some(({ route }) => route.fullPath === path)
      try {
        await pushLink(path, stillOpen)
      } catch {
        if (attempt === linkAttempt && stillOpen()) ui!.toast(t('toast.actionFailed'))
      }
    }
    const render = () => {
      if (reads.signal.aborted) reads = new AbortController()
      const links = discussionLinks()
      const actions = links.map(({ id, route, label, title }) => {
        const text = title
          ? `<small>${esc(label())}</small><span>${esc(title())}</span>`
          : esc(label())
        return `<a class="text-button" id="${id}" href="${esc(route.href)}"><span>${text}</span>${ui.icon('arrow')}</a>`
      })
      const linkArea = actions.length
        ? `<div class="discussion-links">${actions.join('')}</div>`
        : ''
      rendering = true
      ui.openDialog(
        `<span class="badge badge-purple discussion-category" data-category="${esc(discussion.category)}">${esc(journalCategoryLabel(discussion.category, t))}</span><h2 id="dialog-title" style="margin-top:14px">${esc(discussion.title)}</h2><div class="discussion-meta"><span>${esc(discussion.author)}</span><span>·</span><span>${esc(discussion.time)}</span></div><p class="dialog-copy">${esc(discussion.text).replace(/\n/g, '<br>')}</p>
        ${linkArea}
        <p class="dialog-copy" id="discussion-error" role="status" hidden></p><button type="button" class="text-button" data-retry-discussion aria-describedby="discussion-error" hidden></button><div id="journal-comments">${rows()}</div><p class="dialog-copy" role="status" tabindex="-1" data-comment-status hidden></p><p class="dialog-copy" id="replies-error" role="status" hidden></p><button type="button" class="text-button" data-more-comments aria-describedby="replies-error" hidden></button>${replyArea()}`,
        'discussion-dialog',
        {
          key: `discussion:${item.id}`,
          labelKey: 'journal.nav.discussions',
          saveFields,
          render,
          onDiscard,
          restoreFields: false,
        }
      )
      rendering = false
      renderedVersion = version
      for (const { id, route } of links) {
        const link = document.getElementById(id)!
        link.addEventListener('click', (event) => {
          if (!isUnmodifiedPrimaryClick(event)) return
          event.preventDefault()
          if (link.isConnected && isCurrent()) void followLink(route.fullPath)
        })
      }
      changingView = () => {
        reads.abort()
        if (details === 'loading') details = 'idle'
        if (replies === 'loading') replies = 'idle'
        composing = false
        refreshPending = false
        syncReplyState()
      }
      const restored = replyField()
      if (savedDraft && restored) {
        const { value, selectionStart, selectionEnd, selectionDirection } = savedDraft
        restored.value = value
        restored.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined)
      }
      savedDraft = undefined
      refreshControls = () => {
        updateLoadControls()
        syncReplyState()
        for (const { id, label, title } of links) {
          const element = document.getElementById(id)
          const caption = element?.querySelector(title ? 'small' : 'span')
          if (caption) caption.textContent = label()
          const name = element?.querySelector('small + span')
          if (name && title) name.textContent = title()
        }
      }
      updateLoadControls()
      document.querySelector('[data-retry-discussion]')?.addEventListener('click', () => {
        if (details === 'error') void loadDetails()
      })
      document.querySelector('[data-more-comments]')?.addEventListener('click', () => {
        if (replies === 'error' || cursor) void loadReplies()
      })
      const form = document.querySelector<HTMLFormElement>('#comment-form')
      form?.addEventListener('input', edited)
      const input = replyField()
      input?.addEventListener('compositionstart', () => {
        composing = true
        edited()
      })
      const finishComposition = () => {
        if (!composing) return
        composing = false
        if (refreshPending) {
          refreshPending = false
          savedDraft = readDraft()
          render()
        } else syncReplyState()
      }
      input?.addEventListener('compositionend', finishComposition)
      input?.addEventListener('blur', finishComposition)
      failures = document.createElement('div')
      for (const content of failedReplies.get(protection) ?? []) showFailure(content)
      failures.addEventListener('click', (event) => {
        if (!(event.target instanceof Element)) return
        const button = event.target.closest('[data-edit-reply],[data-clear-reply]')
        const content = button?.closest('[data-failed-reply]')?.getAttribute('data-failed-reply')
        const field = replyField()
        if (!button || !content || !failedReplies.get(protection)?.has(content)) return
        if (button.hasAttribute('data-edit-reply')) {
          if (!field || !canRestore()) return
          field.value = content
          edited()
        }
        removeFailure(content)
        const target = field ?? document.querySelector<HTMLElement>('#discussion-closed')
        target?.focus()
        syncReplyState()
      })
      syncReplyState()
      form?.addEventListener('submit', (event) => {
        event.preventDefault()
        const input = form.elements.namedItem('comment') as HTMLInputElement
        const submitted = input.value
        const content = submitted.trim()
        const signingIn = operations.isGuest()
        if (
          (!content && !signingIn) ||
          pending ||
          composing ||
          closed ||
          !isCurrent() ||
          !isUuidV7String(item.id)
        )
          return
        const submittedRevision = draftRevision
        const submittedVisit = visit
        const hadReplyFocus = form.contains(document.activeElement)
        pending = true
        syncReplyState()
        void (async () => {
          let validSession: (() => boolean) | undefined
          try {
            validSession = await operations.requireAccount(
              () => isCurrent() && !closed && submittedVisit === visit,
              {
                redirect: '/community/discussions/' + item.id,
                canLeave: canLeaveForLogin,
                push: pushLink,
              }
            )
            if (
              signingIn ||
              !validSession ||
              !validSession() ||
              !isCurrent() ||
              closed ||
              submittedVisit !== visit
            )
              return
            const response = await discussionService.addComment(item.id, { content })
            if (!validSession()) return
            const existing = comments.findIndex((comment) => comment.id === response.id)
            if (existing < 0) {
              comments.push(response)
              discussion.replies++
              if (!discarded) onReplies?.(discussion.replies)
            } else comments[existing] = response
            clearSubmittedDraft(submitted, submittedRevision, hadReplyFocus)
            removeFailure(content)
            if (!isCurrent()) return
            updateRows()
            ui.toast(t('comment.submitSuccess'))
          } catch (error) {
            if (!validSession?.() || discarded) return
            const latest = isCurrent() ? replyField()?.value : savedDraft?.value
            if (latest?.trim() !== content) {
              const saved = failedReplies.get(protection) ?? new Set<string>()
              if (!saved.has(content)) {
                saved.add(content)
                failedReplies.set(protection, saved)
                if (isCurrent()) showFailure(content)
              }
            }
            if (!isCurrent()) return
            const message = error instanceof ApiError ? error.message : t('comment.error.addFailed')
            ui.toast(message, undefined, { type: 'error' })
          } finally {
            pending = false
            syncReplyState()
            if (
              signingIn &&
              hadReplyFocus &&
              isCurrent() &&
              document.activeElement === document.body
            ) {
              const field = replyField()
              const target = field?.hidden ? field.form?.querySelector('button') : field
              target?.focus({ preventScroll: true })
            }
          }
        })()
      })
      if (!isUuidV7String(item.id)) return
      if (details === 'idle') void loadDetails()
      if (replies === 'idle') void loadReplies()
    }
    async function loadDetails() {
      if (!isCurrent() || details === 'loading') return
      details = 'loading'
      const controller = reads
      updateLoadControls()
      try {
        const full = await discussionService.get(item.id, {
          signal: controller.signal,
          skipErrorToast: true,
        })
        if (!isCurrent() || controller.signal.aborted) {
          details = 'idle'
          return
        }
        discussion = discussionModel(full)
        closed = Boolean(full.is_closed)
        details = 'ready'
        onReplies?.(discussion.replies)
      } catch {
        if (controller.signal.aborted || !isCurrent()) return
        details = 'error'
        updateLoadControls()
        return
      }
      if (composing) refreshPending = true
      else {
        savedDraft = readDraft()
        render()
      }
    }
    async function loadReplies() {
      if (!isCurrent() || replies === 'loading') return
      replies = 'loading'
      const controller = reads
      const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')
      const paginating = Boolean(cursor)
      updateLoadControls()
      try {
        const response = await discussionService.getComments(
          item.id,
          cursor ? { limit: 20, cursor } : { limit: 20 },
          { signal: controller.signal, skipErrorToast: true }
        )
        if (!isCurrent() || controller.signal.aborted) {
          replies = 'idle'
          return
        }
        const next = readFeedCursor(response, seenCursors)
        if (cursor) {
          comments = mergeById(comments, response.items)
        } else {
          // A reply may have been submitted before the initial page arrived.
          const loaded = new Map(response.items.map((comment) => [comment.id, comment]))
          for (const comment of comments) loaded.set(comment.id, comment)
          comments = [...loaded.values()]
        }
        if (next) seenCursors.add(next)
        cursor = next
        replies = 'ready'
      } catch {
        if (controller.signal.aborted || !isCurrent()) return
        replies = 'error'
        if (paginating) ui!.toast(t('comment.error.fetchRepliesFailed'))
        updateLoadControls()
        return
      }
      const firstNew = updateRows()
      updateLoadControls()
      if (paginating && document.activeElement === more) {
        const target =
          firstNew ??
          (!cursor ? document.querySelector<HTMLElement>('[data-comment-status]') : null)
        if (target) {
          target.tabIndex = -1
          target.focus()
        }
      }
    }
    render()
  }
  function refreshLocalizedControls() {
    const root = document.querySelector('#app-dialog.discussion-dialog[open]')
    if (!root) return
    const category = root.querySelector<HTMLElement>('.discussion-category')
    if (category) category.textContent = journalCategoryLabel(category.dataset['category']!, t)
    refreshControls?.()
    const closed = root.querySelector('.discussion-closed')
    if (closed) closed.textContent = t('journal.community.closed')
    const draft = root.querySelector('[data-closed-draft] span')
    if (draft) draft.textContent = t('journal.community.draft')
    const input = root.querySelector<HTMLInputElement>('.comment-form input')
    if (input) {
      input.placeholder = t('comment.placeholder')
      input.setAttribute('aria-label', t('journal.community.replyLabel'))
    }
    for (const label of root.querySelectorAll('[data-failed-reply] b'))
      label.textContent = t('comment.error.addFailed')
    for (const edit of root.querySelectorAll('[data-edit-reply]'))
      edit.textContent = t('common.edit')
    for (const clear of root.querySelectorAll('[data-clear-reply]'))
      clear.textContent = t('spatial.clearDraft')
  }
  watch(locale, refreshLocalizedControls, { flush: 'post' })
  watch(operations.isGuest, () => refreshControls?.())
  onMounted(() => {
    document.querySelector('#app-dialog')?.addEventListener(
      'journalbeforeclose',
      (event) => {
        if (hasProtectedReplies() && !window.confirm(t('journal.community.discardReplies')))
          event.preventDefault()
      },
      { signal: lifetime.signal }
    )
    document.addEventListener(
      'dialogwillchange',
      () => {
        version++
        refreshControls = undefined
        if (!rendering) {
          changingView?.()
          changingView = undefined
        }
      },
      { signal: lifetime.signal }
    )
  })
  onBeforeUnmount(() => {
    changingView?.()
    lifetime.abort()
    failedReplies.clear()
    protectedReplies.clear()
  })
  return { open }
}
