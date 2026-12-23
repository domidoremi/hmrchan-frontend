import { computed, nextTick, onScopeDispose, ref, watch, type Ref } from 'vue'

import { isFocusTrapCovered } from '@/composables/useFocusTrap'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'

import { shouldShowReadFullText as computeShouldShowReadFullText } from './postDetailModel'

type UsePostDetailTextModalOptions = {
  detailDescription: Readonly<Ref<string>>
  textModalPanelRef: Readonly<Ref<HTMLElement | null>>
}

export function usePostDetailTextModal({
  detailDescription,
  textModalPanelRef,
}: UsePostDetailTextModalOptions) {
  const isTextModalOpen = ref(false)
  let textModalReturnFocus: HTMLElement | null = null
  let bindingsActive = false
  let backdropPointerId: number | null = null
  const shouldShowReadFullText = computed(() =>
    computeShouldShowReadFullText(detailDescription.value)
  )

  function closeTextModal() {
    cancelTextModalBackdropGesture()
    isTextModalOpen.value = false
  }

  function openTextModal() {
    if (!detailDescription.value) return
    isTextModalOpen.value = true
  }

  function beginTextModalBackdropGesture(event: PointerEvent) {
    backdropPointerId =
      event.button === 0 && event.target === event.currentTarget ? event.pointerId : null
  }

  function validateTextModalBackdropRelease(event: PointerEvent) {
    if (event.pointerId !== backdropPointerId || event.target !== event.currentTarget)
      cancelTextModalBackdropGesture()
  }

  function cancelTextModalBackdropGesture() {
    backdropPointerId = null
  }

  function closeTextModalOnBackdrop(event: MouseEvent) {
    // A drag from the text can also produce a click targeting the overlay.
    const startedOnBackdrop = backdropPointerId !== null
    cancelTextModalBackdropGesture()
    if (startedOnBackdrop && event.target === event.currentTarget) closeTextModal()
  }

  function onTextModalKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return
    if (event.isComposing || event.keyCode === 229) return
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (isFocusTrapCovered(textModalPanelRef.value)) return

    event.preventDefault()
    closeTextModal()
  }

  function resumeTextModalBindings() {
    if (bindingsActive || !isTextModalOpen.value || typeof window === 'undefined') return
    bindingsActive = true
    lockBodyScroll()
    window.addEventListener('keydown', onTextModalKeydown)
  }

  function removeTextModalBindings() {
    if (!bindingsActive) return
    bindingsActive = false
    unlockBodyScroll()
    window.removeEventListener('keydown', onTextModalKeydown)
  }

  function releaseTextModalBindings() {
    closeTextModal()
    textModalReturnFocus = null
    removeTextModalBindings()
  }

  onScopeDispose(releaseTextModalBindings)

  watch(isTextModalOpen, async (open) => {
    if (typeof window === 'undefined') return
    if (open) {
      textModalReturnFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      resumeTextModalBindings()
      await nextTick()
      if (isTextModalOpen.value) textModalPanelRef.value?.focus({ preventScroll: true })
    } else {
      const closingPanel = textModalPanelRef.value
      removeTextModalBindings()
      await nextTick()
      if (isTextModalOpen.value) return
      const active = document.activeElement
      if (active === document.body || closingPanel?.contains(active)) {
        textModalReturnFocus?.focus({ preventScroll: true })
      }
      textModalReturnFocus = null
    }
  })

  return {
    isTextModalOpen,
    shouldShowReadFullText,
    openTextModal,
    closeTextModal,
    beginTextModalBackdropGesture,
    validateTextModalBackdropRelease,
    cancelTextModalBackdropGesture,
    closeTextModalOnBackdrop,
    releaseTextModalBindings,
    resumeTextModalBindings,
  }
}
