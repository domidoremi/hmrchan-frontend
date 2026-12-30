import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ApiError, userService } from '@/api'
import { isVerificationCancelledError } from '@/api/verificationBridge'
import { useToastStore } from '@/stores'

type DeletionStatus = Awaited<ReturnType<typeof userService.getDeletionStatus>>

export function useAccountDeletion(isCurrent: () => boolean, refreshSummary: () => Promise<void>) {
  const { t } = useI18n()
  const toastStore = useToastStore()
  const status = ref<DeletionStatus | null>(null)
  const receipt = ref<'accepted' | 'unknown' | null>(null)
  const loading = ref(false)
  const isDeletingAccount = ref(false)
  const showDeleteAccountDialog = ref(false)
  const deleteAccountReason = ref('')
  let statusRequest: AbortController | null = null
  let deletionRequest: object | null = null
  let generation = 0

  const accountStatusLabel = computed(() => {
    if (receipt.value === 'accepted') return t('profile.deleteAccountSuccess')
    if (loading.value) return t('common.loading')
    if (!status.value) return t('profile.accountStatusUnavailable')
    return t(status.value.is_deleted ? 'profile.accountDeletionPending' : 'profile.accountActive')
  })
  const accountStatusHint = computed(() => {
    if (loading.value) return t('profile.accountStatusLoadingHint')
    if (receipt.value === 'accepted') return t('profile.accountDeletionSubmittedHint')
    if (receipt.value === 'unknown') return t('profile.accountDeletionUnconfirmedHint')
    if (!status.value) return t('profile.accountStatusUnavailableHint')
    if (!status.value.is_deleted) return t('profile.accountActiveHint')
    if (!status.value.can_restore) return t('profile.accountRestoreUnavailableHint')
    const days = status.value.days_remaining
    return typeof days === 'number' && Number.isInteger(days) && days >= 0
      ? t('profile.accountDeletionPendingHint', { days })
      : t('profile.accountRestoreAvailableHint')
  })
  const canDeleteAccount = computed(() => !loading.value && status.value?.is_deleted === false)
  const canRestoreAccount = computed(() => !loading.value && status.value?.can_restore === true)
  const canRetryStatus = computed(() => !loading.value && !status.value)

  async function fetchDeletionStatus(afterSubmission = false) {
    if (!isCurrent() || showDeleteAccountDialog.value) return
    statusRequest?.abort()
    const controller = new AbortController()
    statusRequest = controller
    loading.value = true
    status.value = null
    try {
      const result = await userService.getDeletionStatus({
        signal: controller.signal,
        skipErrorToast: true,
      })
      if (controller.signal.aborted || !isCurrent()) return
      if (typeof result?.is_deleted !== 'boolean' || typeof result.can_restore !== 'boolean') return
      // A lagging read must not turn a submitted request into another destructive action.
      if (
        !result.is_deleted &&
        (result.can_restore || afterSubmission || receipt.value === 'accepted')
      )
        return
      receipt.value = null
      status.value = result
    } catch {
      // Leave the receipt intact and offer only a read-only retry.
    } finally {
      if (statusRequest === controller) {
        statusRequest = null
        loading.value = false
      }
    }
  }

  function openDeleteAccountDialog() {
    if (!isCurrent() || !canDeleteAccount.value || showDeleteAccountDialog.value) return
    deleteAccountReason.value = ''
    showDeleteAccountDialog.value = true
  }

  function closeDeleteAccountDialog() {
    if (isDeletingAccount.value) return
    showDeleteAccountDialog.value = false
    deleteAccountReason.value = ''
  }

  async function confirmDeleteAccount() {
    if (
      !isCurrent() ||
      !showDeleteAccountDialog.value ||
      !canDeleteAccount.value ||
      isDeletingAccount.value
    )
      return
    const request = {}
    const requestGeneration = generation
    const isRequestCurrent = () =>
      requestGeneration === generation && deletionRequest === request && isCurrent()
    deletionRequest = request
    isDeletingAccount.value = true
    try {
      await userService.deleteAccount(deleteAccountReason.value.trim() || undefined, {
        skipErrorToast: true,
      })
      if (!isRequestCurrent()) return
      receipt.value = 'accepted'
      toastStore.success(t('profile.deleteAccountSuccess'))
    } catch (err) {
      if (!isRequestCurrent() || isVerificationCancelledError(err)) return
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408) {
        toastStore.error(err.message || t('common.error'))
        return
      }
      receipt.value = 'unknown'
    } finally {
      if (deletionRequest === request) {
        deletionRequest = null
        isDeletingAccount.value = false
      }
    }
    if (requestGeneration !== generation || !isCurrent()) return
    closeDeleteAccountDialog()
    await Promise.allSettled([fetchDeletionStatus(true), refreshSummary()])
  }

  function resetAccountDeletion() {
    statusRequest?.abort()
    statusRequest = null
    generation += 1
    deletionRequest = null
    loading.value = false
    isDeletingAccount.value = false
    status.value = null
    receipt.value = null
    closeDeleteAccountDialog()
  }

  return {
    accountStatusLabel,
    accountStatusHint,
    canDeleteAccount,
    canRestoreAccount,
    canRetryStatus,
    isDeletingAccount,
    showDeleteAccountDialog,
    deleteAccountReason,
    openDeleteAccountDialog,
    closeDeleteAccountDialog,
    confirmDeleteAccount,
    fetchDeletionStatus,
    resetAccountDeletion,
  }
}
