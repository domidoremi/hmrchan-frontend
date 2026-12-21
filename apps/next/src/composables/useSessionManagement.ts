/**
 * Session Management Composable
 * Handles device session operations with loading states and error handling
 */

import { ref, computed, getCurrentScope, onScopeDispose } from 'vue'
import { deviceService, type Device } from '@/api'
import { useToastStore } from '@/stores/toast'
import { useI18n } from 'vue-i18n'
import { isVerificationCancelledError } from '@/api/verificationBridge'

function deduplicateByDevice(devices: Device[]): Device[] {
  const byFingerprint = new Map<string, Device>()
  const noFingerprint: Device[] = []

  for (const device of devices) {
    const fp = device.fingerprint
    if (!fp) {
      noFingerprint.push(device)
      continue
    }

    const existing = byFingerprint.get(fp)
    if (!existing) {
      byFingerprint.set(fp, device)
      continue
    }

    if (device.is_current) {
      byFingerprint.set(fp, device)
    } else if (!existing.is_current) {
      const existingTime = existing.last_active_at ?? existing.last_used_at ?? ''
      const deviceTime = device.last_active_at ?? device.last_used_at ?? ''
      if (deviceTime > existingTime) {
        byFingerprint.set(fp, device)
      }
    }
  }

  return [...byFingerprint.values(), ...noFingerprint]
}

export interface SessionManagementOptions {
  isSessionActive?: () => boolean
}

export function useSessionManagement(options: SessionManagementOptions = {}) {
  const { t } = useI18n()
  const toastStore = useToastStore()

  const sessions = ref<Device[]>([])
  const isLoading = ref(true)
  const fetchFailed = ref(false)
  const isRevoking = ref(false)
  const pendingNameUpdates = new Set<Device['id']>()
  const pendingDeviceActions = new Set<Device['id']>()
  let sessionsController: AbortController | null = null
  let sessionsCompletion: PromiseWithResolvers<void> | null = null
  let sessionsRequestToken = 0
  let sessionGeneration = 0
  let disposed = false

  const otherSessionsCount = computed(() => sessions.value.filter((s) => !s.is_current).length)

  function abortFetchSessions() {
    sessionsController?.abort()
    sessionsController = null
  }

  function isCurrentSession(generation: number): boolean {
    return !disposed && generation === sessionGeneration && (options.isSessionActive?.() ?? true)
  }

  function resetSessionState() {
    sessionGeneration += 1
    sessionsRequestToken += 1
    abortFetchSessions()
    sessionsCompletion?.resolve()
    sessionsCompletion = null
    pendingNameUpdates.clear()
    pendingDeviceActions.clear()
    sessions.value = []
    fetchFailed.value = false
    isLoading.value = false
    isRevoking.value = false
  }

  async function fetchSessions() {
    const generation = sessionGeneration
    if (!isCurrentSession(generation)) return
    const completion = Promise.withResolvers<void>()
    // Keep write locks until the latest same-session refresh settles.
    sessionsCompletion?.resolve(completion.promise)
    sessionsCompletion = completion
    void readSessions(generation).then(completion.resolve, completion.reject)
    return completion.promise
  }

  async function readSessions(generation: number) {
    abortFetchSessions()
    const controller = new AbortController()
    sessionsController = controller
    const requestToken = ++sessionsRequestToken
    isLoading.value = true
    fetchFailed.value = false
    try {
      const response = await deviceService.getDevices({
        signal: controller.signal,
        skipErrorToast: true,
      })
      if (
        controller.signal.aborted ||
        requestToken !== sessionsRequestToken ||
        !isCurrentSession(generation)
      )
        return
      let devices = response.items ?? []
      const hasCurrentDevice = devices.some((device) => device.is_current)

      if (!hasCurrentDevice) {
        try {
          const currentDevice = await deviceService.getCurrentDevice({
            signal: controller.signal,
            skipErrorToast: true,
          })
          if (
            controller.signal.aborted ||
            requestToken !== sessionsRequestToken ||
            !isCurrentSession(generation)
          )
            return
          const currentIndex = devices.findIndex((device) => device.id === currentDevice.id)
          if (currentIndex >= 0) {
            devices[currentIndex] = { ...devices[currentIndex], ...currentDevice, is_current: true }
          } else {
            devices = [{ ...currentDevice, is_current: true }, ...devices]
          }
        } catch (error) {
          if (
            controller.signal.aborted ||
            requestToken !== sessionsRequestToken ||
            !isCurrentSession(generation)
          )
            return
          if (import.meta.env.DEV) {
            console.warn('[Devices] Failed to fetch current device:', error)
          }
        }
      }

      sessions.value = deduplicateByDevice(devices)
    } catch {
      if (
        controller.signal.aborted ||
        requestToken !== sessionsRequestToken ||
        !isCurrentSession(generation)
      )
        return
      fetchFailed.value = true
      toastStore.error(t('devices.error.fetchFailed'))
    } finally {
      if (isCurrentSession(generation) && requestToken === sessionsRequestToken) {
        isLoading.value = false
        if (sessionsController === controller) {
          sessionsController = null
        }
      }
    }
  }

  async function revokeSession(sessionId: Device['id']) {
    const generation = sessionGeneration
    if (
      !isCurrentSession(generation) ||
      pendingDeviceActions.has(sessionId) ||
      !confirm(t('devices.confirm.revoke'))
    )
      return
    if (!isCurrentSession(generation)) return

    pendingDeviceActions.add(sessionId)
    try {
      await deviceService.revokeDevice(sessionId)
      if (!isCurrentSession(generation)) return
      toastStore.success(t('devices.success.revoked'))
      await fetchSessions()
    } catch (error) {
      if (!isCurrentSession(generation) || isVerificationCancelledError(error)) return
      toastStore.error(t('devices.error.revokeFailed'))
    } finally {
      if (generation === sessionGeneration) pendingDeviceActions.delete(sessionId)
    }
  }

  async function revokeAllOthers() {
    if (isRevoking.value) return
    const generation = sessionGeneration
    if (!isCurrentSession(generation) || !confirm(t('devices.confirm.revokeAll'))) return
    if (!isCurrentSession(generation)) return

    isRevoking.value = true
    try {
      const response = await deviceService.revokeAllDevices()
      if (!isCurrentSession(generation)) return
      if (response.success === false) {
        toastStore.error(t('devices.error.revokeAllFailed'))
        return
      }
      toastStore.success(t('devices.success.revokedAll'))
      await fetchSessions()
    } catch (error) {
      if (!isCurrentSession(generation) || isVerificationCancelledError(error)) return
      toastStore.error(t('devices.error.revokeAllFailed'))
    } finally {
      if (isCurrentSession(generation)) isRevoking.value = false
    }
  }

  async function toggleTrust(session: Device) {
    const generation = sessionGeneration
    if (!isCurrentSession(generation) || pendingDeviceActions.has(session.id)) return
    pendingDeviceActions.add(session.id)
    try {
      if (!session.is_current) {
        toastStore.error(t('devices.error.trustCurrentOnly'))
        return
      }

      const response = session.is_trusted
        ? await deviceService.untrustDevice(session.id)
        : await deviceService.trustDevice(session.id)
      if (!isCurrentSession(generation)) return
      if (!response.success) {
        toastStore.error(t('devices.error.trustFailed'))
        return
      }
      toastStore.success(
        session.is_trusted ? t('devices.success.untrusted') : t('devices.success.trusted')
      )
      await fetchSessions()
    } catch (error) {
      if (!isCurrentSession(generation) || isVerificationCancelledError(error)) return
      toastStore.error(t('devices.error.trustFailed'))
    } finally {
      if (generation === sessionGeneration) pendingDeviceActions.delete(session.id)
    }
  }

  async function updateDeviceName(sessionId: Device['id'], deviceName: string) {
    const generation = sessionGeneration
    if (!isCurrentSession(generation) || pendingNameUpdates.has(sessionId)) return false
    if (!deviceName.trim()) {
      toastStore.error(t('devices.error.emptyName'))
      return false
    }

    pendingNameUpdates.add(sessionId)
    try {
      const response = await deviceService.updateDeviceName(sessionId, deviceName.trim())
      if (!isCurrentSession(generation)) return false
      if (!response.success) {
        toastStore.error(t('devices.error.updateNameFailed'))
        return false
      }
      toastStore.success(t('devices.success.nameUpdated'))
      await fetchSessions()
      return isCurrentSession(generation)
    } catch {
      if (!isCurrentSession(generation)) return false
      toastStore.error(t('devices.error.updateNameFailed'))
      return false
    } finally {
      if (generation === sessionGeneration) pendingNameUpdates.delete(sessionId)
    }
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true
      abortFetchSessions()
      sessionsCompletion?.resolve()
      sessionsCompletion = null
    })
  }

  return {
    sessions,
    isLoading,
    fetchFailed,
    isRevoking,
    otherSessionsCount,
    fetchSessions,
    resetSessionState,
    revokeSession,
    revokeAllOthers,
    toggleTrust,
    updateDeviceName,
  }
}
