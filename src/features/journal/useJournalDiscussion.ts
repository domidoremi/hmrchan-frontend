import { onBeforeUnmount, onMounted, watch, type ShallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import {
  discussionService,
  type DiscussionComment,
  type DiscussionCommentListResponse,
} from '@/api/discussionService'
import { ensureAuthStoreLoaded } from '@/services/authSurface'
import { useAuthStore } from '@/stores'
import { isUuidV7String } from '@/types/publicId'
import { mergeById, readFeedCursor } from '@/utils/feedPagination'
import { journalCategoryLabel } from './controlLabels'
import { discussionModel, type JournalDiscussion } from './models'
import type { JournalRuntime } from './runtime'
import { useJournalOperationScope } from './useJournalOperationScope'

export function useJournalDiscussion(runtime: ShallowRef<JournalRuntime | null>) {
  const { locale, t } = useI18n({ useScope: 'global' })
  const auth = useAuthStore(),
    router = useRouter(),
    route = useRoute()
  const lifetime = new AbortController()
  const operations = useJournalOperationScope(() => auth.user?.id)
  let dialogController: AbortController | null = null
  function open(item: JournalDiscussion) {
    const ui = runtime.value?.UI
    if (!ui) return
    const esc = ui.escape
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
    const rows = () =>
      comments
        .map(
          (comment) =>
            `<div class="comment-entry"><b>${esc(comment.user.username)}</b><small>${esc(comment.created_at.slice(0, 10))}</small><p>${esc(comment.content).replace(/\n/g, '<br>')}</p></div>`
        )
        .join('')
    const render = () => {
      const failure =
        state === 'failed'
          ? `<p class="dialog-copy" role="status" data-discussion-error>${esc(t('journal.toast.discussionFailed'))}</p><button class="text-button" data-discussion-retry>${esc(t('common.retry'))}</button>`
          : ''
      const reply =
        state === 'closed'
          ? `<p class="dialog-copy discussion-closed">${esc(t('journal.community.closed'))}</p>`
          : `<form id="comment-form" class="comment-form"><input name="comment" placeholder="${esc(t('comment.placeholder'))}" aria-label="${esc(t('journal.community.replyLabel'))}" maxlength="500" required><button type="submit" class="button button-dark button-small" ${state === 'ready' ? '' : 'disabled'} ${state === 'loading' ? 'aria-busy="true"' : ''}>${esc(t(state === 'loading' ? 'common.loading' : 'comment.reply'))}</button></form>`
      ui.openDialog(
        `<span class="badge badge-purple discussion-category" data-category="${esc(discussion.category)}">${esc(journalCategoryLabel(discussion.category, t))}</span><h2 id="dialog-title" style="margin-top:14px">${esc(discussion.title)}</h2><div class="discussion-meta"><span>${esc(discussion.author)}</span><span>·</span><span>${esc(discussion.time)}</span></div><p class="dialog-copy">${esc(discussion.text).replace(/\n/g, '<br>')}</p><div id="journal-comments">${rows()}</div><button class="text-button" data-more-comments ${cursor ? '' : 'hidden'}>${esc(t('comment.loadMoreReplies'))}</button>${failure}${reply}`,
        'discussion-dialog',
        { key: `discussion:${item.id}`, labelKey: 'journal.nav.discussions', render }
      )
      let pending = false
      const submit = document.querySelector<HTMLButtonElement>('#comment-form button')
      const more = document.querySelector<HTMLButtonElement>('[data-more-comments]')
      function setPending(action: 'reply' | 'more' | null) {
        pending = action !== null
        if (submit) submit.disabled = pending || state !== 'ready'
        if (more) {
          more.disabled = pending
          if (action === 'more') more.setAttribute('aria-busy', 'true')
          else more.removeAttribute('aria-busy')
          more.textContent = t(action === 'more' ? 'common.loading' : 'comment.loadMoreReplies')
        }
      }
      const controller = new AbortController()
      dialogController = controller
      if (state === 'loading') void load(controller.signal)
      document.querySelector('[data-discussion-retry]')?.addEventListener('click', () => {
        if (controller.signal.aborted || state !== 'failed') return
        state = 'loading'
        refresh()
      })
      document.querySelector('#comment-form')?.addEventListener('submit', (event) => {
        event.preventDefault()
        const form = event.currentTarget as HTMLFormElement
        const input = form.elements.namedItem('comment') as HTMLInputElement
        const content = input.value.trim()
        if (!content || pending || controller.signal.aborted || state !== 'ready') return
        setPending('reply')
        void (async () => {
          const restoring = !auth.isInitialized && !auth.user?.id
          let currentSession = restoring ? undefined : operations.capture()
          const active = () => !controller.signal.aborted && (currentSession?.() ?? true)
          try {
            await ensureAuthStoreLoaded({ initialize: true })
            if (!active()) return
            if (!auth.isAuthenticated) {
              ui.closeDialog(true)
              await router.push({ path: '/login', query: { redirect: route.fullPath } })
              return
            }
            currentSession ??= operations.capture()
            const response = await discussionService.addComment(
              item.id,
              { content },
              { signal: controller.signal, skipErrorToast: true }
            )
            if (!active()) return
            comments = mergeById(comments, [response])
            const target = document.querySelector('#journal-comments')
            if (target) target.innerHTML = rows()
            if (input.value.trim() === content) input.value = ''
            input.focus({ preventScroll: true })
            ui.toast(t('comment.submitSuccess'))
          } catch {
            if (active()) ui.toast(t('comment.error.addFailed'))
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
            applyPage(page)
            const target = document.querySelector('#journal-comments')
            if (target) target.innerHTML = rows()
            more.hidden = !cursor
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
      render()
      const restored = document.querySelector<HTMLInputElement>('#comment-form input')
      if (field && restored) {
        restored.value = field.value
        restored.setSelectionRange(
          field.selectionStart,
          field.selectionEnd,
          field.selectionDirection ?? 'none'
        )
        if (focused) restored.focus({ preventScroll: true })
      }
    }
    async function load(signal: AbortSignal) {
      const config = { signal, skipErrorToast: true }
      try {
        const [full, page] = await Promise.all([
          discussionService.get(item.id, config),
          discussionService.getComments(item.id, { limit: 20 }, config),
        ])
        if (signal.aborted) return
        discussion = discussionModel(full)
        applyPage(page)
        state = full.is_closed ? 'closed' : 'ready'
      } catch {
        if (signal.aborted) return
        state = 'failed'
      }
      refresh()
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
    const closed = root.querySelector('.discussion-closed')
    if (closed) closed.textContent = t('journal.community.closed')
    const input = root.querySelector<HTMLInputElement>('#comment-form input')
    if (input) {
      input.placeholder = t('comment.placeholder')
      input.setAttribute('aria-label', t('journal.community.replyLabel'))
    }
    const submit = root.querySelector('#comment-form button[type="submit"]')
    if (submit)
      submit.textContent = t(submit.hasAttribute('aria-busy') ? 'common.loading' : 'comment.reply')
    const failure = root.querySelector('[data-discussion-error]')
    if (failure) failure.textContent = t('journal.toast.discussionFailed')
    const retry = root.querySelector('[data-discussion-retry]')
    if (retry) retry.textContent = t('common.retry')
  }
  watch(locale, refreshLocalizedControls, { flush: 'post' })
  onMounted(() =>
    document.addEventListener(
      'dialogwillchange',
      () => {
        dialogController?.abort()
        dialogController = null
      },
      { signal: lifetime.signal }
    )
  )
  onBeforeUnmount(() => {
    dialogController?.abort()
    lifetime.abort()
  })
  return { open }
}
