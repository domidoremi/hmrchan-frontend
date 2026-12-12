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

interface ActiveFocusTrap {
  container: HTMLElement
  returnFocusTarget: HTMLElement | null
  focusFirst: () => void
}

const activeFocusTraps: ActiveFocusTrap[] = []
let focusOwnerVersion = 0
let pendingRestoreTrap: ActiveFocusTrap | null = null

export interface UseFocusTrapOptions {
  autoFocus?: boolean

  restoreFocus?: boolean

  initialFocus?: string

  escapeDeactivates?: boolean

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

  let activeTrap: ActiveFocusTrap | null = null
  let focusOutRaf: number | null = null
  let autoFocusRaf: number | null = null
  let restoreFocusRaf: number | null = null
  const getContainer = () => toValue(containerRef)
  const getActive = () => toValue(isActive)

  function clearRaf(id: number | null) {
    if (id !== null) {
      cancelAnimationFrame(id)
    }
  }

  function clearAllRafs(preserveRestoreFocus = false) {
    clearRaf(focusOutRaf)
    clearRaf(autoFocusRaf)
    if (!preserveRestoreFocus) {
      clearRaf(restoreFocusRaf)
      restoreFocusRaf = null
    }
    focusOutRaf = null
    autoFocusRaf = null
  }

  function isTopMost() {
    return activeTrap !== null && activeFocusTraps.at(-1) === activeTrap
  }

  function getFocusableElements(): HTMLElement[] {
    const container = getContainer()
    if (!container) return []
    return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTORS)).filter((el) => {
      return (
        (!el.hasAttribute('tabindex') || el.tabIndex >= 0) &&
        !el.matches(':disabled') &&
        el.offsetParent !== null &&
        getComputedStyle(el).visibility !== 'hidden'
      )
    })
  }

  function focusFirst() {
    const container = getContainer()
    if (!container || !isTopMost()) return

    const elements = getFocusableElements()

    if (trapOptions.initialFocus) {
      const initial = container.matches(trapOptions.initialFocus)
        ? container
        : container.querySelector<HTMLElement>(trapOptions.initialFocus)
      if (initial) {
        initial.focus()
        return
      }
    }

    const first = elements[0]
    if (first) {
      first.focus()
    } else {
      container.focus()
    }
  }

  function focusLast() {
    if (!isTopMost()) return
    const elements = getFocusableElements()
    const last = elements[elements.length - 1]
    if (last) {
      last.focus()
    }
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229) return
    const container = getContainer()
    if (!isTopMost() || !container) return

    if (event.key === 'Escape' && trapOptions.escapeDeactivates) {
      event.preventDefault()
      event.stopImmediatePropagation()
      trapOptions.onEscape?.()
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
      ;(event.shiftKey ? lastElement : firstElement).focus()
    }
  }

  function handleFocusOut(event: FocusEvent) {
    const container = getContainer()
    if (!isTopMost() || !container) return

    const relatedTarget = event.relatedTarget as HTMLElement | null

    if (relatedTarget && !container.contains(relatedTarget)) {
      if (focusOutRaf !== null) {
        cancelAnimationFrame(focusOutRaf)
      }
      focusOutRaf = requestAnimationFrame(() => {
        focusOutRaf = null

        if (isTopMost() && !getContainer()?.contains(document.activeElement)) {
          focusFirst()
        }
      })
    }
  }

  function activate() {
    const container = getContainer()
    if (activeTrap || !container) return

    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const returnFocusTarget =
      pendingRestoreTrap &&
      (focused === document.body || pendingRestoreTrap.container.contains(focused))
        ? pendingRestoreTrap.returnFocusTarget
        : focused
    pendingRestoreTrap = null
    clearAllRafs()
    activeTrap = { container, returnFocusTarget, focusFirst }
    activeFocusTraps.push(activeTrap)
    focusOwnerVersion += 1

    document.addEventListener('keydown', handleKeyDown, true)
    container.addEventListener('focusout', handleFocusOut)

    if (trapOptions.autoFocus) {
      autoFocusRaf = requestAnimationFrame(() => {
        autoFocusRaf = null
        focusFirst()
      })
    }
  }

  function deactivate() {
    if (!activeTrap) return

    const trap = activeTrap
    const wasTopMost = isTopMost()
    activeTrap = null
    clearAllRafs()

    document.removeEventListener('keydown', handleKeyDown, true)
    trap.container.removeEventListener('focusout', handleFocusOut)
    activeFocusTraps.splice(activeFocusTraps.indexOf(trap), 1)
    for (const remainingTrap of activeFocusTraps) {
      if (trap.container.contains(remainingTrap.returnFocusTarget)) {
        remainingTrap.returnFocusTarget = trap.returnFocusTarget
      }
    }

    if (!wasTopMost) return
    focusOwnerVersion += 1
    if (!trapOptions.restoreFocus) return

    pendingRestoreTrap = trap
    const restoreVersion = focusOwnerVersion
    restoreFocusRaf = requestAnimationFrame(() => {
      restoreFocusRaf = null
      if (pendingRestoreTrap === trap) pendingRestoreTrap = null
      if (restoreVersion !== focusOwnerVersion || activeTrap) return

      const currentTrap = activeFocusTraps.at(-1)
      const target = trap.returnFocusTarget
      if (currentTrap) {
        if (target?.isConnected && currentTrap.container.contains(target)) {
          target.focus()
        }
        if (!currentTrap.container.contains(document.activeElement)) {
          currentTrap.focusFirst()
        }
      } else if (target?.isConnected) {
        target.focus()
      }
    })
  }

  watch(
    () => getActive(),
    (active) => {
      if (active) {
        activate()
      } else {
        deactivate()
      }
    },
    { flush: 'post' }
  )

  onMounted(() => {
    if (getActive() && getContainer()) {
      activate()
    }
  })

  const dispose = () => {
    deactivate()
    // Focus restoration intentionally runs on the next frame after the trap DOM is removed.
    clearAllRafs(true)
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose)
  }

  return {
    isTopMost,
    focusFirst,
    focusLast,
    getFocusableElements,
    dispose,
  }
}
