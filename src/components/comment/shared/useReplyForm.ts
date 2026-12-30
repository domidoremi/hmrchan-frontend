import { nextTick, ref, useTemplateRef } from 'vue'

interface ReplyForm {
  focus(): void
  setContent(text: string): void
}

export function useReplyForm() {
  const showReplyForm = ref(false)
  const replyButton = useTemplateRef<HTMLButtonElement>('replyButton')
  const replyWrapper = useTemplateRef<HTMLDivElement>('replyWrapper')
  const replyForm = useTemplateRef<ReplyForm>('replyFormRef')

  async function openReplyForm(mention?: string) {
    if (!showReplyForm.value) {
      showReplyForm.value = true
      await nextTick()
      if (mention) replyForm.value?.setContent(`@${mention} `)
    }
    replyForm.value?.focus()
  }

  function closeReplyForm() {
    const wrapper = replyWrapper.value
    if (wrapper?.contains(wrapper.ownerDocument.activeElement)) {
      replyButton.value?.focus()
    }
    showReplyForm.value = false
  }

  return { showReplyForm, openReplyForm, closeReplyForm }
}
