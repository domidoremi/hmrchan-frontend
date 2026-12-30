import { listenForScrollIntent } from './scrollIntent'

const prefix = '#comment-'
const maxWaitMs = 10_000

export function getLinkedCommentId(hash: string) {
  return hash.startsWith(prefix) ? hash.slice(prefix.length) || null : null
}

let cancelPending: (() => void) | undefined

export function cancelPendingCommentScroll() {
  cancelPending?.()
}

interface CommentScrollWait {
  signal: AbortSignal
  timeoutAfter: Promise<void>
}

function findVisibleCommentAnchor(anchorId: string) {
  const element = document.getElementById(anchorId)
  return element?.closest('[hidden]') ? null : element
}

function waitForComment(anchorId: string, wait?: CommentScrollWait) {
  return new Promise<HTMLElement | null>((resolve) => {
    const observer = new MutationObserver(() => {
      const element = findVisibleCommentAnchor(anchorId)
      if (element) finish(element)
    })
    const cancel = () => finish(null)
    let timeout: number | undefined

    function finish(element: HTMLElement | null) {
      if (cancelPending !== cancel) return
      observer.disconnect()
      window.clearTimeout(timeout)
      stopListening()
      wait?.signal.removeEventListener('abort', cancel)
      cancelPending = undefined
      resolve(element)
    }

    cancelPending = cancel
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributeFilter: ['hidden'],
    })
    const stopListening = listenForScrollIntent(cancel)
    wait?.signal.addEventListener('abort', cancel, { once: true })
    const startTimeout = () => {
      if (cancelPending === cancel) timeout = window.setTimeout(cancel, maxWaitMs)
    }
    if (wait) void wait.timeoutAfter.then(startTimeout, cancel)
    else startTimeout()
  })
}

export async function getCommentScrollPosition(
  commentId: string,
  behavior: ScrollBehavior,
  wait?: CommentScrollWait
) {
  if (wait?.signal.aborted) return false
  cancelPendingCommentScroll()
  const anchorId = `comment-${commentId}`
  const target = findVisibleCommentAnchor(anchorId) ?? (await waitForComment(anchorId, wait))
  if (!target) return false
  const top = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0
  return { el: target, top, behavior }
}

export async function scrollToLinkedComment(
  commentId: string,
  behavior: ScrollBehavior,
  wait: CommentScrollWait
) {
  const position = await getCommentScrollPosition(commentId, behavior, wait)
  if (position && !wait.signal.aborted && position.el.isConnected) {
    position.el.scrollIntoView({ behavior })
  }
}
