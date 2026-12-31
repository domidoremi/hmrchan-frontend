import { onBeforeUnmount } from 'vue'
import {
  isNavigationFailure,
  NavigationFailureType,
  useRouter,
  type RouteLocationNormalized,
} from 'vue-router'
import { createResizeObserver } from '@/utils/modernAPIs'
import { scrollHomeTo } from './useHomeScroll'
import { headerInset } from './homeChrome'

const anchorInterrupts = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'popstate'] as const

export function homeChapterAt(sections: Iterable<{ id: string }>, scrollDelta = 0) {
  const readingLine = innerHeight * 0.3 + scrollDelta
  let current: HTMLElement | undefined
  for (const { id } of sections) {
    const chapter = document.getElementById(id)
    if (chapter && chapter.getBoundingClientRect().top <= readingLine) current = chapter
  }
  return current
}

export function restoreHomeChapterFocus(savedTop: number) {
  // Only move the focus placed by a chapter jump, never a control the reader chose.
  const focused = document.activeElement
  if (!focused?.matches('.immersive-home > .immersive-chapter')) return
  const chapters = focused.parentElement?.querySelectorAll<HTMLElement>(
    ':scope > .immersive-chapter'
  )
  if (chapters) homeChapterAt(chapters, savedTop - scrollY)?.focus({ preventScroll: true })
}

/** Keep a requested chapter aligned while preceding images finish their layout. */
export function followHomeAnchor(
  target: HTMLElement,
  offset: number | (() => number),
  smooth: boolean,
  initiatingEvent?: Event
) {
  const lifetime = new AbortController()
  let position = Number.NaN
  let resize: ResizeObserver | null = null

  function stop(event?: Event) {
    if (lifetime.signal.aborted || (event && event === initiatingEvent)) return
    lifetime.abort()
    resize?.disconnect()
    clearTimeout(limit)
  }

  function align() {
    if (lifetime.signal.aborted || !target.isConnected) return
    const inset = typeof offset === 'function' ? offset() : offset
    const next = Math.max(0, scrollY + target.getBoundingClientRect().top - inset)
    if (Math.abs(position - next) <= 1) return
    position = next
    scrollHomeTo(next, smooth)
  }

  const limit = setTimeout(stop, 4000)
  const options = { passive: true, signal: lifetime.signal }
  for (const event of anchorInterrupts) window.addEventListener(event, stop, options)
  document.addEventListener('journalchromechange', align, options)
  resize = createResizeObserver(align)
  const home = target.closest('.immersive-home')
  if (home) resize?.observe(home)
  home?.querySelectorAll('.chapter-content').forEach((content) => resize?.observe(content))
  align()
  return stop
}

export function followHomeChapter(target: HTMLElement, end: boolean, event?: Event) {
  return followHomeAnchor(
    target,
    () => {
      const top = Number.parseFloat(target.style.getPropertyValue('--chapter-top')) || 0
      const height =
        Number.parseFloat(
          target.style.getPropertyValue('--chapter-viewport') ||
            target.style.getPropertyValue('--chapter-height')
        ) || innerHeight
      const inset =
        target.dataset['chapter'] === 'cover'
          ? Number.parseFloat(target.style.getPropertyValue('--chapter-bottom')) || 0
          : 0
      const bounds = target.getBoundingClientRect()
      return end ? Math.min(top, top + height + inset - (bounds.bottom - bounds.top)) : top
    },
    document.body.dataset['motion'] === 'full',
    event
  )
}

export function isHomeSectionRoute(route: Pick<RouteLocationNormalized, 'path' | 'hash'>) {
  return (
    (route.path === '/' || (import.meta.env.DEV && route.path === '/__journal/home')) &&
    [
      '#issue-cover',
      '#issue-latest',
      '#issue-film',
      '#issue-calendar',
      '#issue-conversation',
    ].includes(route.hash)
  )
}

/** A navigation owns both the late chapter request and its bounded layout following. */
export function requestHomeSectionAnchor(route: Pick<RouteLocationNormalized, 'hash' | 'meta'>) {
  const id = route.hash.slice(1)
  const lifetime = new AbortController()
  let stopFollowing: (() => void) | undefined
  function stop() {
    lifetime.abort()
    stopFollowing?.()
    if (route.meta.onAnchorMounted === mounted) delete route.meta.onAnchorMounted
  }
  function mounted(target: HTMLElement) {
    if (lifetime.signal.aborted || target.id !== id || !target.isConnected) return
    if (route.meta.onAnchorMounted === mounted) delete route.meta.onAnchorMounted
    lifetime.abort()
    const header = target.closest('.journal-shell')?.querySelector<HTMLElement>('.edition-header')
    stopFollowing = followHomeAnchor(
      target,
      () => headerInset(header),
      document.body.dataset['motion'] === 'full'
    )
  }
  for (const event of anchorInterrupts)
    window.addEventListener(event, stop, { passive: true, signal: lifetime.signal })
  const target = document.getElementById(id)
  if (target) mounted(target)
  else route.meta.onAnchorMounted = mounted
  return stop
}

export function useHomeSectionJump() {
  const router = useRouter()
  let navigationId = 0
  onBeforeUnmount(() => navigationId++)

  return async (event: MouseEvent, id: string, onNavigate?: () => void) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return
    const target = document.getElementById(id)
    if (!target) return
    event.preventDefault()
    const current = ++navigationId
    const from = router.currentRoute.value
    const hash = `#${id}`
    const failure = await router.push({ path: from.path, query: from.query, hash })
    if (failure && !isNavigationFailure(failure, NavigationFailureType.duplicated)) return
    const route = router.currentRoute.value
    if (
      current !== navigationId ||
      route.path !== from.path ||
      route.hash !== hash ||
      !target.isConnected
    )
      return
    onNavigate?.()
    target.focus({ preventScroll: true })
  }
}
