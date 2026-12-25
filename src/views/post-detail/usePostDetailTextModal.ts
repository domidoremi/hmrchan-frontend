import { computed, ref, watch, type Ref } from 'vue'

import { useFocusTrap } from '@/composables/useFocusTrap'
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
  const shouldShowReadFullText = computed(() =>
    computeShouldShowReadFullText(detailDescription.value)
  )
  let ownsTextModalBindings = false
  useFocusTrap(textModalPanelRef, isTextModalOpen, {
    initialFocus: '.post-text-panel',
    onEscape: closeTextModal,
  })

  function closeTextModal() {
    isTextModalOpen.value = false
  }

  function openTextModal() {
    if (!detailDescription.value) return
    isTextModalOpen.value = true
  }

  function resumeTextModalBindings() {
    if (!isTextModalOpen.value || typeof window === 'undefined' || ownsTextModalBindings) return
    lockBodyScroll()
    ownsTextModalBindings = true
  }

  function releaseTextModalBindings() {
    isTextModalOpen.value = false
    if (!ownsTextModalBindings) return
    ownsTextModalBindings = false
    unlockBodyScroll()
  }

  watch(
    isTextModalOpen,
    (open) => {
      if (open) {
        resumeTextModalBindings()
      } else {
        releaseTextModalBindings()
      }
    },
    { immediate: true }
  )

  return {
    isTextModalOpen,
    shouldShowReadFullText,
    openTextModal,
    closeTextModal,
    releaseTextModalBindings,
    resumeTextModalBindings,
  }
}
