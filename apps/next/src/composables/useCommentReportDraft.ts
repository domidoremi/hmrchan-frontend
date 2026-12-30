import { nextTick, reactive, ref, watch } from 'vue'
import { useAuthEntryAttempt } from '@/composables/useAuthEntryAttempt'
import { useUpdateBlocker } from '@/utils/app-update/updateBlockers'

export function useCommentReportDraft(formId: string) {
  const showReportDialog = ref(false)
  useUpdateBlocker(formId, showReportDialog)
  const reporting = useAuthEntryAttempt()
  const reportDraft = reactive({ reason: 'spam', description: '', revision: 0, key: 0 })
  let replacingDraft = false

  watch(
    showReportDialog,
    (open) => {
      if (!open) reporting.cancel()
    },
    { flush: 'sync' }
  )

  function resetReportDraft() {
    reportDraft.reason = 'spam'
    reportDraft.description = ''
    // Replace native controls as well: an IME may still own uncommitted text.
    reportDraft.key++
    if (!showReportDialog.value) return
    replacingDraft = true
    void nextTick(() => {
      replacingDraft = false
    })
  }

  function beginReport() {
    if (!showReportDialog.value || replacingDraft || reporting.busy.value || !reportDraft.reason)
      return null
    const attempt = reporting.begin()
    if (!attempt) return null
    const { reason, description, revision } = reportDraft
    return {
      ...attempt,
      reason,
      description,
      clearIfUnchanged() {
        if (
          reportDraft.reason !== reason ||
          reportDraft.description !== description ||
          reportDraft.revision !== revision
        )
          return
        showReportDialog.value = false
        resetReportDraft()
      },
    }
  }

  return {
    showReportDialog,
    reportDraft,
    isSubmittingReport: reporting.busy,
    beginReport,
    cancelReport: reporting.cancel,
    resetReportDraft,
  }
}
