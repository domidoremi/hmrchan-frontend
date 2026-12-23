import {
  shallowReadonly,
  toValue,
  watch,
  onMounted,
  getCurrentScope,
  onScopeDispose,
  type MaybeRefOrGetter,
} from 'vue'

const FOCUSABLE_SELECTORS = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(', ')

interface FocusTrapEntry {
  container: HTMLElement | null
  returnFocus: HTMLElement | null
  focusFirst: () => void
}

const activeTraps: FocusTrapEntry[] = []

// Global shortcuts also run for events outside the component that registered them.
export function isFocusTrapCovered(container: HTMLElement | null) {
  const top = activeTraps.at(-1)
  return !!top && top.container !== container
}

export interface UseFocusTrapOptions {
  autoFocus?: boolean

  restoreFocus?: boolean

  initialFocus?: string

  escapeDeactivates?: MaybeRefOrGetter<boolean>

  onEscape?: () => void
}

export function useFocusTrap(
  containerRef: MaybeRefOrGetter<HTMLElement | null>,
  isActive: MaybeRefOrGetter<boolean>,
  options: UseFocusTrapOptions = {}
) {
  const trapOptions = shallowReadonly({
    autoFocus: options.autoFocus ?? true,
    restoreFocus: options.restoreFocus ?? true,
    initialFocus: options.initialFocus,
    escapeDeactivates: options.escapeDeactivates ?? true,
    onEscape: options.onEscape,
  })

  const trap: FocusTrapEntry = { container: null, returnFocus: null, focusFirst }
  const isTopTrap = () => activeTraps.at(-1) === trap
  let focusOutRaf: number | null = null
  let activationRaf: number | null = null
  let restoreFocusRaf: number | null = null
  const getContainer = () => toValue(containerRef)
  const getActive = () => toValue(isActive)

  function clearRaf(id: number | null) {
    if (id !== null) {
      cancelAnimationFrame(id)
    }
  }

  function clearActiveFrames() {
    clearRaf(focusOutRaf)
    clearRaf(activationRaf)
    focusOutRaf = null
    activationRaf = null
  }

  function getFocusableElements(): HTMLElement[] {
    const container = getContainer()
    if (!container) return []
    return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTORS)).filter((el) => {
      return (
        (!el.hasAttribute('tabindex') || el.tabIndex >= 0) &&
        !el.matches(':disabled') &&
        !el.closest('[inert]') &&
        el.offsetParent !== null &&
        getComputedStyle(el).visibility !== 'hidden'
      )
    })
  }

  function focusFirst() {
    const container = getContainer()
    if (!container || !isTopTrap()) return

    if (trapOptions.initialFocus) {
      const initial = container.matches(trapOptions.initialFocus)
        ? container
        : container.querySelector<HTMLElement>(trapOptions.initialFocus)
      if (initial) {
        initial.focus()
        return
      }
    }

    const first = getFocusableElements()[0]
    if (first) {
      first.focus()
    } else {
      container.focus()
    }
  }

  function focusLast() {
    if (!isTopTrap()) return
    const elements = getFocusableElements()
    const last = elements[elements.length - 1]
    if (last) {
      last.focus()
    }
  }

  function handleKeyDown(event: KeyboardEvent) {
    const container = getContainer()
    if (!isTopTrap() || !container) return
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return

    if (event.key === 'Escape' && !event.shiftKey && toValue(trapOptions.escapeDeactivates)) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) trapOptions.onEscape?.()
      return
    }

    if (event.key !== 'Tab') return

    const elements = getFocusableElements()
    if (elements.length === 0) {
      event.preventDefault()
      return
    }

    const firstElement = elements[0]
    const lastElement = elements[elements.length - 1]
    const activeElement = document.activeElement as HTMLElement

    if (!firstElement || !lastElement) return

    if (event.shiftKey && activeElement === firstElement) {
      event.preventDefault()
      lastElement.focus()
      return
    }

    if (!event.shiftKey && activeElement === lastElement) {
      event.preventDefault()
      firstElement.focus()
      return
    }

    if (!elements.includes(activeElement)) {
      event.preventDefault()
      const target = event.shiftKey ? lastElement : firstElement
      target.focus()
    }
  }

  function handleFocusOut(event: FocusEvent) {
    const container = getContainer()
    if (!isTopTrap() || !container) return

    const relatedTarget = event.relatedTarget as HTMLElement | null

    if (relatedTarget && !container.contains(relatedTarget)) {
      if (focusOutRaf !== null) {
        cancelAnimationFrame(focusOutRaf)
      }
      focusOutRaf = requestAnimationFrame(() => {
        focusOutRaf = null

        if (!container.contains(document.activeElement)) focusFirst()
      })
    }
  }

  function activate() {
    const container = getContainer()
    if (trap.container || !container) return

    trap.container = container
    activeTraps.push(trap)

    clearRaf(restoreFocusRaf)
    restoreFocusRaf = null
    const active = document.activeElement
    if (
      trapOptions.restoreFocus &&
      active instanceof HTMLElement &&
      active !== document.body &&
      !container.contains(active)
    ) {
      trap.returnFocus = active
    }

    activationRaf = requestAnimationFrame(() => {
      activationRaf = null
      document.addEventListener('keydown', handleKeyDown, true)
      container.addEventListener('focusout', handleFocusOut)
      if (trapOptions.autoFocus && !container.contains(document.activeElement)) {
        focusFirst()
      }
    })
  }

  function deactivate() {
    const closingContainer = trap.container
    if (!closingContainer) return

    trap.container = null
    clearActiveFrames()

    document.removeEventListener('keydown', handleKeyDown, true)
    closingContainer.removeEventListener('focusout', handleFocusOut)

    const index = activeTraps.indexOf(trap)
    activeTraps.splice(index, 1)
    const above = activeTraps[index]
    if (above) {
      // A covered dialog may unmount before the one opened from it.
      if (closingContainer.contains(above.returnFocus)) above.returnFocus = trap.returnFocus
      trap.returnFocus = null
      return
    }

    const below = activeTraps.at(-1)
    if (trapOptions.restoreFocus && (trap.returnFocus || below)) {
      restoreFocusRaf = requestAnimationFrame(() => {
        restoreFocusRaf = null
        const active = document.activeElement
        const target = trap.returnFocus
        trap.returnFocus = null
        if (active !== document.body && !closingContainer.contains(active)) return
        if (below !== activeTraps.at(-1)) return
        if (target?.isConnected && (!below || below.container?.contains(target))) {
          target.focus({ preventScroll: true })
          // A still-mounted opener can be disabled or hidden while its dialog is covered.
          if (document.activeElement !== active) return
        }
        below?.focusFirst()
      })
    }
  }

  watch(
    getActive,
    (active) => {
      if (active) activate()
      else deactivate()
    },
    { flush: 'post' }
  )

  onMounted(() => {
    if (getActive()) activate()
  })

  if (getCurrentScope()) {
    onScopeDispose(deactivate)
  }

  return {
    focusFirst,
    focusLast,
    getFocusableElements,
    dispose: deactivate,
  }
}
