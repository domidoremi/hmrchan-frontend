import { onBeforeUnmount, onMounted, watch, type ShallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { discussionService, type DiscussionComment } from '@/api/discussionService'
import { ensureAuthStoreLoaded } from '@/services/authSurface'
import { useAuthStore } from '@/stores'
import { isUuidV7String } from '@/types/publicId'
import { journalCategoryLabel } from './controlLabels'
import { readFeedCursor } from './feedCursor'
import { discussionModel, type JournalDiscussion } from './models'
import { useJournalOperationScope } from './useJournalOperationScope'
import type { JournalRuntime } from './runtime'

export function useJournalDiscussion(runtime: ShallowRef<JournalRuntime | null>) {
  const { locale, t } = useI18n({ useScope: 'global' })
  const auth = useAuthStore(),
    router = useRouter(),
    route = useRoute()
  const operations = useJournalOperationScope(() => auth.user?.id)
  const lifetime = new AbortController()
  let version = 0
  function updateMoreLabel(button: Element) {
    button.textContent = t(
      button.getAttribute('aria-busy') === 'true' ? 'common.loading' : 'comment.loadMoreReplies'
    )
  }
  function open(item: JournalDiscussion) {
    const ui = runtime.value?.UI
    if (!ui) return
    const esc = ui.escape
    const cursors = new Set<string>()
    let discussion = item,
      comments: DiscussionComment[] = [],
      cursor: string | null = null
    let pending: 'reply' | 'page' | null = null
    let completedContent: string | null = null
    let renderedVersion = version
    const isCurrent = () => renderedVersion === version && !lifetime.signal.aborted
    const syncPending = () => {
      if (!isCurrent()) return
      document.querySelector('#comment-form button')?.toggleAttribute('disabled', Boolean(pending))
      const more = document.querySelector('[data-more-comments]')
      if (!more) return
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
    const appendPage = (start: number) => {
      if (!isCurrent()) return
      const target = document.querySelector('#journal-comments')
      if (comments.length > start)
        target?.insertAdjacentHTML('beforeend', rows(comments.slice(start)))
      const more = document.querySelector<HTMLElement>('[data-more-comments]')
      const end = document.querySelector<HTMLElement>('.discussion-end')
      if (end) end.hidden = Boolean(cursor)
      if (!more) return
      const focused = more === document.activeElement
      more.hidden = !cursor
      if (!focused) return
      const first = target?.children.item(start)
      if (first instanceof HTMLElement) first.focus()
      else if (!cursor) end?.focus()
    }
    const render = () => {
      const { closed } = discussion
      ui.openDialog(
        `<span class="badge badge-purple discussion-category" data-category="${esc(discussion.category)}">${esc(journalCategoryLabel(discussion.category, t))}</span><h2 id="dialog-title" style="margin-top:14px">${esc(discussion.title)}</h2><div class="discussion-meta"><span>${esc(discussion.author)}</span><span>·</span><span>${esc(discussion.time)}</span></div><p class="dialog-copy">${esc(discussion.text).replace(/\n/g, '<br>')}</p><div id="journal-comments">${rows()}</div><button id="journal-comments-more" class="text-button" data-more-comments ${cursor ? '' : 'hidden'}>${esc(t('comment.loadMoreReplies'))}</button><p id="journal-comments-end" class="dialog-copy discussion-end" role="status" tabindex="-1" ${cursors.size && !cursor ? '' : 'hidden'}>${esc(t('common.noMoreItems'))}</p>${closed ? `<p class="dialog-copy discussion-closed">${esc(t('journal.community.closed'))}</p>` : `<form id="comment-form" class="comment-form"><input name="comment" placeholder="${esc(t('comment.placeholder'))}" aria-label="${esc(t('journal.community.replyLabel'))}" maxlength="500" required><button type="submit" class="button button-dark button-small">${esc(t('comment.reply'))}</button></form>`}`,
        'discussion-dialog',
        { key: `discussion:${item.id}`, labelKey: 'journal.nav.discussions', render }
      )
      renderedVersion = version
      const input = document.querySelector<HTMLInputElement>('#comment-form input')
      input?.addEventListener('input', () => {
        if (!completedContent) return
        if (input.value.trim() === completedContent) input.value = ''
        completedContent = null
      })
      syncPending()
      document.querySelector('#comment-form')?.addEventListener('submit', (event) => {
        event.preventDefault()
        const form = event.currentTarget as HTMLFormElement
        const input = form.elements.namedItem('comment') as HTMLInputElement
        const content = input.value.trim()
        if (!content || pending || !isUuidV7String(item.id)) return
        let currentSession = auth.isAuthenticated ? operations.capture() : undefined
        pending = 'reply'
        syncPending()
        void (async () => {
          try {
            await ensureAuthStoreLoaded({ initialize: true })
            if (!isCurrent() || discussion.closed || (currentSession && !currentSession())) return
            if (!auth.isAuthenticated) {
              ui.closeDialog(true)
              await router.push({ path: '/login', query: { redirect: route.fullPath } })
              return
            }
            currentSession ??= operations.capture()
            const response = await discussionService.addComment(
              item.id,
              { content },
              { signal: lifetime.signal, skipErrorToast: true }
            )
            if (!currentSession()) return
            const existing = comments.findIndex((comment) => comment.id === response.id)
            if (existing < 0) comments.push(response)
            else comments[existing] = response
            if (!isCurrent()) {
              completedContent = content
              return
            }
            const target = document.querySelector('#journal-comments')
            if (target) target.innerHTML = rows()
            const field = document.querySelector<HTMLInputElement>('#comment-form input')
            if (field) {
              if (field.value.trim() === content) field.value = ''
              completedContent = null
              const focused = field.ownerDocument.activeElement
              if (focused === field.ownerDocument.body || field.form?.contains(focused))
                field.focus({ preventScroll: true })
            }
            ui.toast(t('comment.submitSuccess'))
          } catch {
            if (isCurrent() && (!currentSession || currentSession()))
              ui.toast(t('comment.error.addFailed'))
          } finally {
            pending = null
            syncPending()
          }
        })()
      })
      document.querySelector('[data-more-comments]')?.addEventListener('click', () => {
        if (!cursor || pending) return
        pending = 'page'
        syncPending()
        void discussionService
          .getComments(
            item.id,
            { limit: 20, cursor },
            { signal: lifetime.signal, skipErrorToast: true }
          )
          .then((response) => {
            if (lifetime.signal.aborted) return
            const next = readFeedCursor(response, cursors)
            const start = comments.length
            const seen = new Set(comments.map((comment) => comment.id))
            for (const comment of response.items) {
              if (seen.has(comment.id)) continue
              seen.add(comment.id)
              comments.push(comment)
            }
            if (next) cursors.add(next)
            cursor = next
            appendPage(start)
          })
          .catch(() => {
            if (isCurrent()) ui.toast(t('comment.error.fetchRepliesFailed'))
          })
          .finally(() => {
            pending = null
            syncPending()
          })
      })
    }
    render()
    if (!isUuidV7String(item.id)) return
    const config = { signal: lifetime.signal, skipErrorToast: true }
    void discussionService
      .get(item.id, config)
      .then((full) => {
        if (lifetime.signal.aborted) return
        discussion = discussionModel(full)
        if (!isCurrent()) return
        const field = document.querySelector<HTMLInputElement>('#comment-form input')
        const value = field?.value || '',
          focused = field === document.activeElement,
          selectionStart = field?.selectionStart,
          selectionEnd = field?.selectionEnd,
          selectionDirection = field?.selectionDirection
        render()
        const restored = document.querySelector<HTMLInputElement>('#comment-form input')
        if (restored) {
          restored.value = value
          if (focused) restored.focus({ preventScroll: true })
          if (selectionStart != null && selectionEnd != null)
            restored.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? 'none')
        }
      })
      .catch(() => {
        if (isCurrent()) ui.toast(t('journal.toast.discussionFailed'))
      })
    void discussionService
      .getComments(item.id, { limit: 20 }, config)
      .then((page) => {
        if (lifetime.signal.aborted) return
        const next = readFeedCursor(page, cursors)
        const loaded = new Map(page.items.map((comment) => [comment.id, comment]))
        for (const comment of comments) loaded.set(comment.id, comment)
        comments = [...loaded.values()]
        if (next) cursors.add(next)
        cursor = next
        if (!isCurrent()) return
        const target = document.querySelector('#journal-comments')
        if (target) target.innerHTML = rows()
        const more = document.querySelector<HTMLElement>('[data-more-comments]')
        if (more) more.hidden = !cursor
      })
      .catch(() => {
        if (isCurrent()) ui.toast(t('comment.error.fetchRepliesFailed'))
      })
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
  }
  watch(locale, refreshLocalizedControls, { flush: 'post' })
  onMounted(() =>
    document.addEventListener('dialogwillchange', () => version++, { signal: lifetime.signal })
  )
  onBeforeUnmount(() => lifetime.abort())
  return { open }
}
