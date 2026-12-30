import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ApiError, auditService, userService, type SecuritySummary, type UserProfile } from '@/api'
import { useSessionManagement } from '@/composables/useSessionManagement'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'
import { useAuthStore } from '@/stores'
import { buildSecurityRefreshTasks } from './profileSecurityPageModel'

type SecurityLoadFailure = ApiError | 'common.error' | null

export function useProfileSecurityData() {
  const authStore = useAuthStore()
  const { t } = useI18n()

  function translateLoadFailure(failure: SecurityLoadFailure): string | null {
    if (failure instanceof ApiError) {
      return failure.messageKey ? t(failure.messageKey) : failure.message
    }
    return failure ? t(failure) : null
  }

  const profile = ref<UserProfile | null>(null)
  const profileFailure = shallowRef<SecurityLoadFailure>(null)
  const profileError = computed(() => translateLoadFailure(profileFailure.value))
  const isProfileLoading = ref(false)
  const securitySummary = ref<SecuritySummary | null>(null)
  const securitySummaryFailure = shallowRef<SecurityLoadFailure>(null)
  const securitySummaryError = computed(() => translateLoadFailure(securitySummaryFailure.value))

  let profileFetchController: AbortController | null = null
  let profileFetchToken = 0
  let securitySummaryController: AbortController | null = null
  let securitySummaryToken = 0
  let securitySessionGeneration = 0
  let securityPageDisposed = false

  function isCurrentSecuritySession(userId: string | undefined, generation: number): boolean {
    return (
      !securityPageDisposed &&
      Boolean(userId) &&
      !authStore.isLoggingOut &&
      authStore.user?.id === userId &&
      securitySessionGeneration === generation
    )
  }

  const sessionManagement = useSessionManagement({
    isSessionActive: () => isCurrentSecuritySession(authStore.user?.id, securitySessionGeneration),
  })
  const { fetchSessions } = sessionManagement

  async function fetchProfile() {
    const userId = authStore.user?.id
    const generation = securitySessionGeneration
    if (!isCurrentSecuritySession(userId, generation)) return

    profileFetchController?.abort()
    const controller = new AbortController()
    profileFetchController = controller
    const requestToken = ++profileFetchToken
    isProfileLoading.value = true
    profileFailure.value = null

    try {
      const nextProfile = await userService.getProfile({
        signal: controller.signal,
        skipErrorToast: true,
      })
      if (
        controller.signal.aborted ||
        requestToken !== profileFetchToken ||
        !isCurrentSecuritySession(userId, generation)
      )
        return
      profile.value = nextProfile
    } catch (err) {
      if (
        controller.signal.aborted ||
        requestToken !== profileFetchToken ||
        !isCurrentSecuritySession(userId, generation)
      )
        return
      // Keep the MFA panel and its one-time result on transient refresh failures.
      if (err instanceof ApiError && (err.status === 401 || err.status === 403))
        profile.value = null
      profileFailure.value = err instanceof ApiError ? err : 'common.error'
    } finally {
      if (requestToken === profileFetchToken && isCurrentSecuritySession(userId, generation)) {
        isProfileLoading.value = false
        if (profileFetchController === controller) profileFetchController = null
      }
    }
  }

  async function fetchSecuritySummary() {
    const userId = authStore.user?.id
    const generation = securitySessionGeneration
    if (!isCurrentSecuritySession(userId, generation)) return

    securitySummaryController?.abort()
    const controller = new AbortController()
    securitySummaryController = controller
    const requestToken = ++securitySummaryToken
    securitySummaryFailure.value = null

    try {
      const nextSummary = await auditService.getMySecuritySummary(30, {
        signal: controller.signal,
        skipErrorToast: true,
      })
      if (
        controller.signal.aborted ||
        requestToken !== securitySummaryToken ||
        !isCurrentSecuritySession(userId, generation)
      )
        return
      securitySummary.value = nextSummary
    } catch (err) {
      if (
        controller.signal.aborted ||
        requestToken !== securitySummaryToken ||
        !isCurrentSecuritySession(userId, generation)
      )
        return
      securitySummary.value = null
      securitySummaryFailure.value = err instanceof ApiError ? err : 'common.error'
    } finally {
      if (requestToken === securitySummaryToken && isCurrentSecuritySession(userId, generation)) {
        if (securitySummaryController === controller) securitySummaryController = null
      }
    }
  }

  async function refreshSecurityCenter() {
    if (!isCurrentSecuritySession(authStore.user?.id, securitySessionGeneration)) return

    await Promise.allSettled(
      buildSecurityRefreshTasks({
        fetchProfile,
        fetchSessions,
        fetchSecuritySummary,
      })
    )
  }

  function clearSecuritySessionState() {
    securitySessionGeneration += 1
    profileFetchToken += 1
    securitySummaryToken += 1
    profileFetchController?.abort()
    securitySummaryController?.abort()
    profileFetchController = null
    securitySummaryController = null
    profile.value = null
    profileFailure.value = null
    isProfileLoading.value = false
    securitySummary.value = null
    securitySummaryFailure.value = null
    sessionManagement.resetSessionState()
  }

  const unsubscribeSession = subscribeAuthSessionScope((session) => {
    clearSecuritySessionState()
    if (authStore.user?.id === session.principalId && !authStore.isLoggingOut) {
      void refreshSecurityCenter()
    }
  })

  watch(
    [() => authStore.user?.id, () => authStore.isLoggingOut],
    ([userId]) => {
      clearSecuritySessionState()
      if (userId && !authStore.isLoggingOut) void refreshSecurityCenter()
    },
    { flush: 'sync', immediate: true }
  )

  onScopeDispose(() => {
    securityPageDisposed = true
    unsubscribeSession()
    clearSecuritySessionState()
  })

  return {
    profile,
    profileError,
    isProfileLoading,
    securitySummary,
    securitySummaryError,
    sessionManagement,
    fetchProfile,
    refreshSecurityCenter,
  }
}
