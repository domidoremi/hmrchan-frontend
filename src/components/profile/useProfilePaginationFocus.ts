import { nextTick, type Ref } from 'vue'
import { getTopFocusTrap } from '@/composables/useFocusTrap'

export function useProfilePaginationFocus(
  root: Readonly<Ref<HTMLElement | null>>,
  selector: string
) {
  function prepareCompletion() {
    const container = root.value
    const source = document.activeElement
    if (
      !(source instanceof HTMLElement) ||
      !source.matches('.load-more-btn') ||
      !container?.contains(source) ||
      getTopFocusTrap()
    )
      return null

    // Capture focus and record identities just before the successful response changes the DOM.
    const existingIds = new Set(
      Array.from(container.querySelectorAll<HTMLElement>(selector), (item) =>
        item.getAttribute('data-pagination-id')
      )
    )

    return async (isCurrent: () => boolean) => {
      await nextTick()
      if (
        !isCurrent() ||
        !container.isConnected ||
        source.isConnected ||
        document.activeElement !== document.body ||
        getTopFocusTrap()
      )
        return

      const items = Array.from(container.querySelectorAll<HTMLElement>(selector))
      const target =
        items.find((item) => !existingIds.has(item.getAttribute('data-pagination-id'))) ??
        items.at(-1) ??
        container.querySelector<HTMLElement>('.state-indicator--empty[tabindex]') ??
        container
      target.focus()
    }
  }

  return { prepareCompletion }
}
