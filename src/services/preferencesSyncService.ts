import { computed, effectScope, ref, watch, type ComputedRef } from 'vue'
import { storeToRefs } from 'pinia'
import i18n from '@/i18n'
import { ApiError, preferencesService, type UserPreferences } from '@/api'
import { useAuthStore, useSettingsStore, useToastStore } from '@/stores'
import {
  captureAuthSessionSnapshot,
  createAuthSessionOperation,
  subscribeAuthSessionScope,
  type AuthSessionOperation,
} from './authSessionScope'

const isLoadingPreferences = ref(false)
const isSavingPreferences = ref(false)
const hasLoadedPreferences = ref(false)

let loadedUserId: string | null = null
let lastSyncedSnapshot = ''
let syncTimer: ReturnType<typeof setTimeout> | null = null
let suspendRemoteSync = false
let installed = false
const preferencesSyncScope = effectScope(true)
let currentUserIdRef: ComputedRef<string | null> | null = null
let localSnapshotRef: ComputedRef<string> | null = null
let stopAuthSessionScopeSubscription: (() => void) | null = null
let operationGeneration = 0
let activePreferencesPush: { snapshot: string; userId: string } | null = null
let queuedPreferencesPushUserId: string | null = null
let activePreferencesLoad: {
  generation: number
  baseline: UserPreferences
  changedKeys: Set<keyof UserPreferences>
} | null = null
let activePreferencesOperation: {
  generation: number
  operation: AuthSessionOperation
  userId: string
} | null = null
let sessionRecovery: {
  kind: 'load' | 'push' | 'reload'
  pushSnapshot?: string
  userId: string
} | null = null

function clearSyncTimer() {
  if (syncTimer === null) return
  clearTimeout(syncTimer)
  syncTimer = null
}

function schedulePreferencesSync(push: () => void) {
  clearSyncTimer()
  syncTimer = setTimeout(() => {
    syncTimer = null
    push()
  }, 500)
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
  const serviceRefs = preferencesSyncScope.run(() => {
    const currentUserId = (currentUserIdRef ??= computed(() => user.value?.id ?? null))
    const localSnapshot = (localSnapshotRef ??= computed(() =>
      serializePreferences(settingsStore.exportPreferences())
    ))
    return { currentUserId, localSnapshot }
  })
  if (!serviceRefs) throw new Error('Preferences sync scope is unavailable')
  const { currentUserId, localSnapshot } = serviceRefs

  function beginOperation(userId: string): {
    generation: number
    operation: AuthSessionOperation
  } {
    operationGeneration += 1
    sessionRecovery = null
    const previousOperation = activePreferencesOperation
    activePreferencesOperation = null
    activePreferencesLoad = null
    if (previousOperation) {
      isLoadingPreferences.value = false
      isSavingPreferences.value = false
    }
    previousOperation?.operation.abort()
    previousOperation?.operation.dispose()

    if (activePreferencesPush && activePreferencesPush.userId !== userId) {
      activePreferencesPush = null
    }
    if (queuedPreferencesPushUserId && queuedPreferencesPushUserId !== userId) {
      queuedPreferencesPushUserId = null
    }
    if (activePreferencesPush?.userId === userId) {
      activePreferencesPush = null
      queuedPreferencesPushUserId = null
    }

    const operation = createAuthSessionOperation(userId)
    activePreferencesOperation = {
      generation: operationGeneration,
      operation,
      userId,
    }

    return {
      generation: operationGeneration,
      operation,
    }
  }

  function clearActiveOperation(generation: number, operation: AuthSessionOperation) {
    if (
      activePreferencesOperation?.generation === generation &&
      activePreferencesOperation.operation === operation
    ) {
      activePreferencesOperation = null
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

  function finishSavingPreferences(
    userId: string,
    generation: number,
    operation: AuthSessionOperation,
    saved: boolean
  ) {
    if (!isOperationCurrent(userId, generation, operation)) return
    suspendRemoteSync = false
    isSavingPreferences.value = false
    const hasQueuedPush = queuedPreferencesPushUserId === userId
    if (hasQueuedPush) queuedPreferencesPushUserId = null
    if (hasQueuedPush || (saved && localSnapshot.value !== lastSyncedSnapshot)) {
      schedulePreferencesSync(() => void pushPreferences())
    }
  }

  function resetSyncState() {
    operationGeneration += 1
    sessionRecovery = null
    clearSyncTimer()
    const activeOperation = activePreferencesOperation
    activePreferencesOperation = null
    activePreferencesLoad = null
    activeOperation?.operation.abort()
    activeOperation?.operation.dispose()
    activePreferencesPush = null
    queuedPreferencesPushUserId = null
    loadedUserId = null
    lastSyncedSnapshot = ''
    hasLoadedPreferences.value = false
    isLoadingPreferences.value = false
    isSavingPreferences.value = false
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

    const { generation, operation } = beginOperation(userId)
    isLoadingPreferences.value = true
    if (!operation.isCurrent()) {
      clearActiveOperation(generation, operation)
      operation.dispose()
      resetSyncState()
      return
    }

    const preferencesBeforeLoad = settingsStore.exportPreferences()
    activePreferencesLoad = {
      generation,
      baseline: preferencesBeforeLoad,
      changedKeys: new Set(),
    }

    try {
      const remotePreferences = await preferencesService.get({ signal: operation.signal })
      if (!isOperationCurrent(userId, generation, operation)) return
      const currentPreferences = settingsStore.exportPreferences()
      const changedPreferences = Object.fromEntries(
        Object.entries(currentPreferences).filter(
          ([key, value]) =>
            value !== preferencesBeforeLoad[key as keyof UserPreferences] ||
            (activePreferencesLoad?.generation === generation &&
              activePreferencesLoad.changedKeys.has(key as keyof UserPreferences))
        )
      )
      suspendRemoteSync = true
      settingsStore.applyPreferences(remotePreferences)
      lastSyncedSnapshot = serializePreferences(settingsStore.exportPreferences())
      settingsStore.applyPreferences(changedPreferences)
      loadedUserId = userId
      hasLoadedPreferences.value = true
      if (localSnapshot.value !== lastSyncedSnapshot) {
        schedulePreferencesSync(() => void pushPreferences())
      }
    } catch (error) {
      if (
        isOperationCurrent(userId, generation, operation) &&
        !(error instanceof ApiError && [401, 403].includes(error.status)) &&
        !silent
      ) {
        toastStore.error(i18n.global.t('settings.preferencesLoadFailed'))
      }
    } finally {
      if (activePreferencesLoad?.generation === generation) {
        activePreferencesLoad = null
      }
      clearActiveOperation(generation, operation)
      if (isOperationCurrent(userId, generation, operation)) {
        suspendRemoteSync = false
        isLoadingPreferences.value = false
      }
      operation.dispose()
    }
  }

  async function pushPreferences() {
    const userId = currentUserId.value
    if (
      !isAuthenticated.value ||
      !userId ||
      loadedUserId !== userId ||
      !hasLoadedPreferences.value
    ) {
      return
    }

    if (activePreferencesOperation?.userId === userId && isSavingPreferences.value) {
      queuedPreferencesPushUserId = userId
      return
    }

    const payload = settingsStore.exportPreferences()
    const snapshot = serializePreferences(payload)
    if (snapshot === lastSyncedSnapshot) {
      return
    }

    const { generation, operation } = beginOperation(userId)
    isSavingPreferences.value = true
    if (!operation.isCurrent()) {
      clearActiveOperation(generation, operation)
      operation.dispose()
      isSavingPreferences.value = false
      return
    }
    const pushOperation = { snapshot, userId }
    activePreferencesPush = pushOperation
    clearSyncTimer()
    let saved = false

    try {
      const remotePreferences = await preferencesService.update(payload, {
        signal: operation.signal,
      })
      if (!isOperationCurrent(userId, generation, operation)) return
      if (localSnapshot.value === snapshot) {
        suspendRemoteSync = true
        settingsStore.applyPreferences(remotePreferences)
        lastSyncedSnapshot = serializePreferences(settingsStore.exportPreferences())
      } else {
        lastSyncedSnapshot = snapshot
      }
      saved = true
    } catch (error) {
      if (
        isOperationCurrent(userId, generation, operation) &&
        !(error instanceof ApiError && [401, 403].includes(error.status))
      ) {
        toastStore.error(i18n.global.t('settings.preferencesSaveFailed'))
      }
    } finally {
      if (activePreferencesPush === pushOperation) {
        activePreferencesPush = null
      }
      finishSavingPreferences(userId, generation, operation, saved)
      clearActiveOperation(generation, operation)
      operation.dispose()
    }
  }

  async function replacePreferences() {
    const userId = currentUserId.value
    if (
      !isAuthenticated.value ||
      !userId ||
      loadedUserId !== userId ||
      !hasLoadedPreferences.value
    ) {
      return
    }

    clearSyncTimer()
    const { generation, operation } = beginOperation(userId)
    isSavingPreferences.value = true
    if (!operation.isCurrent()) {
      clearActiveOperation(generation, operation)
      operation.dispose()
      isSavingPreferences.value = false
      return
    }
    const payload = settingsStore.exportPreferences()
    const snapshot = serializePreferences(payload)
    let saved = false

    try {
      const remotePreferences = await preferencesService.replace(payload, {
        signal: operation.signal,
      })
      if (!isOperationCurrent(userId, generation, operation)) return
      if (localSnapshot.value === snapshot) {
        suspendRemoteSync = true
        settingsStore.applyPreferences(remotePreferences)
        lastSyncedSnapshot = serializePreferences(settingsStore.exportPreferences())
      } else {
        lastSyncedSnapshot = snapshot
      }
      saved = true
    } catch (error) {
      if (!isOperationCurrent(userId, generation, operation)) return
      if (!(error instanceof ApiError && [401, 403].includes(error.status))) {
        toastStore.error(i18n.global.t('settings.preferencesSaveFailed'))
      }
      throw error
    } finally {
      clearActiveOperation(generation, operation)
      finishSavingPreferences(userId, generation, operation, saved)
      operation.dispose()
    }
  }

  async function resetPreferences() {
    const userId = currentUserId.value
    if (!isAuthenticated.value || !userId) {
      settingsStore.resetSettings()
      return
    }

    clearSyncTimer()
    const { generation, operation } = beginOperation(userId)
    isSavingPreferences.value = true
    if (!operation.isCurrent()) {
      clearActiveOperation(generation, operation)
      operation.dispose()
      isSavingPreferences.value = false
      return
    }
    const preferencesBeforeReset = settingsStore.exportPreferences()
    let saved = false

    try {
      await preferencesService.reset({ signal: operation.signal })
      if (!isOperationCurrent(userId, generation, operation)) return
      const currentPreferences = settingsStore.exportPreferences()
      const changedPreferences = Object.fromEntries(
        Object.entries(currentPreferences).filter(
          ([key, value]) => value !== preferencesBeforeReset[key]
        )
      )
      if (
        Object.hasOwn(changedPreferences, 'analytics_enabled') ||
        Object.hasOwn(changedPreferences, 'performance_cookies_enabled')
      ) {
        changedPreferences['cookie_consent'] = currentPreferences.cookie_consent
      }
      suspendRemoteSync = true
      settingsStore.resetSettings()
      lastSyncedSnapshot = serializePreferences(settingsStore.exportPreferences())
      settingsStore.applyPreferences(changedPreferences)
      loadedUserId = userId
      hasLoadedPreferences.value = true
      saved = true
    } catch (error) {
      if (!isOperationCurrent(userId, generation, operation)) return
      if (!(error instanceof ApiError && [401, 403].includes(error.status))) {
        toastStore.error(i18n.global.t('settings.preferencesSaveFailed'))
      }
      throw error
    } finally {
      clearActiveOperation(generation, operation)
      finishSavingPreferences(userId, generation, operation, saved)
      operation.dispose()
    }
  }

  if (!installed) {
    installed = true
    preferencesSyncScope.run(() => {
      const sessionEpoch = ref(captureAuthSessionSnapshot().epoch)
      stopAuthSessionScopeSubscription = subscribeAuthSessionScope((snapshot) => {
        sessionEpoch.value = snapshot.epoch
        const interruptedOperation = activePreferencesOperation
        if (!interruptedOperation || interruptedOperation.operation.isCurrent()) {
          if (sessionRecovery && sessionRecovery.userId !== snapshot.principalId) {
            sessionRecovery = null
          }
          return
        }

        const samePrincipal = snapshot.principalId === interruptedOperation.userId
        const interruptedLoad =
          activePreferencesLoad?.generation === interruptedOperation.generation
        const interruptedPush =
          activePreferencesPush?.userId === interruptedOperation.userId
            ? activePreferencesPush
            : null
        sessionRecovery = samePrincipal
          ? {
              kind: interruptedLoad ? 'load' : interruptedPush ? 'push' : 'reload',
              ...(interruptedPush ? { pushSnapshot: interruptedPush.snapshot } : {}),
              userId: interruptedOperation.userId,
            }
          : null

        operationGeneration += 1
        interruptedOperation.operation.dispose()
        activePreferencesOperation = null
        activePreferencesLoad = null
        activePreferencesPush = null
        queuedPreferencesPushUserId = null
        suspendRemoteSync = false
        isLoadingPreferences.value = false
        isSavingPreferences.value = false
      })

      watch(
        [isAuthenticated, currentUserId, sessionEpoch],
        ([authenticated, userId]) => {
          const recovery = sessionRecovery
          sessionRecovery = null
          if (!authenticated || !userId) {
            resetSyncState()
            return
          }

          if (loadedUserId !== userId || !hasLoadedPreferences.value) {
            void loadPreferences({ force: true, silent: true })
          } else if (recovery?.userId === userId) {
            if (recovery.kind === 'load') {
              void loadPreferences({ force: true, silent: true })
            } else if (recovery.kind === 'reload') {
              hasLoadedPreferences.value = false
              void loadPreferences({ force: true, silent: true })
            } else if (
              localSnapshot.value !== lastSyncedSnapshot ||
              localSnapshot.value !== recovery.pushSnapshot
            ) {
              schedulePreferencesSync(() => void pushPreferences())
            }
          }
        },
        { immediate: true }
      )

      watch(localSnapshot, (snapshot) => {
        if (suspendRemoteSync) return
        if (activePreferencesLoad) {
          const currentPreferences = settingsStore.exportPreferences()
          for (const key of Object.keys(currentPreferences) as (keyof UserPreferences)[]) {
            if (currentPreferences[key] !== activePreferencesLoad.baseline[key]) {
              activePreferencesLoad.changedKeys.add(key)
            }
          }
        }
        if (!isAuthenticated.value || !hasLoadedPreferences.value) return
        if (!currentUserId.value || loadedUserId !== currentUserId.value) return
        if (
          snapshot === lastSyncedSnapshot &&
          activePreferencesPush?.userId !== currentUserId.value
        ) {
          clearSyncTimer()
          return
        }

        schedulePreferencesSync(() => void pushPreferences())
      })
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

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    stopAuthSessionScopeSubscription?.()
    stopAuthSessionScopeSubscription = null
    preferencesSyncScope.stop()
  })
}
