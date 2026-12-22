import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'

function navigationKey(element: HTMLElement) {
  return (
    element.getAttribute('href') ??
    element.dataset['action'] ??
    (element.classList.contains('appearance-trigger') ? 'appearance' : undefined)
  )
}

function desktopTarget(header: HTMLElement, source: HTMLElement) {
  const controls = Array.from(
    header.querySelectorAll<HTMLElement>(
      '.desktop-navigation a, .header-actions a, .header-actions button'
    )
  )
  const key = navigationKey(source)
  return (
    (key ? controls.find((control) => navigationKey(control) === key) : undefined) ??
    controls.find((control) => control.getAttribute('aria-current') === 'page') ??
    controls[0]
  )
}

export function useJournalDirectory(desktopQuery = '(min-width: 801px)') {
  const desktopHeader = useTemplateRef<HTMLElement>('desktopHeader')
  const menuOpen = ref(false)
  const menuButton = ref<HTMLButtonElement | null>(null)
  const directory = ref<HTMLElement | null>(null)
  let desktop: MediaQueryList | undefined
  let ownsScrollLock = false

  function releaseScrollLock() {
    if (!ownsScrollLock) return
    ownsScrollLock = false
    unlockBodyScroll()
  }

  function closeMenu(restoreFocus = false) {
    if (!menuOpen.value) return
    menuOpen.value = false
    if (restoreFocus) menuButton.value?.focus({ preventScroll: true })
  }
  function escapeMenu(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !menuOpen.value) return
    event.preventDefault()
    closeMenu(true)
  }
  function inMenu(target: Node) {
    return directory.value?.contains(target) || menuButton.value?.contains(target)
  }
  function leaveMenu(event: Event) {
    if (event.target instanceof Node && !inMenu(event.target)) closeMenu()
  }
  function closeForDesktop(source: EventTarget | null) {
    if (!menuOpen.value || !desktop?.matches) return
    const header = desktopHeader.value
    const target =
      header && source instanceof HTMLElement && inMenu(source)
        ? desktopTarget(header, source)
        : undefined
    closeMenu()
    target?.focus({ preventScroll: true })
  }
  function resizeMenu() {
    closeForDesktop(document.activeElement)
  }
  function blurMenu(event: FocusEvent) {
    // CSS can hide the focused control before the media query change event fires.
    if (!event.relatedTarget) closeForDesktop(event.target)
  }
  watch(
    menuOpen,
    (open) => {
      document.body.classList.toggle('journal-directory-open', open)
      directory.value?.toggleAttribute('inert', !open)
      if (open) {
        lockBodyScroll()
        ownsScrollLock = true
      } else releaseScrollLock()
    },
    { flush: 'sync' }
  )
  onMounted(() => {
    desktop = window.matchMedia(desktopQuery)
    desktop.addEventListener('change', resizeMenu)
    document.addEventListener('keydown', escapeMenu)
    document.addEventListener('focusin', leaveMenu)
    document.addEventListener('focusout', blurMenu)
    document.addEventListener('pointerdown', leaveMenu)
  })
  onBeforeUnmount(() => {
    desktop?.removeEventListener('change', resizeMenu)
    document.removeEventListener('keydown', escapeMenu)
    document.removeEventListener('focusin', leaveMenu)
    document.removeEventListener('focusout', blurMenu)
    document.removeEventListener('pointerdown', leaveMenu)
    document.body.classList.remove('journal-directory-open')
    releaseScrollLock()
  })
  return { menuOpen, menuButton, directory }
}
