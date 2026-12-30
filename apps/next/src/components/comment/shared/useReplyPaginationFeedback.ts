import { computed, nextTick, ref, useTemplateRef, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'

export function useReplyPaginationFeedback(loadedRepliesCount: Readonly<Ref<number>>) {
  const { t } = useI18n()
  const isLoadingReplies = ref(false)
  const replyFeedback = ref<'failed' | 'loaded' | 'unchanged' | 'finished' | null>(null)
  const replyFocusId = ref<string | null>(null)
  const replyList = useTemplateRef<HTMLDivElement>('replyList')
  const replyStatus = useTemplateRef<HTMLParagraphElement>('replyStatus')
  const repliesAction = useTemplateRef<HTMLButtonElement>('repliesAction')

  const showReplyStatus = computed(
    () =>
      !isLoadingReplies.value && replyFeedback.value !== null && replyFeedback.value !== 'loaded'
  )
  const replyStatusMessage = computed(() => {
    if (isLoadingReplies.value) return t('common.loading')
    if (!replyFeedback.value) return ''
    if (replyFeedback.value === 'failed') return t('comment.error.fetchRepliesFailed')
    if (replyFeedback.value === 'finished' && !loadedRepliesCount.value) {
      return t('comment.repliesPagination.empty')
    }
    return t(`comment.repliesPagination.${replyFeedback.value}`)
  })

  async function moveReplyFocus(id: string | null) {
    const button = repliesAction.value
    const doc = button?.ownerDocument
    const list = replyList.value
    if (!button || doc?.activeElement !== button || (!id && replyFeedback.value !== 'finished')) {
      return
    }

    replyFocusId.value = id
    await nextTick()
    if (!list?.isConnected || !doc) return
    if (doc.activeElement !== button && (button.isConnected || doc.activeElement !== doc.body))
      return
    const anchor = id ? list.querySelector<HTMLElement>('.reply-focus-anchor') : null
    const target = anchor ?? replyStatus.value
    target?.focus()
  }

  return {
    isLoadingReplies,
    replyFeedback,
    replyFocusId,
    showReplyStatus,
    replyStatusMessage,
    moveReplyFocus,
  }
}
