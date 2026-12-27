import { onBeforeUnmount, onMounted, watch, type ShallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import {
  discussionService,
  type DiscussionComment,
  UnconfirmedDiscussionCommentError,
} from '@/api/discussionService'
import { ensureAuthStoreLoaded } from '@/services/authSurface'
import { useAuthStore } from '@/stores'
import { isUuidV7String, publicIdKey } from '@/types/publicId'
import { mergeById } from '@/utils/mergeById'
import { createTextComposition } from '@/utils/textComposition'
import { journalCategoryLabel } from './controlLabels'
import { readFeedCursor } from './feedCursor'
import { discussionModel, type JournalDiscussion } from './models'
import { useJournalOperationScope } from './useJournalOperationScope'
import type { JournalRuntime } from './runtime'

export function useJournalDiscussion(runtime: ShallowRef<JournalRuntime | null>) {
  const { locale, t } = useI18n({ useScope: 'global' })
  const auth = useAuthStore(),
    router = useRouter()
  let replySession: AbortController | undefined
  useJournalOperationScope(
    () => auth.user?.id,
    () => {
      replySession?.abort()
      replySession = undefined
    }
  )
  const lifetime = new AbortController()
  const countedReplies = new WeakMap<JournalDiscussion, Set<string>>()
  let reads: AbortController | undefined
  let version = 0
  let checkingSession = false
  let refreshReplyAccess: (() => void) | undefined
  function cancelReads() {
    reads?.abort()
    reads = undefined
    refreshReplyAccess = undefined
  }
  function updateReplyAccess(root: Element) {
    const button = root.querySelector('[data-reply-access]')
    if (!button) return
    button.textContent = t(
      checkingSession ? 'common.loading' : auth.isInitialized ? 'nav.login' : 'common.retry'
    )
    button.setAttribute('aria-disabled', String(checkingSession))
    const status = root.querySelector('[data-reply-access-status]')
    if (status)
      status.textContent = t(
        checkingSession
          ? 'auth.sessionUnavailable.checking'
          : auth.isInitialized
            ? 'comment.loginRequiredTitle'
            : 'auth.sessionUnavailable.title'
      )
  }
  async function checkReplySession() {
    if (checkingSession || auth.isInitialized || auth.isAuthenticated) return
    checkingSession = true
    refreshReplyAccess?.()
    try {
      await ensureAuthStoreLoaded({ initialize: true })
    } catch {
      // An unavailable account is not a confirmed guest. Leave Retry available.
    } finally {
      checkingSession = false
      refreshReplyAccess?.()
    }
  }
  function updateMoreLabel(button: Element) {
    const label = button.hasAttribute('data-retry') ? 'common.retry' : 'comment.loadMoreReplies'
    button.textContent = t(button.getAttribute('aria-busy') === 'true' ? 'common.loading' : label)
  }
  function open(item: JournalDiscussion) {
    const ui = runtime.value?.UI
    if (!ui || lifetime.signal.aborted) return
    const esc = ui.escape
    const hasDetail = isUuidV7String(item.id)
    const cursors = new Set<string>()
    reads ??= new AbortController()
    const config = { signal: reads.signal, skipErrorToast: true }
    let discussion = item,
      comments: DiscussionComment[] = [],
      cursor: string | null = null
    let pageStatus: 'retry' | 'end' | null = null
    const canLoadMore = () => Boolean(cursor) || pageStatus === 'retry'
    let pending: 'reply' | 'page' | null = null
    let completedContent: string | null = null
    let draftOwner: string | undefined
    let attemptedSessionCheck = false
    let composition: ReturnType<typeof createTextComposition>
    let deferredDetails = false
    let renderedVersion = version
    const isCurrent = () =>
      renderedVersion === version &&
      !config.signal.aborted &&
      Boolean(document.querySelector('#app-dialog[open].discussion-dialog'))
    const syncPending = () => {
      if (!isCurrent()) return
      document
        .querySelector('#comment-form button')
        ?.toggleAttribute(
          'disabled',
          !auth.isAuthenticated || Boolean(pending) || composition.isComposing()
        )
      const more = document.querySelector<HTMLElement>('[data-more-comments]')
      if (!more) return
      more.hidden = !canLoadMore()
      more.toggleAttribute('data-retry', pageStatus === 'retry')
      more.setAttribute('aria-disabled', String(Boolean(pending)))
      more.setAttribute('aria-busy', String(pending === 'page'))
      updateMoreLabel(more)
    }
    const rows = (items = comments) =>
      items
        .map(
          (comment) =>
            `<div id="journal-comment-${esc(comment.id)}" class="comment-entry" tabindex="-1"><b>${esc(comment.user.username)}</b><small>${esc(comment.created_at.slice(0, 10))}</small><p>${esc(comment.content).replace(/\n/g, '<br>')}</p></div>`
        )
        .join('')
    const renderPage = (start: number, firstNew: number) => {
      if (!isCurrent()) return
      const target = document.querySelector('#journal-comments')
      if (target && !start) {
        const focused = target.contains(document.activeElement) && document.activeElement?.id
        target.innerHTML = rows()
        if (focused) document.getElementById(focused)?.focus({ preventScroll: true })
      } else if (comments.length > start)
        target?.insertAdjacentHTML('beforeend', rows(comments.slice(start)))
      const more = document.querySelector<HTMLElement>('[data-more-comments]')
      const end = document.querySelector<HTMLElement>('.discussion-end')
      if (end) end.hidden = pageStatus !== 'end'
      if (!more || more !== document.activeElement) return
      const first = firstNew >= 0 ? target?.children.item(firstNew) : null
      if (first instanceof HTMLElement) first.focus()
      else if (!cursor) end?.focus()
    }
    const loadComments = async (mode: 'initial' | 'manual') => {
      const requestedCursor = cursor
      try {
        const page = await discussionService.getComments(
          item.id,
          requestedCursor ? { limit: 20, cursor: requestedCursor } : { limit: 20 },
          config
        )
        if (config.signal.aborted) return
        const next = readFeedCursor(page, cursors)
        const start = requestedCursor ? comments.length : 0
        let firstNew = start
        if (requestedCursor) comments = mergeById(comments, page.items, publicIdKey)
        else {
          const loaded = new Map<string, DiscussionComment>()
          for (const comment of page.items) {
            const key = publicIdKey(comment.id)
            if (!loaded.has(key)) loaded.set(key, comment)
          }
          // Keep server order but prefer replies already submitted while the page was loading.
          const visible = new Set<string>()
          for (const comment of comments) {
            const key = publicIdKey(comment.id)
            visible.add(key)
            loaded.set(key, comment)
          }
          comments = [...loaded.values()]
          firstNew = comments.findIndex(({ id }) => !visible.has(publicIdKey(id)))
        }
        if (next) cursors.add(next)
        cursor = next
        pageStatus = mode === 'manual' && !next ? 'end' : null
        renderPage(start, firstNew)
      } catch {
        if (!requestedCursor) pageStatus = 'retry'
        if (isCurrent()) ui.toast(t('comment.error.fetchRepliesFailed'))
      } finally {
        if (mode === 'manual') pending = null
        syncPending()
      }
    }
    const render = () => {
      const { closed } = discussion
      const owner = auth.user?.id
      const editable = auth.isAuthenticated
      if (owner && owner !== draftOwner) {
        draftOwner = owner
        completedContent = null
      }
      const editor = draftOwner
        ? `<form id="comment-form" class="comment-form"><input name="comment" placeholder="${esc(t('comment.placeholder'))}" aria-label="${esc(t('journal.community.replyLabel'))}" maxlength="500" required ${editable ? '' : 'readonly'}><button type="submit" class="button button-dark button-small">${esc(t('comment.reply'))}</button></form>`
        : ''
      const access =
        !editable && hasDetail
          ? '<p class="dialog-copy" data-reply-access-status role="status"></p><button type="button" class="text-button" data-reply-access></button>'
          : ''
      const composer = closed
        ? `<p class="dialog-copy discussion-closed">${esc(t('journal.community.closed'))}</p>`
        : editor + access
      ui.openDialog(
        `<span class="badge badge-purple discussion-category" data-category="${esc(discussion.category)}">${esc(journalCategoryLabel(discussion.category, t))}</span><h2 id="dialog-title" style="margin-top:14px">${esc(discussion.title)}</h2><div class="discussion-meta"><span>${esc(discussion.author)}</span><span>·</span><span>${esc(discussion.time)}</span></div><p class="dialog-copy">${esc(discussion.text).replace(/\n/g, '<br>')}</p><div id="journal-comments">${rows()}</div><button id="journal-comments-more" class="text-button" data-more-comments ${canLoadMore() ? '' : 'hidden'}>${esc(t('comment.loadMoreReplies'))}</button><p id="journal-comments-end" class="dialog-copy discussion-end" role="status" tabindex="-1" ${pageStatus === 'end' ? '' : 'hidden'}>${esc(t('common.noMoreItems'))}</p>${composer}`,
        'discussion-dialog',
        {
          key: `discussion:${item.id}`,
          labelKey: 'journal.nav.discussions',
          ...(draftOwner === undefined ? {} : { fieldScope: draftOwner }),
          render,
        }
      )
      renderedVersion = version
      deferredDetails = false
      const input = document.querySelector<HTMLInputElement>('#comment-form input')
      composition = createTextComposition(syncPending, (value, resumed) => {
        if (completedContent && input) {
          if (value.trim() === completedContent) input.value = ''
          completedContent = null
        }
        if (!resumed) return
        if (deferredDetails) refreshDetails()
        else syncPending()
      })
      const handle = (event: Event) => {
        if (input?.isConnected && isCurrent()) composition.handle(event)
      }
      for (const type of ['compositionstart', 'input', 'compositionend', 'change'])
        input?.addEventListener(type, handle)
      syncPending()
      input?.form?.addEventListener('submit', (event) => {
        event.preventDefault()
        if (
          !input.isConnected ||
          !isCurrent() ||
          composition.isComposing() ||
          discussion.closed ||
          !auth.isAuthenticated ||
          auth.user?.id !== draftOwner
        )
          return
        const content = input.value.trim()
        if (!content || pending || !hasDetail) return
        const finishReply = () => {
          pending = null
          syncPending()
        }
        replySession ??= new AbortController()
        const session = replySession.signal
        session.addEventListener('abort', finishReply, { once: true })
        pending = 'reply'
        syncPending()
        void (async () => {
          try {
            await ensureAuthStoreLoaded({ initialize: true })
            if (!isCurrent() || discussion.closed || session.aborted || !auth.isAuthenticated)
              return
            const response = await discussionService.addComment(
              item.id,
              { content },
              { signal: session, skipErrorToast: true }
            )
            if (session.aborted) return
            // The first comments page may include this reply before the POST resolves.
            const counted = countedReplies.get(item) ?? new Set<string>()
            const key = publicIdKey(response.id)
            if (key && !counted.has(key)) {
              counted.add(key)
              countedReplies.set(item, counted)
              item.replies++
            }
            const index = comments.findIndex(({ id }) => publicIdKey(id) === key)
            const existing = comments[index]
            if (existing) comments[index] = { ...response, id: existing.id }
            else comments.push(response)
            if (!isCurrent()) {
              completedContent = content
              return
            }
            const target = document.querySelector('#journal-comments')
            const focused = document.activeElement
            const focusedComment = target?.contains(focused) && focused?.id
            if (target) target.innerHTML = rows()
            if (focusedComment)
              document.getElementById(focusedComment)?.focus({ preventScroll: true })
            const field = document.querySelector<HTMLInputElement>('#comment-form input')
            if (composition.isComposing()) completedContent = content
            else if (field) {
              if (field.value.trim() === content) field.value = ''
              completedContent = null
              if (focused === field.ownerDocument.body || field.form?.contains(focused))
                field.focus({ preventScroll: true })
            }
            ui.toast(t('comment.submitSuccess'))
          } catch (error) {
            if (isCurrent() && !session.aborted) {
              ui.toast(
                t(
                  error instanceof UnconfirmedDiscussionCommentError
                    ? 'comment.error.addUnconfirmed'
                    : 'comment.error.addFailed'
                )
              )
            }
          } finally {
            session.removeEventListener('abort', finishReply)
            if (!session.aborted) finishReply()
          }
        })()
      })
      document.querySelector('[data-more-comments]')?.addEventListener('click', () => {
        if (!canLoadMore() || pending) return
        pending = 'page'
        syncPending()
        void loadComments('manual')
      })
      const root = document.querySelector('#app-dialog')!
      root.querySelector('[data-reply-access]')?.addEventListener('click', () => {
        if (!isCurrent() || discussion.closed || checkingSession || auth.isAuthenticated) return
        if (!auth.isInitialized) {
          void checkReplySession()
          return
        }
        const { fullPath } = router.resolve({ name: 'discussion-detail', params: { id: item.id } })
        ui.closeDialog(true)
        void router.push({ path: '/login', query: { redirect: fullPath } })
      })
      refreshReplyAccess = () => {
        if (!isCurrent()) return
        const nextOwner = auth.user?.id
        if (owner === nextOwner && editable === auth.isAuthenticated) {
          updateReplyAccess(root)
          return
        }
        if (composition.isComposing() && (!nextOwner || nextOwner === draftOwner)) {
          deferredDetails = true
          syncPending()
          return
        }
        refreshDetails()
      }
      updateReplyAccess(root)
      if (!closed && hasDetail && !attemptedSessionCheck && !auth.isInitialized && !editable) {
        attemptedSessionCheck = true
        void checkReplySession()
      }
    }
    const refreshDetails = () => {
      const field = document.querySelector<HTMLInputElement>('#comment-form input')
      const sameOwner = !auth.user || auth.user.id === draftOwner
      const value = sameOwner ? (field?.value ?? '') : '',
        focused = field === document.activeElement,
        accessFocused = document.activeElement?.hasAttribute('data-reply-access'),
        selectionStart = field?.selectionStart,
        selectionEnd = field?.selectionEnd,
        selectionDirection = field?.selectionDirection
      render()
      const restored = document.querySelector<HTMLInputElement>('#comment-form input')
      if (restored) {
        restored.value = value
        if (focused) restored.focus({ preventScroll: true })
        if (sameOwner && selectionStart != null && selectionEnd != null)
          restored.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? 'none')
      }
      if (accessFocused) {
        const target = document.querySelector<HTMLElement>('[data-reply-access]') ?? restored
        target?.focus({ preventScroll: true })
      }
    }
    render()
    if (!hasDetail) return
    void discussionService
      .get(item.id, config)
      .then((full) => {
        if (config.signal.aborted) return
        discussion = discussionModel(full)
        if (!isCurrent()) return
        if (composition.isComposing()) deferredDetails = true
        else refreshDetails()
      })
      .catch(() => {
        if (isCurrent()) ui.toast(t('journal.toast.discussionFailed'))
      })
    void loadComments('initial')
  }
  function refreshLocalizedControls() {
    const root = document.querySelector('#app-dialog.discussion-dialog[open]')
    if (!root) return
    const category = root.querySelector<HTMLElement>('.discussion-category')
    if (category) category.textContent = journalCategoryLabel(category.dataset['category']!, t)
    const more = root.querySelector('[data-more-comments]')
    if (more) updateMoreLabel(more)
    const end = root.querySelector('.discussion-end')
    if (end) end.textContent = t('common.noMoreItems')
    const closed = root.querySelector('.discussion-closed')
    if (closed) closed.textContent = t('journal.community.closed')
    const input = root.querySelector<HTMLInputElement>('#comment-form input')
    if (input) {
      input.placeholder = t('comment.placeholder')
      input.setAttribute('aria-label', t('journal.community.replyLabel'))
    }
    const submit = root.querySelector('#comment-form button[type="submit"]')
    if (submit) submit.textContent = t('comment.reply')
    updateReplyAccess(root)
  }
  watch(locale, refreshLocalizedControls, { flush: 'post' })
  watch([() => auth.user?.id, () => auth.isAuthenticated, () => auth.isInitialized], () =>
    refreshReplyAccess?.()
  )
  onMounted(() => {
    document.addEventListener('dialogwillchange', () => version++, { signal: lifetime.signal })
    document.addEventListener('dialogclosed', cancelReads, { signal: lifetime.signal })
  })
  onBeforeUnmount(() => {
    lifetime.abort()
    cancelReads()
  })
  return { open }
}
