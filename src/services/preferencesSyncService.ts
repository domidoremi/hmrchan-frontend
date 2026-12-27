import { computed, onScopeDispose, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import i18n from '@/i18n'
import { ApiError, preferencesService, type UserPreferences } from '@/api'
import { useAuthStore, useSettingsStore, useToastStore } from '@/stores'
import type { Settings } from '@/stores/settings'
import {
  captureAuthSessionSnapshot,
  createAuthSessionOperation,
  subscribeAuthSessionScope,
  type AuthSessionOperation,
} from './authSessionScope'

const isLoadingPreferences = ref(false)
const isSavingPreferences = ref(false)
const hasLoadedPreferences = ref(false)

const preferenceKeys = [
  'show_hero_section',
  'enable_animations',
  'posts_per_page',
  'cookie_consent',
  'analytics_enabled',
  'functional_cookies_enabled',
  'performance_cookies_enabled',
  'data_collection',
  'personalized_content',
] as const

function getLocalChanges<State extends object>(
  baseline: State,
  current: State,
  keys: readonly (keyof State)[] = Object.keys(baseline) as (keyof State)[]
): Partial<State> {
  const changes: Partial<State> = {}
  for (const key of keys) {
    if (!Object.is(current[key], baseline[key])) changes[key] = current[key]
  }
  return changes
}

let loadedUserId: string | null = null
let initialLoad: { userId: string; baseline: Settings } | undefined
let lastSyncedSnapshot = ''
let syncTimer: ReturnType<typeof setTimeout> | null = null
let suspendRemoteSync = false
let installed = false
let operationGeneration = 0
let retryPreferencesOnReconnect = false
let retrySaveOnReconnect = false
let reconnectGeneration = 0

function clearSyncTimer() {
  if (syncTimer === null) return
  clearTimeout(syncTimer)
  syncTimer = null
}

function serializePreferences(preferences: UserPreferences): string {
  return JSON.stringify({
    show_hero_section:
      typeof preferences.show_hero_section === 'boolean' ? preferences.show_hero_section : null,
    enable_animations:
      typeof preferences.enable_animations === 'boolean' ? preferences.enable_animations : null,
    posts_per_page:
      typeof preferences.posts_per_page === 'number' ? preferences.posts_per_page : null,
    cookie_consent:
      preferences.cookie_consent === null || typeof preferences.cookie_consent === 'boolean'
        ? preferences.cookie_consent
        : null,
    analytics_enabled:
      typeof preferences.analytics_enabled === 'boolean' ? preferences.analytics_enabled : null,
    performance_cookies_enabled:
      typeof preferences.performance_cookies_enabled === 'boolean'
        ? preferences.performance_cookies_enabled
        : null,
    functional_cookies_enabled:
      typeof preferences.functional_cookies_enabled === 'boolean'
        ? preferences.functional_cookies_enabled
        : null,
    data_collection:
      typeof preferences.data_collection === 'boolean' ? preferences.data_collection : null,
    personalized_content:
      typeof preferences.personalized_content === 'boolean'
        ? preferences.personalized_content
        : null,
  })
}

export function usePreferencesSyncService() {
  const authStore = useAuthStore()
  const settingsStore = useSettingsStore()
  const toastStore = useToastStore()

  const { isAuthenticated, user } = storeToRefs(authStore)
  const currentUserId = computed(() => user.value?.id ?? null)
  const localSnapshot = computed(() => serializePreferences(settingsStore.exportPreferences()))

  function beginOperation(userId: string): {
    generation: number
    operation: AuthSessionOperation
  } {
    retrySaveOnReconnect = false
    isLoadingPreferences.value = false
    isSavingPreferences.value = false
    return {
      generation: ++operationGeneration,
      operation: createAuthSessionOperation(userId),
    }
  }

  function isOperationCurrent(
    userId: string,
    generation: number,
    operation: AuthSessionOperation
  ): boolean {
    return (
      generation === operationGeneration &&
      operation.isCurrent() &&
      isAuthenticated.value &&
      currentUserId.value === userId
    )
  }

  function resetSyncState() {
    operationGeneration += 1
    clearSyncTimer()
    loadedUserId = null
    initialLoad = undefined
    lastSyncedSnapshot = ''
    hasLoadedPreferences.value = false
    isLoadingPreferences.value = false
    isSavingPreferences.value = false
    retryPreferencesOnReconnect = false
    retrySaveOnReconnect = false
  }

  function markPreferencesLoaded(userId: string) {
    initialLoad = undefined
    loadedUserId = userId
    hasLoadedPreferences.value = true
    retryPreferencesOnReconnect = false
  }

  function schedulePreferencesPush() {
    clearSyncTimer()
    syncTimer = setTimeout(() => {
      syncTimer = null
      void pushPreferences()
    }, 500)
  }

  function acceptSavedPreferences(remotePreferences: UserPreferences, snapshot: string) {
    if (localSnapshot.value !== snapshot) {
      lastSyncedSnapshot = snapshot
      return
    }
    suspendRemoteSync = true
    settingsStore.applyPreferences(remotePreferences)
    lastSyncedSnapshot = serializePreferences(settingsStore.exportPreferences())
  }

  function finishSavingPreferences(
    userId: string,
    generation: number,
    operation: AuthSessionOperation,
    snapshot: string
  ) {
    if (generation !== operationGeneration) return

    suspendRemoteSync = false
    isSavingPreferences.value = false
    if (!isAuthenticated.value || currentUserId.value !== userId) return

    const sessionChanged = !operation.isCurrent()
    if (sessionChanged) lastSyncedSnapshot = ''
    if (
      localSnapshot.value !== lastSyncedSnapshot &&
      (localSnapshot.value !== snapshot || sessionChanged)
    ) {
      schedulePreferencesPush()
    }
  }

  function resumeInitialPreferencesLoad(
    userId: string,
    generation: number,
    operation: AuthSessionOperation
  ) {
    if (!hasLoadedPreferences.value && isOperationCurrent(userId, generation, operation)) {
      void loadPreferences({ force: true, silent: true })
    }
  }

  async function loadPreferences(options: { force?: boolean; silent?: boolean } = {}) {
    const { force = false, silent = false } = options
    const userId = currentUserId.value
    if (!isAuthenticated.value || !userId) {
      resetSyncState()
      return
    }

    if (!force && hasLoadedPreferences.value && loadedUserId === userId) {
      return
    }

    if (loadedUserId !== null && loadedUserId !== userId) resetSyncState()
    clearSyncTimer()
    const { generation, operation } = beginOperation(userId)
    if (!operation.isCurrent()) {
      operation.dispose()
      resetSyncState()
      return
    }
    retryPreferencesOnReconnect = false
    isLoadingPreferences.value = true
    const reconnectAtStart = reconnectGeneration
    const loadBaseline =
      initialLoad?.userId === userId
        ? initialLoad
        : {
            userId,
            baseline: { ...settingsStore.settings },
          }
    if (!hasLoadedPreferences.value) initialLoad = loadBaseline

    try {
      const remotePreferences = await preferencesService.get({ signal: operation.signal })
      if (!isOperationCurrent(userId, generation, operation)) return
      const localPreferences = settingsStore.exportPreferences()
      const localOverrides = getLocalChanges(
        settingsStore.exportPreferences(loadBaseline.baseline),
        localPreferences,
        preferenceKeys
      )
      if (settingsStore.settings.animationIntensity !== loadBaseline.baseline.animationIntensity) {
        localOverrides.enable_animations = settingsStore.settings.enableAnimations
      }
      if (
        (localOverrides.analytics_enabled === true ||
          localOverrides.performance_cookies_enabled === true) &&
        localPreferences.cookie_consent === true
      ) {
        localOverrides.cookie_consent = true
      }
      // Missing server keys must not acknowledge edits made during the request.
      const remoteSnapshot = settingsStore.resolvePreferences(
        remotePreferences,
        loadBaseline.baseline
      )
      suspendRemoteSync = true
      lastSyncedSnapshot = serializePreferences(remoteSnapshot)
      settingsStore.applyPreferences({ ...remoteSnapshot, ...localOverrides })
      markPreferencesLoaded(userId)
      if (localSnapshot.value !== lastSyncedSnapshot) schedulePreferencesPush()
    } catch (error) {
      if (isOperationCurrent(userId, generation, operation)) {
        retryPreferencesOnReconnect = !(
          error instanceof ApiError && [401, 403].includes(error.status)
        )
        if (retryPreferencesOnReconnect && !silent) {
          toastStore.error(i18n.global.t('settings.preferencesLoadFailed'))
        }
      }
    } finally {
      if (generation === operationGeneration) {
        suspendRemoteSync = false
        isLoadingPreferences.value = false
      }
      operation.dispose()
      if (
        retryPreferencesOnReconnect &&
        !hasLoadedPreferences.value &&
        reconnectGeneration !== reconnectAtStart &&
        isOperationCurrent(userId, generation, operation)
      ) {
        void loadPreferences({ force: true, silent: true })
      }
    }
  }

  async function pushPreferences() {
    const userId = currentUserId.value
    if (
      isSavingPreferences.value ||
      !isAuthenticated.value ||
      !userId ||
      loadedUserId !== userId ||
      !hasLoadedPreferences.value
    ) {
      return
    }

    const payload = settingsStore.exportPreferences()
    const snapshot = serializePreferences(payload)
    if (snapshot === lastSyncedSnapshot) {
      retrySaveOnReconnect = false
      return
    }

    clearSyncTimer()
    const { generation, operation } = beginOperation(userId)
    if (!operation.isCurrent()) {
      operation.dispose()
      return
    }
    isSavingPreferences.value = true
    const reconnectAtStart = reconnectGeneration

    try {
      const remotePreferences = await preferencesService.update(payload, {
        signal: operation.signal,
      })
      if (!isOperationCurrent(userId, generation, operation)) return
      acceptSavedPreferences(remotePreferences, snapshot)
    } catch (error) {
      if (!isOperationCurrent(userId, generation, operation)) return
      retrySaveOnReconnect =
        error instanceof ApiError &&
        (error.status === 0 ||
          error.status === 408 ||
          error.status === 429 ||
          (error.status >= 500 && error.status < 600))
      if (!(error instanceof ApiError && [401, 403].includes(error.status))) {
        toastStore.error(i18n.global.t('settings.preferencesSaveFailed'))
      }
      if (retrySaveOnReconnect && reconnectGeneration !== reconnectAtStart) {
        schedulePreferencesPush()
      }
    } finally {
      finishSavingPreferences(userId, generation, operation, snapshot)
      operation.dispose()
    }
  }

  async function replacePreferences(): Promise<boolean> {
    const userId = currentUserId.value
    if (!isAuthenticated.value || !userId) {
      return false
    }

    const payload = settingsStore.exportPreferences()
    const snapshot = serializePreferences(payload)
    clearSyncTimer()
    const { generation, operation } = beginOperation(userId)
    if (!operation.isCurrent()) {
      operation.dispose()
      return false
    }
    isSavingPreferences.value = true
    let shouldResumeInitialLoad = false

    try {
      const remotePreferences = await preferencesService.replace(payload, {
        signal: operation.signal,
      })
      if (!isOperationCurrent(userId, generation, operation)) return false
      acceptSavedPreferences(remotePreferences, snapshot)
      markPreferencesLoaded(userId)
      return true
    } catch (error) {
      if (!isOperationCurrent(userId, generation, operation)) return false
      if (!(error instanceof ApiError && [401, 403].includes(error.status))) {
        shouldResumeInitialLoad = true
        toastStore.error(i18n.global.t('settings.preferencesSaveFailed'))
      }
      throw error
    } finally {
      finishSavingPreferences(userId, generation, operation, snapshot)
      operation.dispose()
      if (shouldResumeInitialLoad) resumeInitialPreferencesLoad(userId, generation, operation)
    }
  }

  async function resetPreferences(): Promise<boolean> {
    const userId = currentUserId.value
    if (!isAuthenticated.value || !userId) {
      settingsStore.resetSettings()
      return true
    }

    let snapshot = localSnapshot.value
    const resetBaseline = { ...settingsStore.settings }
    clearSyncTimer()
    const { generation, operation } = beginOperation(userId)
    if (!operation.isCurrent()) {
      operation.dispose()
      return false
    }
    isSavingPreferences.value = true
    let shouldResumeInitialLoad = false

    try {
      await preferencesService.reset({ signal: operation.signal })
      if (!isOperationCurrent(userId, generation, operation)) return false
      const localSettings = settingsStore.settings
      const localOverrides = getLocalChanges(resetBaseline, localSettings)
      if (
        localOverrides.analyticsEnabled === true ||
        localOverrides.performanceCookiesEnabled === true
      ) {
        localOverrides.cookieConsent = localSettings.cookieConsent
      }
      if (localOverrides.animationIntensity !== undefined) {
        localOverrides.enableAnimations = localSettings.enableAnimations
      }
      suspendRemoteSync = true
      settingsStore.resetSettings()
      lastSyncedSnapshot = serializePreferences(settingsStore.exportPreferences())
      snapshot = lastSyncedSnapshot
      settingsStore.applySettings(localOverrides)
      markPreferencesLoaded(userId)
      return true
    } catch (error) {
      if (!isOperationCurrent(userId, generation, operation)) return false
      if (!(error instanceof ApiError && [401, 403].includes(error.status))) {
        shouldResumeInitialLoad = true
        toastStore.error(i18n.global.t('settings.preferencesSaveFailed'))
      }
      throw error
    } finally {
      finishSavingPreferences(userId, generation, operation, snapshot)
      operation.dispose()
      if (shouldResumeInitialLoad) resumeInitialPreferencesLoad(userId, generation, operation)
    }
  }

  if (!installed) {
    installed = true
    const sessionEpoch = ref(captureAuthSessionSnapshot().epoch)
    const unsubscribeSession = subscribeAuthSessionScope((session) => {
      sessionEpoch.value = session.epoch
    })
    onScopeDispose(unsubscribeSession)

    watch(
      [isAuthenticated, currentUserId, sessionEpoch],
      ([authenticated, userId]) => {
        if (!authenticated || !userId) {
          resetSyncState()
          return
        }

        if (loadedUserId !== userId || !hasLoadedPreferences.value) {
          void loadPreferences({ force: true, silent: true })
        }
      },
      { immediate: true }
    )

    watch(localSnapshot, (snapshot) => {
      if (suspendRemoteSync) return
      if (!isAuthenticated.value || !hasLoadedPreferences.value) return
      if (!currentUserId.value || loadedUserId !== currentUserId.value) return
      if (snapshot === lastSyncedSnapshot) return

      schedulePreferencesPush()
    })

    if (typeof window !== 'undefined') {
      const retryPreferencesAfterReconnect = () => {
        reconnectGeneration++
        if (
          !isAuthenticated.value ||
          !currentUserId.value ||
          isLoadingPreferences.value ||
          isSavingPreferences.value
        ) {
          return
        }

        if (retryPreferencesOnReconnect && !hasLoadedPreferences.value) {
          void loadPreferences({ force: true, silent: true })
        } else if (retrySaveOnReconnect) {
          void pushPreferences()
        }
      }

      window.addEventListener('online', retryPreferencesAfterReconnect)
      onScopeDispose(() => {
        window.removeEventListener('online', retryPreferencesAfterReconnect)
        resetSyncState()
        installed = false
      })
    } else {
      onScopeDispose(() => {
        resetSyncState()
        installed = false
      })
    }
  }

  return {
    hasLoadedPreferences,
    isLoadingPreferences,
    isSavingPreferences,
    loadPreferences,
    resetPreferences,
    pushPreferences,
    replacePreferences,
  }
}
