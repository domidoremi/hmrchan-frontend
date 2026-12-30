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

export function isFocusTrapCovered(container: HTMLElement | null) {
  const top = activeFocusTraps.at(-1)
  return !!top && top.container !== container
}

export function getTopFocusTrap(): Readonly<
  Pick<ActiveFocusTrap, 'container' | 'focusFirst'>
> | null {
  const trap = activeFocusTraps.at(-1)
  return trap?.container.isConnected
    ? { container: trap.container, focusFirst: trap.focusFirst }
    : null
}

function findFocusableElements(container: HTMLElement): HTMLElement[] {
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

  function getToastBranch() {
    const container = getContainer()
    const branch = document.querySelector<HTMLElement>('[data-toast-focus-branch]')
    if (
      !container ||
      !isTopMost() ||
      branch?.closest('dialog[open]') !== container.closest('dialog[open]')
    )
      return null
    return branch
  }

  function belongsToAnotherNativeDialog(target: EventTarget | null) {
    const dialog = target instanceof Element ? target.closest('dialog[open]') : null
    return dialog !== null && dialog !== getContainer()?.closest('dialog[open]')
  }

  function containsFocusTarget(target: EventTarget | null) {
    return (
      target instanceof Node &&
      (getContainer()?.contains(target) || getToastBranch()?.contains(target))
    )
  }

  function getFocusableElements(): HTMLElement[] {
    const container = getContainer()
    if (!container) return []
    const elements = findFocusableElements(container)
    const branch = getToastBranch()
    return branch && !container.contains(branch)
      ? [...elements, ...findFocusableElements(branch)]
      : elements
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
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return
    const container = getContainer()
    if (!isTopMost() || !container || belongsToAnotherNativeDialog(event.target)) return
    const branch = getToastBranch()

    if (event.key === 'Escape' && !event.shiftKey) {
      if (event.target instanceof Node && branch?.contains(event.target)) return
      if (!toValue(trapOptions.escapeDeactivates)) return
      event.preventDefault()
      event.stopImmediatePropagation()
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

    if (branch) {
      event.preventDefault()
      const index = elements.indexOf(activeElement)
      const nextIndex =
        index < 0
          ? event.shiftKey
            ? elements.length - 1
            : 0
          : (index + (event.shiftKey ? -1 : 1) + elements.length) % elements.length
      elements[nextIndex]?.focus()
      return
    }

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
    if (!isTopMost() || !containsFocusTarget(event.target)) return

    const relatedTarget = event.relatedTarget as HTMLElement | null

    if (
      relatedTarget &&
      !containsFocusTarget(relatedTarget) &&
      !belongsToAnotherNativeDialog(relatedTarget)
    ) {
      if (focusOutRaf !== null) {
        cancelAnimationFrame(focusOutRaf)
      }
      focusOutRaf = requestAnimationFrame(() => {
        focusOutRaf = null

        if (
          isTopMost() &&
          !containsFocusTarget(document.activeElement) &&
          !belongsToAnotherNativeDialog(document.activeElement)
        ) {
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
    document.addEventListener('focusout', handleFocusOut, true)

    if (trapOptions.autoFocus) {
      autoFocusRaf = requestAnimationFrame(() => {
        autoFocusRaf = null
        if (!containsFocusTarget(document.activeElement)) focusFirst()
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
    document.removeEventListener('focusout', handleFocusOut, true)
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
      const focused = document.activeElement
      if (focused !== document.body && !trap.container.contains(focused)) return

      const currentTrap = activeFocusTraps.at(-1)
      const target = trap.returnFocusTarget
      if (currentTrap) {
        if (target?.isConnected && currentTrap.container.contains(target)) {
          target.focus({ preventScroll: true })
        }
        if (!currentTrap.container.contains(document.activeElement)) {
          currentTrap.focusFirst()
        }
      } else if (target?.isConnected) {
        target.focus({ preventScroll: true })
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
