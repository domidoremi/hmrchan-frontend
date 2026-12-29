import { onBeforeUnmount, onMounted, watch, type ShallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { ApiError } from '@/api/client'
import { discussionService, type DiscussionComment } from '@/api/discussionService'
import { ensureAuthStoreLoaded } from '@/services/authSurface'
import { useAuthStore } from '@/stores'
import { isUuidV7String } from '@/types/publicId'
import { journalCategoryLabel } from './controlLabels'
import { mergeById, readFeedCursor } from './feedPage'
import { discussionModel, type JournalDiscussion } from './models'
import type { JournalResourceState } from './resourceState'
import type { JournalRuntime } from './runtime'
import { useJournalOperationScope } from './useJournalOperationScope'

export function useJournalDiscussion(runtime: ShallowRef<JournalRuntime | null>) {
  const { locale, t } = useI18n({ useScope: 'global' })
  const auth = useAuthStore(),
    router = useRouter(),
    route = useRoute()
  const lifetime = new AbortController()
  const operations = useJournalOperationScope(() => auth.user?.id)
  let version = 0
  let refreshLoadControls: (() => void) | undefined
  function open(item: JournalDiscussion) {
    const ui = runtime.value?.UI
    if (!ui) return
    const esc = ui.escape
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
    }
    const isCurrent = () => renderedVersion === version && !lifetime.signal.aborted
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
      more.disabled = replies === 'loading'
      more.textContent = t(
        more.disabled
          ? cursor
            ? 'common.loadingMore'
            : 'common.loading'
          : replies === 'error'
            ? 'common.retry'
            : 'comment.loadMoreReplies'
      )
      root.querySelector('#journal-comments')!.setAttribute('aria-busy', String(more.disabled))
    }
    const rows = () =>
      comments
        .map(
          (comment) =>
            `<div class="comment-entry"><b>${esc(comment.user.username)}</b><small>${esc(comment.created_at.slice(0, 10))}</small><p>${esc(comment.content).replace(/\n/g, '<br>')}</p></div>`
        )
        .join('')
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
    function saveFields() {
      visit++
      savedDraft = readDraft()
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
        return `<form id="comment-form" class="comment-form"><input name="comment" placeholder="${esc(t('comment.placeholder'))}" aria-label="${esc(t('journal.community.replyLabel'))}" maxlength="500" required><button type="submit" class="button button-dark button-small">${esc(t('comment.reply'))}</button></form>`
      const draft = savedDraft?.value.trim()
        ? `<label class="comment-form" data-closed-draft><span>${esc(t('journal.community.draft'))}</span><input name="comment" aria-describedby="discussion-closed" readonly></label>`
        : ''
      return `<p id="discussion-closed" class="dialog-copy discussion-closed" role="status" tabindex="-1">${esc(t('journal.community.closed'))}</p>${draft}`
    }
    const render = () => {
      ui.openDialog(
        `<span class="badge badge-purple discussion-category" data-category="${esc(discussion.category)}">${esc(journalCategoryLabel(discussion.category, t))}</span><h2 id="dialog-title" style="margin-top:14px">${esc(discussion.title)}</h2><div class="discussion-meta"><span>${esc(discussion.author)}</span><span>·</span><span>${esc(discussion.time)}</span></div><p class="dialog-copy">${esc(discussion.text).replace(/\n/g, '<br>')}</p><p class="dialog-copy" id="discussion-error" role="status" hidden></p><button type="button" class="text-button" data-retry-discussion aria-describedby="discussion-error" hidden></button><div id="journal-comments">${rows()}</div><p class="dialog-copy" id="replies-error" role="status" hidden></p><button type="button" class="text-button" data-more-comments aria-describedby="replies-error" hidden></button>${replyArea()}`,
        'discussion-dialog',
        { key: `discussion:${item.id}`, labelKey: 'journal.nav.discussions', saveFields, render }
      )
      renderedVersion = version
      const restored = replyField()
      if (savedDraft && restored) {
        const { value, selectionStart, selectionEnd, selectionDirection } = savedDraft
        restored.value = value
        restored.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined)
      }
      savedDraft = undefined
      refreshLoadControls = updateLoadControls
      updateLoadControls()
      document.querySelector('[data-retry-discussion]')?.addEventListener('click', () => {
        if (details === 'error') void loadDetails()
      })
      document.querySelector('[data-more-comments]')?.addEventListener('click', () => {
        if (replies === 'error' || cursor) void loadReplies()
      })
      document.querySelector('#comment-form button')?.toggleAttribute('disabled', pending)
      const form = document.querySelector<HTMLFormElement>('#comment-form')
      form?.addEventListener('input', edited)
      form?.addEventListener('compositionstart', edited)
      form?.addEventListener('submit', (event) => {
        event.preventDefault()
        const input = form.elements.namedItem('comment') as HTMLInputElement
        const button = form.querySelector('button')!
        const submitted = input.value
        const content = submitted.trim()
        if (!content || pending || closed || !isCurrent() || !isUuidV7String(item.id)) return
        const submittedRevision = draftRevision
        const submittedVisit = visit
        const hadReplyFocus = form.contains(document.activeElement)
        pending = true
        button.disabled = true
        void (async () => {
          let validSession = auth.user?.id ? operations.capture() : undefined
          try {
            await ensureAuthStoreLoaded({ initialize: true })
            if (!isCurrent() || closed || submittedVisit !== visit) return
            if (validSession && !validSession()) return
            if (!auth.isAuthenticated) {
              ui.closeDialog(true)
              await router.push({ path: '/login', query: { redirect: route.fullPath } })
              return
            }
            validSession ??= operations.capture()
            const response = await discussionService.addComment(item.id, { content })
            if (!validSession()) return
            const existing = comments.findIndex((comment) => comment.id === response.id)
            if (existing < 0) comments.push(response)
            else comments[existing] = response
            clearSubmittedDraft(submitted, submittedRevision, hadReplyFocus)
            if (!isCurrent()) return
            const target = document.querySelector('#journal-comments')
            if (target) target.innerHTML = rows()
            ui.toast(t('comment.submitSuccess'))
          } catch (error) {
            if (!isCurrent() || (validSession && !validSession())) return
            const message = error instanceof ApiError ? error.message : t('comment.error.addFailed')
            ui.toast(message, undefined, { type: 'error' })
          } finally {
            pending = false
            if (isCurrent())
              document.querySelector('#comment-form button')?.removeAttribute('disabled')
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
      updateLoadControls()
      try {
        const full = await discussionService.get(item.id, {
          signal: lifetime.signal,
          skipErrorToast: true,
        })
        if (!isCurrent()) {
          details = 'idle'
          return
        }
        discussion = discussionModel(full)
        closed = Boolean(full.is_closed)
        details = 'ready'
      } catch {
        details = 'error'
        updateLoadControls()
        return
      }
      savedDraft = readDraft()
      render()
    }
    async function loadReplies() {
      if (!isCurrent() || replies === 'loading') return
      replies = 'loading'
      updateLoadControls()
      try {
        const response = await discussionService.getComments(
          item.id,
          cursor ? { limit: 20, cursor } : { limit: 20 },
          { signal: lifetime.signal, skipErrorToast: true }
        )
        if (!isCurrent()) {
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
        replies = 'error'
        updateLoadControls()
        return
      }
      const target = document.querySelector('#journal-comments')
      if (target) target.innerHTML = rows()
      updateLoadControls()
    }
    render()
  }
  function refreshLocalizedControls() {
    const root = document.querySelector('#app-dialog.discussion-dialog[open]')
    if (!root) return
    const category = root.querySelector<HTMLElement>('.discussion-category')
    if (category) category.textContent = journalCategoryLabel(category.dataset['category']!, t)
    refreshLoadControls?.()
    const closed = root.querySelector('.discussion-closed')
    if (closed) closed.textContent = t('journal.community.closed')
    const draft = root.querySelector('[data-closed-draft] span')
    if (draft) draft.textContent = t('journal.community.draft')
    const input = root.querySelector<HTMLInputElement>('#comment-form input')
    if (input) {
      input.placeholder = t('comment.placeholder')
      input.setAttribute('aria-label', t('journal.community.replyLabel'))
    }
    const submit = root.querySelector('#comment-form button[type="submit"]')
    if (submit) submit.textContent = t('comment.reply')
  }
  watch(locale, refreshLocalizedControls, { flush: 'post' })
  onMounted(() => {
    document.addEventListener(
      'dialogwillchange',
      () => {
        version++
        refreshLoadControls = undefined
      },
      { signal: lifetime.signal }
    )
  })
  onBeforeUnmount(() => lifetime.abort())
  return { open }
}
