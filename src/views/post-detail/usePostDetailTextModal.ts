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
  const shouldShowReadFullText = computed(() =>
    computeShouldShowReadFullText(detailDescription.value)
  )

  function closeTextModal() {
    isTextModalOpen.value = false
  }

  function openTextModal() {
    if (!detailDescription.value) return
    isTextModalOpen.value = true
  }

  function onTextModalKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    if (event.isComposing || event.keyCode === 229) return
    if (!isFocusTrapCovered(textModalPanelRef.value)) closeTextModal()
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
    isTextModalOpen.value = false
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
      removeTextModalBindings()
      await nextTick()
      if (isTextModalOpen.value) return
      textModalReturnFocus?.focus({ preventScroll: true })
      textModalReturnFocus = null
    }
  })

  return {
    isTextModalOpen,
    shouldShowReadFullText,
    openTextModal,
    closeTextModal,
    releaseTextModalBindings,
    resumeTextModalBindings,
  }
}
