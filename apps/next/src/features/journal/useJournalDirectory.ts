import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

export function useJournalDirectory(desktopQuery = '(min-width: 801px)') {
  const menuOpen = ref(false)
  const header = ref<HTMLElement>()
  const menuButton = ref<HTMLButtonElement | null>(null)
  const directory = ref<HTMLElement | null>(null)
  let desktop: MediaQueryList | undefined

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
  function leaveMenu(event: Event) {
    const target = event.target
    if (!(target instanceof Node)) return
    if (directory.value?.contains(target) || menuButton.value?.contains(target)) return
    closeMenu()
  }
  function resizeMenu() {
    if (!desktop?.matches) return
    const active = document.activeElement
    const target =
      active instanceof HTMLElement &&
      (directory.value?.contains(active) || menuButton.value?.contains(active))
        ? desktopTarget(active)
        : null
    closeMenu()
    target?.focus({ preventScroll: true })
  }
  function desktopTarget(active: HTMLElement) {
    const controls = Array.from(
      header.value?.querySelectorAll<HTMLElement>('a[href], button') ?? []
    )
    for (const attribute of ['href', 'data-action']) {
      const value = active.getAttribute(attribute)
      const match = value && controls.find((element) => element.getAttribute(attribute) === value)
      if (match) return match
    }
    if (active.classList.contains('appearance-trigger')) {
      return header.value?.querySelector<HTMLElement>('.appearance-trigger')
    }
    return header.value?.querySelector<HTMLAnchorElement>('a[href]')
  }
  watch(
    menuOpen,
    (open) => {
      document.body.classList.toggle('journal-directory-open', open)
      directory.value?.toggleAttribute('inert', !open)
    },
    { flush: 'sync' }
  )
  onMounted(() => {
    desktop = window.matchMedia(desktopQuery)
    desktop.addEventListener('change', resizeMenu)
    document.addEventListener('keydown', escapeMenu)
    document.addEventListener('focusin', leaveMenu)
    document.addEventListener('pointerdown', leaveMenu)
  })
  onBeforeUnmount(() => {
    desktop?.removeEventListener('change', resizeMenu)
    document.removeEventListener('keydown', escapeMenu)
    document.removeEventListener('focusin', leaveMenu)
    document.removeEventListener('pointerdown', leaveMenu)
    document.body.classList.remove('journal-directory-open')
  })
  return { menuOpen, header, menuButton, directory }
}
