import { nextTick, type Ref } from 'vue'
import { getTopFocusTrap } from '@/composables/useFocusTrap'

export function useProfileRemovalFocus(root: Readonly<Ref<HTMLElement | null>>, selector: string) {
  let opener: HTMLElement | null = null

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
    const dialog = getTopFocusTrap()?.container
    opener = null
    const ownsFocus = () => {
      const trap = getTopFocusTrap()
      const focused = document.activeElement
      return (
        (!trap || trap.container === dialog) &&
        (focused === source || focused === document.body || Boolean(dialog?.contains(focused)))
      )
    }

    return async (index: number, isCurrent: () => boolean) => {
      if (!source || !container?.contains(source) || index < 0 || !isCurrent() || !ownsFocus())
        return
      const buttons = Array.from(container.querySelectorAll<HTMLElement>(selector))
      const sourceIndex = buttons.indexOf(source)
      const candidates = [
        ...buttons.slice(sourceIndex + 1),
        ...buttons.slice(0, sourceIndex).reverse(),
      ]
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
    }
  }

  return { remember, prepareRemoval }
}
