import { nextTick, onScopeDispose, type Ref } from 'vue'
import { getTopFocusTrap } from '@/composables/useFocusTrap'

export function useProfileRemovalFocus(root: Readonly<Ref<HTMLElement | null>>, selector: string) {
  let opener: HTMLElement | null = null
  const cleanups = new Set<() => void>()
  onScopeDispose(() => {
    for (const cleanup of cleanups) cleanup()
  })

  function remember(event?: MouseEvent) {
    const target = event?.currentTarget
    opener =
      target instanceof HTMLElement &&
      target === document.activeElement &&
      root.value?.contains(target)
        ? target
        : null
  }

  function prepareRemoval() {
    const source = opener
    const container = root.value
    // A reconciliation request can render the new list before it resolves.
    const buttons =
      source && container?.contains(source)
        ? Array.from(container.querySelectorAll<HTMLElement>(selector))
        : null
    const dialog = getTopFocusTrap()?.container
    opener = null
    let userMovedFocus = false
    const trackFocus = (event: FocusEvent) => {
      const target = event.target
      if (
        target !== source &&
        target !== document.body &&
        !(target instanceof Node && dialog?.contains(target))
      )
        userMovedFocus = true
    }
    document.addEventListener('focusin', trackFocus)
    const dispose = () => {
      document.removeEventListener('focusin', trackFocus)
      cleanups.delete(dispose)
    }
    cleanups.add(dispose)
    const ownsFocus = () => {
      const trap = getTopFocusTrap()
      const focused = document.activeElement
      return (
        !userMovedFocus &&
        (!trap || trap.container === dialog) &&
        (focused === source || focused === document.body || Boolean(dialog?.contains(focused)))
      )
    }

    const restore = async (index: number, isCurrent: () => boolean, failed = false) => {
      try {
        if (!source || !container || !buttons || index < 0 || !isCurrent() || !ownsFocus()) return
        const sourceIndex = buttons.indexOf(source)
        const candidates = failed
          ? [source]
          : [...buttons.slice(sourceIndex + 1), ...buttons.slice(0, sourceIndex).reverse()]
        await nextTick()
        if (!isCurrent() || !container.isConnected || getTopFocusTrap() || !ownsFocus()) return
        const target =
          candidates.find(
            (button) =>
              container.contains(button) && !button.matches(':disabled, [aria-disabled="true"]')
          ) ??
          container.querySelector<HTMLElement>(
            '.state-indicator[tabindex], .load-more-btn:not(:disabled)'
          ) ??
          container
        target.focus()
      } finally {
        dispose()
      }
    }
    return Object.assign(restore, { dispose })
  }

  return { remember, prepareRemoval }
}
