import {
  ref,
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

  let previousActiveElement: HTMLElement | null = null

  const isCurrentlyActive = ref(false)

  let boundContainer: HTMLElement | null = null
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
    if (!container || !isCurrentlyActive.value) return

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
    const elements = getFocusableElements()
    const last = elements[elements.length - 1]
    if (last) {
      last.focus()
    }
  }

  function handleKeyDown(event: KeyboardEvent) {
    const container = getContainer()
    if (!isCurrentlyActive.value || !container) return
    if (event.isComposing || event.keyCode === 229) return

    if (event.key === 'Escape' && toValue(trapOptions.escapeDeactivates)) {
      event.preventDefault()
      event.stopPropagation()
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
      const target = event.shiftKey ? lastElement : firstElement
      target.focus()
    }
  }

  function handleFocusOut(event: FocusEvent) {
    const container = getContainer()
    if (!isCurrentlyActive.value || !container) return

    const relatedTarget = event.relatedTarget as HTMLElement | null

    if (relatedTarget && !container.contains(relatedTarget)) {
      if (focusOutRaf !== null) {
        cancelAnimationFrame(focusOutRaf)
      }
      focusOutRaf = requestAnimationFrame(() => {
        focusOutRaf = null

        if (isCurrentlyActive.value && getContainer()) {
          focusFirst()
        }
      })
    }
  }

  function activate() {
    const container = getContainer()
    if (isCurrentlyActive.value || !container) return

    isCurrentlyActive.value = true
    boundContainer = container

    clearRaf(restoreFocusRaf)
    restoreFocusRaf = null
    const active = document.activeElement
    if (trapOptions.restoreFocus && active instanceof HTMLElement && active !== document.body) {
      previousActiveElement = active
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
    if (!isCurrentlyActive.value) return

    isCurrentlyActive.value = false
    clearActiveFrames()

    document.removeEventListener('keydown', handleKeyDown, true)
    const closingContainer = boundContainer
    closingContainer?.removeEventListener('focusout', handleFocusOut)
    boundContainer = null

    if (previousActiveElement) {
      restoreFocusRaf = requestAnimationFrame(() => {
        restoreFocusRaf = null
        const active = document.activeElement
        const canRestore = active === document.body || closingContainer?.contains(active)
        const target = previousActiveElement
        previousActiveElement = null
        if (canRestore && target?.isConnected) target.focus({ preventScroll: true })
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
