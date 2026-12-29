import { computed, nextTick, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import i18n from '@/i18n'
import { ApiError, preferencesService, type UserPreferences } from '@/api'
import { useAuthStore, useSettingsStore, useToastStore } from '@/stores'
import type { Settings } from '@/stores/settings'
import {
  createAuthSessionOperation,
  isAuthSessionSnapshotCurrent,
  type AuthSessionOperation,
  type AuthSessionSnapshot,
} from './authSessionScope'

const isLoadingPreferences = ref(false)
const isSavingPreferences = ref(false)
const hasLoadedPreferences = ref(false)

interface LoadBaseline {
  settings: Settings
  hadPendingPush: boolean
  editedKeys: Set<string>
}

let loadedUserId: string | null = null
let pendingLoad: { session: AuthSessionSnapshot; baseline: LoadBaseline } | undefined
let lastSyncedSnapshot = ''
let deniedSnapshot: string | undefined
let syncTimer: ReturnType<typeof setTimeout> | null = null
let installed = false
let operationGeneration = 0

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
    pendingLoad = undefined
    deniedSnapshot = undefined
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
    pendingLoad = undefined
    loadedUserId = null
    lastSyncedSnapshot = ''
    deniedSnapshot = undefined
    hasLoadedPreferences.value = false
    isLoadingPreferences.value = false
    isSavingPreferences.value = false
  }

  function schedulePreferencesPush() {
    clearSyncTimer()
    syncTimer = setTimeout(() => {
      syncTimer = null
      void pushPreferences()
    }, 500)
  }

  function suppressDeniedPush(error: unknown): boolean {
    if (!(error instanceof ApiError && [401, 403].includes(error.status))) return false

    // The watcher for an edit made just before the rejection may still be queued.
    clearSyncTimer()
    deniedSnapshot = localSnapshot.value
    const generation = operationGeneration
    void nextTick(() => {
      if (generation === operationGeneration) deniedSnapshot = undefined
    })
    return true
  }

  function acceptSavedPreferences(remotePreferences: UserPreferences, snapshot: string) {
    if (localSnapshot.value !== snapshot) {
      lastSyncedSnapshot = snapshot
      return
    }
    settingsStore.applyPreferences(remotePreferences)
    lastSyncedSnapshot = serializePreferences(settingsStore.exportPreferences())
  }

  function finishSavingPreferences(
    userId: string,
    generation: number,
    operation: AuthSessionOperation,
    snapshot: string | undefined
  ) {
    if (generation !== operationGeneration) return

    isSavingPreferences.value = false
    if (!isAuthenticated.value || currentUserId.value !== userId || deniedSnapshot !== undefined) {
      return
    }

    const sessionChanged = !operation.isCurrent()
    if (sessionChanged) lastSyncedSnapshot = ''
    if (
      localSnapshot.value !== lastSyncedSnapshot &&
      (localSnapshot.value !== snapshot || sessionChanged)
    ) {
      schedulePreferencesPush()
    }
  }

  function getLocalOverrides(
    baseline: Settings,
    editedKeys?: ReadonlySet<string>
  ): UserPreferences {
    const earlierPreferences = settingsStore.exportPreferences(baseline)
    const localPreferences = settingsStore.exportPreferences()
    const overrides: UserPreferences = {}
    for (const key of Object.keys(localPreferences)) {
      if (editedKeys?.has(key) || !Object.is(localPreferences[key], earlierPreferences[key])) {
        overrides[key] = localPreferences[key]
      }
    }
    if (settingsStore.settings.animationIntensity !== baseline.animationIntensity) {
      overrides.enable_animations = settingsStore.settings.enableAnimations
    }
    if (overrides.analytics_enabled === true || overrides.performance_cookies_enabled === true) {
      overrides.cookie_consent = settingsStore.settings.cookieConsent
    }
    return overrides
  }

  function applySyncedPreferences(
    userId: string,
    remotePreferences: UserPreferences,
    baseline: Settings,
    editedKeys?: ReadonlySet<string>
  ) {
    const overrides = getLocalOverrides(baseline, editedKeys)
    lastSyncedSnapshot = serializePreferences(
      settingsStore.previewPreferences(remotePreferences, baseline)
    )
    settingsStore.applyPreferences({ ...remotePreferences, ...overrides })
    loadedUserId = userId
    hasLoadedPreferences.value = true
  }

  async function loadPreferences(options: { force?: boolean; silent?: boolean } = {}) {
    const { force = false, silent = false } = options
    const userId = currentUserId.value
    if (!isAuthenticated.value || !userId) {
      resetSyncState()
      return
    }

    if (loadedUserId !== null && loadedUserId !== userId) resetSyncState()
    if (!force && hasLoadedPreferences.value) return

    const baseline =
      pendingLoad && isAuthSessionSnapshotCurrent(pendingLoad.session)
        ? pendingLoad.baseline
        : {
            settings: { ...settingsStore.settings },
            hadPendingPush: syncTimer !== null,
            editedKeys: new Set<string>(),
          }
    clearSyncTimer()
    const { generation, operation } = beginOperation(userId)
    if (!operation.isCurrent()) {
      operation.dispose()
      resetSyncState()
      return
    }
    pendingLoad = { session: operation.snapshot, baseline }
    isLoadingPreferences.value = true
    let shouldPush = false

    try {
      const remotePreferences = await preferencesService.get({ signal: operation.signal })
      if (!isOperationCurrent(userId, generation, operation)) return
      pendingLoad = undefined
      applySyncedPreferences(userId, remotePreferences, baseline.settings, baseline.editedKeys)
      shouldPush = localSnapshot.value !== lastSyncedSnapshot
    } catch (error) {
      if (!isOperationCurrent(userId, generation, operation)) return
      if (suppressDeniedPush(error)) return
      shouldPush =
        localSnapshot.value !== lastSyncedSnapshot &&
        (baseline.hadPendingPush ||
          localSnapshot.value !==
            serializePreferences(settingsStore.exportPreferences(baseline.settings)))
      if (!silent) {
        toastStore.error(i18n.global.t('settings.preferencesLoadFailed'))
      }
    } finally {
      if (generation === operationGeneration) {
        // Keep the original baseline across initial read failures, including edits between retries.
        if (hasLoadedPreferences.value || !operation.isCurrent()) pendingLoad = undefined
        isLoadingPreferences.value = false
        if (shouldPush && loadedUserId === userId && operation.isCurrent()) {
          schedulePreferencesPush()
        }
      }
      operation.dispose()
    }
  }

  async function pushPreferences() {
    const userId = currentUserId.value
    if (
      isLoadingPreferences.value ||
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
      return
    }

    clearSyncTimer()
    const { generation, operation } = beginOperation(userId)
    if (!operation.isCurrent()) {
      operation.dispose()
      return
    }
    isSavingPreferences.value = true

    try {
      const remotePreferences = await preferencesService.update(payload, {
        signal: operation.signal,
      })
      if (!isOperationCurrent(userId, generation, operation)) return
      acceptSavedPreferences(remotePreferences, snapshot)
    } catch (error) {
      if (isOperationCurrent(userId, generation, operation) && !suppressDeniedPush(error)) {
        toastStore.error(i18n.global.t('settings.preferencesSaveFailed'))
      }
    } finally {
      finishSavingPreferences(userId, generation, operation, snapshot)
      operation.dispose()
    }
  }

  async function replacePreferences(): Promise<boolean> {
    const userId = currentUserId.value
    if (
      !isAuthenticated.value ||
      !userId ||
      loadedUserId !== userId ||
      !hasLoadedPreferences.value
    ) {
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

    try {
      const remotePreferences = await preferencesService.replace(payload, {
        signal: operation.signal,
      })
      if (!isOperationCurrent(userId, generation, operation)) return false
      acceptSavedPreferences(remotePreferences, snapshot)
      return true
    } catch (error) {
      if (!isOperationCurrent(userId, generation, operation)) return false
      if (!suppressDeniedPush(error)) {
        toastStore.error(i18n.global.t('settings.preferencesSaveFailed'))
      }
      throw error
    } finally {
      finishSavingPreferences(userId, generation, operation, snapshot)
      operation.dispose()
    }
  }

  async function resetPreferences(): Promise<boolean> {
    const userId = currentUserId.value
    if (!isAuthenticated.value || !userId) {
      settingsStore.applyPreferences(settingsStore.defaultPreferences())
      return true
    }

    if (!hasLoadedPreferences.value || loadedUserId !== userId) return false

    const baseline = { ...settingsStore.settings }
    // Preserve a previously queued save if the reset fails before it can replace it.
    const snapshot = syncTimer !== null ? undefined : localSnapshot.value
    clearSyncTimer()
    const { generation, operation } = beginOperation(userId)
    if (!operation.isCurrent()) {
      operation.dispose()
      return false
    }
    isSavingPreferences.value = true

    try {
      await preferencesService.reset({ signal: operation.signal })
      if (!isOperationCurrent(userId, generation, operation)) return false
      applySyncedPreferences(userId, settingsStore.defaultPreferences(), baseline)
      return true
    } catch (error) {
      if (!isOperationCurrent(userId, generation, operation)) return false
      if (!suppressDeniedPush(error)) {
        toastStore.error(i18n.global.t('settings.preferencesSaveFailed'))
      }
      throw error
    } finally {
      finishSavingPreferences(userId, generation, operation, snapshot)
      operation.dispose()
    }
  }

  if (!installed) {
    installed = true

    watch(
      [isAuthenticated, currentUserId],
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

    watch(
      () => settingsStore.exportPreferences(),
      (preferences, previous) => {
        if (!pendingLoad || !isAuthSessionSnapshotCurrent(pendingLoad.session)) return
        for (const key of Object.keys(preferences)) {
          if (!Object.is(preferences[key], previous[key])) pendingLoad.baseline.editedKeys.add(key)
        }
      },
      { flush: 'sync' }
    )

    watch(localSnapshot, (snapshot) => {
      if (isSavingPreferences.value || isLoadingPreferences.value) return
      if (!isAuthenticated.value || !hasLoadedPreferences.value) return
      if (!currentUserId.value || loadedUserId !== currentUserId.value) return
      if (snapshot === lastSyncedSnapshot || snapshot === deniedSnapshot) return

      schedulePreferencesPush()
    })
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
