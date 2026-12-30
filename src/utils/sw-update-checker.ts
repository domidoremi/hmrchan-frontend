/**
 * Service Worker update coordination and activation flow.
 *
 * Goals:
 * - only one visible tab owns update prompts and auto-refresh
 * - protected routes/forms never hard refresh automatically
 * - public reading pages can activate and refresh after an idle window
 */

import { watch, type WatchStopHandle } from 'vue'
import type { Pinia } from 'pinia'
import type { Router } from 'vue-router'
import appRouter from '@/router'
import i18n from '@/i18n'
import { useSettingsStore, useToastStore } from '@/stores'
import type { AppUpdateStrategy } from '@/stores/settings'
import { AppUpdateCoordinator, type AppUpdateCoordinatorMessage } from './app-update/coordinator'
import {
  APP_UPDATE_IDLE_WINDOW_MS,
  createAppUpdatePolicySnapshot,
  isEditableElement,
  type AppUpdateMode,
  type AppUpdatePolicySnapshot,
} from './app-update/policy'
import {
  getActiveUpdateBlockerIds,
  hasActiveUpdateBlockers,
  subscribeToUpdateBlockers,
} from './app-update/updateBlockers'
import { reportClientError, reportClientEvent } from './clientReporter'
import { onSWUpdate } from './cache/swRegister'

const SW_UPDATE_DEBUG = import.meta.env.DEV || import.meta.env['VITE_ENABLE_DEBUG'] === 'true'
const REGISTRATION_LOOKUP_TIMEOUT_MS = 5_000
const UPDATE_CHECK_TIMEOUT_MS = 30_000
const pendingWorkerWaits = new Set<() => void>()

let isInitialized = false
let isChecking = false
let readyToCheck = false
let installationCheckPending = false
let installationCleanup: (() => void) | null = null
let checkIntervalId: ReturnType<typeof setInterval> | null = null
let visibilityHandler: (() => void) | null = null
let controllerChangeHandler: (() => void) | null = null
let interactionCleanup: (() => void) | null = null
let blockerCleanup: (() => void) | null = null
let routeWatchStop: WatchStopHandle | null = null
let strategyWatchStop: WatchStopHandle | null = null
let coordinator: AppUpdateCoordinator | null = null
let initToken = 0

let toastStore: ReturnType<typeof useToastStore> | null = null
let settingsStore: ReturnType<typeof useSettingsStore> | null = null
let routerRef: Pick<Router, 'currentRoute'> = appRouter

let lastInteractionAt = Date.now()
let lastKnownWaitingScriptUrl: string | null = null
let pendingActivation: { worker: ServiceWorker; mode: 'auto' | 'manual' } | null = null
let activatedScriptUrlPendingReload: string | null = null
let autoReloadTimerId: number | null = null
let updatePrompt: UpdatePrompt | null = null
let lastPromptDowngradeKey: string | null = null
let lastAutoReloadBlockedKey: string | null = null
let showToastEnabled = true

interface UpdatePrompt {
  id: string
  worker: ServiceWorker
}

export interface SwUpdateOptions {
  checkInterval?: number
  autoRefresh?: boolean
  showToast?: boolean
  router?: Pick<Router, 'currentRoute'>
  pinia?: Pinia
}

let reloadPageImpl = () => {
  window.location.reload()
}

export function reloadPageForSwActivation(): void {
  reloadPageImpl()
}

export function setReloadPageForSwActivationForTest(fn: (() => void) | null): void {
  reloadPageImpl =
    fn ||
    (() => {
      window.location.reload()
    })
}

function currentRouter(): Pick<Router, 'currentRoute'> {
  return routerRef
}

function currentToastStore(): ReturnType<typeof useToastStore> | null {
  return toastStore
}

function currentSettingsStore(): ReturnType<typeof useSettingsStore> | null {
  return settingsStore
}

function currentStrategy(): AppUpdateStrategy {
  return currentSettingsStore()?.settings.appUpdateStrategy ?? 'public-idle-refresh'
}

function currentRouteMode(): AppUpdateMode | undefined {
  return currentRouter().currentRoute.value.meta.appUpdateMode
}

function millisecondsSinceLastInteraction(now = Date.now()): number {
  return Math.max(0, now - lastInteractionAt)
}

function createPolicySnapshot(): AppUpdatePolicySnapshot {
  const activeElement = typeof document !== 'undefined' ? document.activeElement : null
  return createAppUpdatePolicySnapshot({
    routeMode: currentRouteMode(),
    strategy: currentStrategy(),
    documentVisible: typeof document !== 'undefined' && document.visibilityState === 'visible',
    documentFocused: typeof document !== 'undefined' && document.hasFocus(),
    hasEditableFocus: isEditableElement(activeElement),
    hasActiveBlockers: hasActiveUpdateBlockers(),
    blockerIds: getActiveUpdateBlockerIds(),
    millisecondsSinceLastInteraction: millisecondsSinceLastInteraction(),
  })
}

function logDebug(message: string, extra?: unknown): void {
  if (!SW_UPDATE_DEBUG) return
  if (extra === undefined) {
    console.log(`[SW Update] ${message}`)
    return
  }
  console.log(`[SW Update] ${message}`, extra)
}

function dismissUpdateToast(): void {
  if (!updatePrompt) return
  currentToastStore()?.removeToast(updatePrompt.id)
  updatePrompt = null
}

function clearAutoReloadTimer(): void {
  if (!autoReloadTimerId) return
  clearTimeout(autoReloadTimerId)
  autoReloadTimerId = null
}

function resetActivationState(): void {
  pendingActivation = null
  activatedScriptUrlPendingReload = null
  clearAutoReloadTimer()
}

function clearUpdateUiState(): void {
  dismissUpdateToast()
  clearAutoReloadTimer()
  activatedScriptUrlPendingReload = null
}

function updateNowLabel(): string {
  return String(i18n.global.t('appUpdate.updateNow'))
}

function updateTitle(): string {
  return String(i18n.global.t('appUpdate.title'))
}

function showAvailableToast(worker: ServiceWorker): void {
  const store = currentToastStore()
  if (!store || updatePrompt?.worker === worker) return
  dismissUpdateToast()

  const prompt: UpdatePrompt = {
    worker,
    id: store.info(String(i18n.global.t('appUpdate.availableMessage')), 0, {
      title: updateTitle(),
      action: {
        label: updateNowLabel(),
        onClick: () => handleManualUpdateAction(prompt),
      },
    }),
  }
  updatePrompt = prompt
}

function showActivatedNextNavigationToast(): void {
  currentToastStore()?.success(String(i18n.global.t('appUpdate.activatedNextNavigation')), 5000, {
    title: updateTitle(),
  })
}

function showAutoRefreshBlockedToast(): void {
  currentToastStore()?.info(String(i18n.global.t('appUpdate.autoRefreshBlocked')), 6000, {
    title: updateTitle(),
  })
}

function reportPromptDowngrade(scriptUrl: string, snapshot: AppUpdatePolicySnapshot): void {
  if (
    snapshot.reason === 'route-prompt' ||
    snapshot.reason === 'strategy-prompt-only' ||
    snapshot.reason === 'document-hidden'
  ) {
    return
  }

  const eventKey = `${scriptUrl}:${snapshot.reason}:${snapshot.blockerIds.join(',')}`
  if (lastPromptDowngradeKey === eventKey) return
  lastPromptDowngradeKey = eventKey

  reportClientEvent('sw.update.prompt_downgraded', {
    scriptUrl,
    strategy: snapshot.strategy,
    routeMode: snapshot.routeMode,
    reason: snapshot.reason,
    blockerIds: snapshot.blockerIds,
  })
}

function reportAutoReloadBlocked(scriptUrl: string, snapshot: AppUpdatePolicySnapshot): void {
  const eventKey = `${scriptUrl}:${snapshot.reason}:${snapshot.blockerIds.join(',')}`
  if (lastAutoReloadBlockedKey === eventKey) return
  lastAutoReloadBlockedKey = eventKey

  reportClientEvent('sw.update.auto_reload_blocked', {
    scriptUrl,
    strategy: snapshot.strategy,
    routeMode: snapshot.routeMode,
    reason: snapshot.reason,
    blockerIds: snapshot.blockerIds,
    millisecondsSinceLastInteraction: snapshot.millisecondsSinceLastInteraction,
  })
}

function handleLeaderStateChange(isLeader: boolean): void {
  if (isLeader) {
    reportClientEvent('sw.update.leader_acquired', {
      tabId: coordinator?.tabId,
    })
    void maybeHandleWaitingWorker('leader-acquired')
    if (activatedScriptUrlPendingReload) {
      refreshAutoReloadPlan()
    }
    return
  }

  reportClientEvent('sw.update.leader_lost', {
    tabId: coordinator?.tabId,
  })
  clearUpdateUiState()
}

function handleCoordinatorMessage(message: AppUpdateCoordinatorMessage): void {
  switch (message.type) {
    case 'update-available':
      lastKnownWaitingScriptUrl = message.scriptUrl
      if (coordinator?.isLeader()) {
        void maybeHandleWaitingWorker('peer-update-available')
      }
      break

    case 'activation-start':
      lastKnownWaitingScriptUrl = message.scriptUrl
      clearUpdateUiState()
      resetActivationState()
      break

    case 'activation-complete':
      lastKnownWaitingScriptUrl = null
      pendingActivation = null
      dismissUpdateToast()
      break

    case 'toast-release':
      if (coordinator?.isLeader()) {
        void maybeHandleWaitingWorker(`toast-release:${message.reason}`)
      }
      break

    case 'leader-heartbeat':
      break
  }
}

function attachInteractionTracking(): void {
  const markInteraction = () => {
    lastInteractionAt = Date.now()
    if (activatedScriptUrlPendingReload) {
      refreshAutoReloadPlan()
    }
  }
  const handleFocusChange = () => {
    if (activatedScriptUrlPendingReload) {
      refreshAutoReloadPlan()
    }
    if (lastKnownWaitingScriptUrl && coordinator?.isLeader()) {
      void maybeHandleWaitingWorker('focus-change')
    }
  }

  const interactionEvents: Array<keyof DocumentEventMap> = [
    'pointerdown',
    'keydown',
    'touchstart',
    'input',
  ]

  interactionEvents.forEach((eventName) => {
    document.addEventListener(eventName, markInteraction, {
      capture: true,
      passive: eventName !== 'keydown' && eventName !== 'input',
    })
  })
  document.addEventListener('focusin', handleFocusChange, true)
  document.addEventListener('focusout', handleFocusChange, true)
  window.addEventListener('focus', handleFocusChange)
  window.addEventListener('blur', handleFocusChange)

  interactionCleanup = () => {
    interactionEvents.forEach((eventName) => {
      document.removeEventListener(eventName, markInteraction, true)
    })
    document.removeEventListener('focusin', handleFocusChange, true)
    document.removeEventListener('focusout', handleFocusChange, true)
    window.removeEventListener('focus', handleFocusChange)
    window.removeEventListener('blur', handleFocusChange)
  }
}

function isInvalidStateError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'InvalidStateError'
}

function activateWaitingWorker(
  worker: ServiceWorker,
  mode: 'auto' | 'manual',
  snapshot: AppUpdatePolicySnapshot
): void {
  if (!coordinator?.isLeader() || pendingActivation?.worker === worker) return

  const scriptUrl = worker.scriptURL || lastKnownWaitingScriptUrl || 'waiting'
  // A failed send must leave the current prompt available for another attempt.
  worker.postMessage({ type: 'SKIP_WAITING' })

  lastKnownWaitingScriptUrl = scriptUrl
  pendingActivation = { worker, mode }
  lastPromptDowngradeKey = null
  lastAutoReloadBlockedKey = null
  // Keep the worker identity until controllerchange confirms its activation.
  // ToastContainer can close a successful action before that confirmation.
  if (mode === 'auto') dismissUpdateToast()
  clearAutoReloadTimer()

  coordinator.publish({
    type: 'activation-start',
    senderTabId: coordinator.tabId,
    timestamp: Date.now(),
    scriptUrl,
    mode,
  })

  reportClientEvent(
    mode === 'auto' ? 'sw.update.waiting_auto_activated' : 'sw.update.waiting_manual_activated',
    {
      scriptUrl,
      strategy: snapshot.strategy,
      routeMode: snapshot.routeMode,
      reason: snapshot.reason,
      blockerIds: snapshot.blockerIds,
    }
  )
}

function handlePromptState(
  worker: ServiceWorker,
  snapshot: AppUpdatePolicySnapshot,
  showToast: boolean
): void {
  if (!coordinator?.isLeader()) {
    dismissUpdateToast()
    return
  }

  reportPromptDowngrade(worker.scriptURL || 'waiting', snapshot)
  if (showToast) {
    showAvailableToast(worker)
  }
}

function scheduleAutoReload(delayMs: number): void {
  clearAutoReloadTimer()
  autoReloadTimerId = window.setTimeout(() => {
    autoReloadTimerId = null
    refreshAutoReloadPlan()
  }, delayMs)
}

function refreshAutoReloadPlan(): void {
  if (!activatedScriptUrlPendingReload) return
  if (!coordinator?.isLeader()) {
    clearUpdateUiState()
    return
  }

  const scriptUrl = activatedScriptUrlPendingReload
  const snapshot = createPolicySnapshot()

  if (!snapshot.shouldAutoActivate) {
    reportAutoReloadBlocked(scriptUrl, snapshot)
    activatedScriptUrlPendingReload = null
    clearAutoReloadTimer()
    showAutoRefreshBlockedToast()
    return
  }

  if (snapshot.canAutoReload) {
    activatedScriptUrlPendingReload = null
    clearAutoReloadTimer()
    reportClientEvent('sw.update.auto_reload_executed', {
      scriptUrl,
      strategy: snapshot.strategy,
      routeMode: snapshot.routeMode,
      millisecondsSinceLastInteraction: snapshot.millisecondsSinceLastInteraction,
    })
    reloadPageForSwActivation()
    return
  }

  const remainingDelayMs = Math.max(
    APP_UPDATE_IDLE_WINDOW_MS - snapshot.millisecondsSinceLastInteraction,
    0
  )
  scheduleAutoReload(remainingDelayMs)
}

function handleActivatedWorker(scriptUrl: string, mode: 'auto' | 'manual'): void {
  if (!coordinator?.isLeader()) {
    clearUpdateUiState()
    return
  }

  const snapshot = createPolicySnapshot()
  if (snapshot.shouldAutoActivate) {
    activatedScriptUrlPendingReload = scriptUrl
    refreshAutoReloadPlan()
    return
  }

  activatedScriptUrlPendingReload = null
  clearAutoReloadTimer()

  if (mode === 'manual') {
    showActivatedNextNavigationToast()
    return
  }

  reportAutoReloadBlocked(scriptUrl, snapshot)
  showAutoRefreshBlockedToast()
}

function reportUpdateCheckFailure(error: unknown): void {
  if (SW_UPDATE_DEBUG) {
    console.error('[SW Update] Check failed:', error)
  }
  reportClientError('sw.update.check_failed', error)
}

async function waitForWorker<T>(request: Promise<T>, timeoutMs: number): Promise<T | undefined> {
  const deadline = Promise.withResolvers<undefined>()
  const timer = window.setTimeout(() => {
    deadline.reject(new DOMException('Service worker request timed out', 'TimeoutError'))
  }, timeoutMs)
  const cancel = () => {
    window.clearTimeout(timer)
    deadline.resolve(undefined)
  }
  pendingWorkerWaits.add(cancel)
  try {
    return await Promise.race([request, deadline.promise])
  } finally {
    pendingWorkerWaits.delete(cancel)
    cancel()
  }
}

function lookupRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  return waitForWorker(navigator.serviceWorker.getRegistration(), REGISTRATION_LOOKUP_TIMEOUT_MS)
}

async function checkForUpdates(showToast: boolean): Promise<void> {
  if (!readyToCheck || isChecking || !('serviceWorker' in navigator)) return
  isChecking = true
  const token = initToken
  const checkInstalledWorker = installationCheckPending
  installationCheckPending = false

  try {
    const registration = await lookupRegistration()
    if (token !== initToken) return
    if (
      !registration ||
      (!registration.active && !registration.installing && !registration.waiting)
    ) {
      dismissUpdateToast()
      if (!pendingActivation) lastKnownWaitingScriptUrl = null
      return
    }

    if (!checkInstalledWorker) {
      try {
        await waitForWorker(registration.update(), UPDATE_CHECK_TIMEOUT_MS)
      } catch (error) {
        if (token !== initToken) return
        if (isInvalidStateError(error)) {
          logDebug('Update already in progress')
          if (!registration.waiting) return
        } else {
          if (!registration.waiting) throw error
          reportUpdateCheckFailure(error)
        }
      }
    }
    if (token !== initToken) return
    if (!registration.waiting) {
      dismissUpdateToast()
      if (!pendingActivation) {
        lastKnownWaitingScriptUrl = null
      }
      return
    }
    if (pendingActivation?.worker === registration.waiting) return

    const scriptUrl = registration.waiting.scriptURL || 'waiting'
    const isFirstSeen = lastKnownWaitingScriptUrl !== scriptUrl
    lastKnownWaitingScriptUrl = scriptUrl

    if (coordinator?.isLeader()) {
      if (isFirstSeen) {
        coordinator.publish({
          type: 'update-available',
          senderTabId: coordinator.tabId,
          timestamp: Date.now(),
          scriptUrl,
        })
        reportClientEvent('sw.update.available', {
          scriptUrl,
          strategy: currentStrategy(),
          routeMode: currentRouteMode() ?? 'auto',
        })
      }

      const snapshot = createPolicySnapshot()
      if (snapshot.shouldAutoActivate) {
        activateWaitingWorker(registration.waiting, 'auto', snapshot)
      } else {
        handlePromptState(registration.waiting, snapshot, showToast)
      }
    }
  } catch (error) {
    if (token !== initToken) return
    reportUpdateCheckFailure(error)
  } finally {
    if (token === initToken) {
      isChecking = false
      if (installationCheckPending) void checkForUpdates(showToastEnabled)
    }
  }
}

async function maybeHandleWaitingWorker(reason: string): Promise<void> {
  if (!coordinator?.isLeader()) return
  logDebug(`Re-evaluating waiting worker (${reason})`)
  await checkForUpdates(showToastEnabled)
}

async function handleManualUpdateAction(prompt: UpdatePrompt): Promise<void> {
  if (updatePrompt !== prompt || !coordinator?.isLeader()) return

  const registration = await lookupRegistration()
  if (updatePrompt !== prompt || !coordinator?.isLeader()) return

  // Different builds share /sw.js. The click belongs to this worker and prompt only.
  if (registration?.waiting !== prompt.worker) {
    dismissUpdateToast()
    lastKnownWaitingScriptUrl = registration?.waiting?.scriptURL ?? null
    if (registration?.waiting) showAvailableToast(registration.waiting)
    return
  }
  activateWaitingWorker(prompt.worker, 'manual', createPolicySnapshot())
}

function attachReactiveReevaluation(showToast: boolean): void {
  routeWatchStop = watch(
    () => currentRouter().currentRoute.value.fullPath,
    () => {
      if (lastKnownWaitingScriptUrl && coordinator?.isLeader()) {
        void checkForUpdates(showToast)
      }
      if (activatedScriptUrlPendingReload) {
        refreshAutoReloadPlan()
      }
    }
  )

  strategyWatchStop = watch(
    () => currentStrategy(),
    () => {
      if (lastKnownWaitingScriptUrl && coordinator?.isLeader()) {
        void checkForUpdates(showToast)
      }
      if (activatedScriptUrlPendingReload) {
        refreshAutoReloadPlan()
      }
    }
  )

  blockerCleanup = subscribeToUpdateBlockers(() => {
    if (lastKnownWaitingScriptUrl && coordinator?.isLeader()) {
      void checkForUpdates(showToast)
    }
    if (activatedScriptUrlPendingReload) {
      refreshAutoReloadPlan()
    }
  })
}

export function disposeSwUpdateChecker(): void {
  if (!isInitialized) return
  initToken += 1
  for (const cancel of pendingWorkerWaits) cancel()
  pendingWorkerWaits.clear()

  if (checkIntervalId) {
    clearInterval(checkIntervalId)
    checkIntervalId = null
  }

  if (visibilityHandler) {
    document.removeEventListener('visibilitychange', visibilityHandler)
    visibilityHandler = null
  }

  if (controllerChangeHandler && 'serviceWorker' in navigator) {
    navigator.serviceWorker.removeEventListener('controllerchange', controllerChangeHandler)
    controllerChangeHandler = null
  }

  interactionCleanup?.()
  interactionCleanup = null
  installationCleanup?.()
  installationCleanup = null
  blockerCleanup?.()
  blockerCleanup = null
  routeWatchStop?.()
  routeWatchStop = null
  strategyWatchStop?.()
  strategyWatchStop = null
  coordinator?.stop()
  coordinator = null

  clearUpdateUiState()
  resetActivationState()
  isInitialized = false
  isChecking = false
  readyToCheck = false
  installationCheckPending = false
  lastKnownWaitingScriptUrl = null
  lastPromptDowngradeKey = null
  lastAutoReloadBlockedKey = null
  showToastEnabled = true
  toastStore = null
  settingsStore = null
  routerRef = appRouter
}

export function initSwUpdateChecker(options: SwUpdateOptions = {}): void {
  if (isInitialized) return
  if (!('serviceWorker' in navigator)) {
    reportClientEvent('sw.update.unsupported')
    return
  }
  isInitialized = true
  const token = ++initToken
  const { checkInterval = 30 * 60 * 1000, showToast = true, router, pinia } = options
  const onReadyFailure = (error: unknown) => {
    if (token !== initToken) return
    disposeSwUpdateChecker()
    reportClientError('sw.update.ready_failed', error, undefined, { severity: 'warn' })
  }
  let ready: Promise<ServiceWorkerRegistration>
  try {
    ready = navigator.serviceWorker.ready
  } catch (error) {
    onReadyFailure(error)
    return
  }

  routerRef = router ?? appRouter
  settingsStore = useSettingsStore(pinia)
  toastStore = useToastStore(pinia)
  showToastEnabled = showToast
  lastInteractionAt = Date.now()

  installationCleanup = onSWUpdate(() => {
    installationCheckPending = true
    void checkForUpdates(showToastEnabled)
  })

  ready
    .then((registration) => {
      if (!isInitialized || token !== initToken) return
      coordinator = new AppUpdateCoordinator({
        onLeadershipChange: handleLeaderStateChange,
        onMessage: handleCoordinatorMessage,
      })
      coordinator.start()
      attachInteractionTracking()
      attachReactiveReevaluation(showToast)

      let observedController = navigator.serviceWorker.controller
      controllerChangeHandler = () => {
        const nextController = navigator.serviceWorker.controller
        const previousController = observedController
        observedController = nextController
        const nextControllerScriptUrl = nextController?.scriptURL ?? null
        logDebug('controllerchange', {
          scriptUrl: nextControllerScriptUrl,
          pendingActivationMode: pendingActivation?.mode,
          pendingActivationScriptUrl: pendingActivation?.worker.scriptURL,
        })

        if (!nextController || nextController === previousController) return
        const requested = pendingActivation?.worker === nextController ? pendingActivation : null
        if (!requested && !previousController) return

        const mode = requested?.mode ?? 'auto'
        const scriptUrl = nextController.scriptURL || lastKnownWaitingScriptUrl || 'active'

        // A newer worker may already be waiting when this change reaches the page.
        if (requested || pendingActivation?.worker !== registration.waiting)
          pendingActivation = null
        if (updatePrompt?.worker !== registration.waiting) dismissUpdateToast()
        lastKnownWaitingScriptUrl = updatePrompt?.worker.scriptURL ?? null

        coordinator?.publish({
          type: 'activation-complete',
          senderTabId: coordinator.tabId,
          timestamp: Date.now(),
          mode,
        })

        reportClientEvent('sw.update.activated', {
          scriptUrl,
          mode,
        })
        handleActivatedWorker(scriptUrl, mode)
      }

      navigator.serviceWorker.addEventListener('controllerchange', controllerChangeHandler)
      readyToCheck = true

      checkIntervalId = setInterval(() => {
        void checkForUpdates(showToast)
      }, checkInterval)

      visibilityHandler = () => {
        if (document.visibilityState === 'visible') {
          void checkForUpdates(showToast)
        }
        if (activatedScriptUrlPendingReload) {
          refreshAutoReloadPlan()
        }
      }
      document.addEventListener('visibilitychange', visibilityHandler)

      void checkForUpdates(showToast)
    })
    .catch(onReadyFailure)
}

export async function clearAllCaches(): Promise<boolean> {
  try {
    const cacheNames = await caches.keys()
    await Promise.all(cacheNames.map((name) => caches.delete(name)))
    return true
  } catch (error) {
    if (SW_UPDATE_DEBUG) {
      console.error('[SW Update] Clear caches failed:', error)
    }
    return false
  }
}

export async function unregisterServiceWorker(): Promise<boolean> {
  try {
    const registration = await navigator.serviceWorker.getRegistration()
    if (!registration) return false
    await registration.unregister()
    return true
  } catch (error) {
    if (SW_UPDATE_DEBUG) {
      console.error('[SW Update] Unregister failed:', error)
    }
    return false
  }
}
