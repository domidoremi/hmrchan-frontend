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

function waitForComment(anchorId: string) {
  return new Promise<HTMLElement | null>((resolve) => {
    const observer = new MutationObserver(() => {
      const element = document.getElementById(anchorId)
      if (element) finish(element)
    })
    const cancel = () => finish(null)
    const timeout = window.setTimeout(cancel, maxWaitMs)

    function finish(element: HTMLElement | null) {
      observer.disconnect()
      window.clearTimeout(timeout)
      stopListening()
      cancelPending = undefined
      resolve(element)
    }

    cancelPending = cancel
    observer.observe(document.body, { childList: true, subtree: true })
    const stopListening = listenForScrollIntent(cancel)
  })
}

export async function getCommentScrollPosition(commentId: string, behavior: ScrollBehavior) {
  const anchorId = `comment-${commentId}`
  const target = document.getElementById(anchorId) ?? (await waitForComment(anchorId))
  if (!target) return false
  const top = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0
  return { el: target, top, behavior }
}
