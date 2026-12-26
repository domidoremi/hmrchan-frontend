/**
 * Session Management Composable
 * Handles device session operations with loading states and error handling
 */

import { ref, computed, getCurrentScope, onScopeDispose } from 'vue'
import { deviceService, type Device } from '@/api'
import { useToastStore } from '@/stores/toast'
import { useI18n } from 'vue-i18n'
import { isVerificationCancelledError } from '@/api/verificationBridge'
import { parseServerDate } from '@/utils/date'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'
import { registerPrivateSessionReset } from '@/services/privateSessionState'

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
      const existingTime = parseServerDate(
        existing.last_active_at ?? existing.last_used_at ?? ''
      ).getTime()
      const deviceTime = parseServerDate(
        device.last_active_at ?? device.last_used_at ?? ''
      ).getTime()
      if (
        Number.isFinite(deviceTime) &&
        (!Number.isFinite(existingTime) || deviceTime > existingTime)
      ) {
        byFingerprint.set(fp, device)
      }
    }
  }

  return [...byFingerprint.values(), ...noFingerprint]
}

export function useSessionManagement() {
  const { t } = useI18n()
  const toastStore = useToastStore()

  const sessions = ref<Device[]>([])
  const isLoading = ref(true)
  const isRevoking = ref(false)
  const revokingSessionIds = ref(new Set<Device['id']>())
  const trustingSessionIds = ref(new Set<Device['id']>())
  const savingSessionIds = ref(new Set<Device['id']>())
  let sessionsController: AbortController | null = null
  let sessionsRequestToken = 0
  let sessionsRefresh: Promise<void> | null = null
  let isDisposed = false
  let sessionVersion = 0

  const otherSessionsCount = computed(() => sessions.value.filter((s) => !s.is_current).length)

  function abortFetchSessions() {
    sessionsController?.abort()
    sessionsController = null
  }

  function isSessionCurrent(version: number) {
    return !isDisposed && version === sessionVersion
  }

  function resetSessionState() {
    sessionVersion += 1
    sessionsRequestToken += 1
    abortFetchSessions()
    sessionsRefresh = null
    sessions.value = []
    isLoading.value = false
    isRevoking.value = false
    revokingSessionIds.value.clear()
    trustingSessionIds.value.clear()
    savingSessionIds.value.clear()
  }

  async function fetchSessions() {
    if (isDisposed) return
    const requestSessionVersion = sessionVersion
    let refresh = loadSessions()
    sessionsRefresh = refresh
    // Callers must keep their operation pending while a newer read replaces this one.
    while (true) {
      await refresh
      const latestRefresh = sessionsRefresh
      if (!isSessionCurrent(requestSessionVersion) || !latestRefresh || latestRefresh === refresh)
        return
      refresh = latestRefresh
    }
  }

  async function loadSessions() {
    if (isDisposed) return

    abortFetchSessions()
    const controller = new AbortController()
    sessionsController = controller
    const requestToken = ++sessionsRequestToken
    isLoading.value = true
    try {
      const response = await deviceService.getDevices({
        signal: controller.signal,
        skipErrorToast: true,
      })
      if (controller.signal.aborted || requestToken !== sessionsRequestToken) return
      let devices = response.items ?? []
      const hasCurrentDevice = devices.some((device) => device.is_current)

      if (!hasCurrentDevice) {
        try {
          const currentDevice = await deviceService.getCurrentDevice({
            signal: controller.signal,
            skipErrorToast: true,
          })
          if (controller.signal.aborted || requestToken !== sessionsRequestToken) return
          const currentIndex = devices.findIndex((device) => device.id === currentDevice.id)
          if (currentIndex >= 0) {
            devices[currentIndex] = { ...devices[currentIndex], ...currentDevice, is_current: true }
          } else {
            devices = [{ ...currentDevice, is_current: true }, ...devices]
          }
        } catch (error) {
          if (controller.signal.aborted || requestToken !== sessionsRequestToken) return
          if (import.meta.env.DEV) {
            console.warn('[Devices] Failed to fetch current device:', error)
          }
        }
      }

      sessions.value = deduplicateByDevice(devices)
    } catch {
      if (controller.signal.aborted || requestToken !== sessionsRequestToken) return
      toastStore.error(t('devices.error.fetchFailed'))
    } finally {
      if (requestToken === sessionsRequestToken) {
        isLoading.value = false
        if (sessionsController === controller) {
          sessionsController = null
        }
      }
    }
  }

  async function revokeSession(sessionId: Device['id']) {
    if (
      isDisposed ||
      isRevoking.value ||
      revokingSessionIds.value.has(sessionId) ||
      !confirm(t('devices.confirm.revoke'))
    ) {
      return
    }

    const operationSessionVersion = sessionVersion
    revokingSessionIds.value.add(sessionId)
    try {
      await deviceService.revokeDevice(sessionId)
      if (!isSessionCurrent(operationSessionVersion)) return
      toastStore.success(t('devices.success.revoked'))
      await fetchSessions()
    } catch (error) {
      if (!isSessionCurrent(operationSessionVersion) || isVerificationCancelledError(error)) return
      toastStore.error(t('devices.error.revokeFailed'))
    } finally {
      if (operationSessionVersion === sessionVersion) revokingSessionIds.value.delete(sessionId)
    }
  }

  async function revokeAllOthers() {
    if (
      isDisposed ||
      isRevoking.value ||
      revokingSessionIds.value.size > 0 ||
      !confirm(t('devices.confirm.revokeAll'))
    ) {
      return
    }

    const operationSessionVersion = sessionVersion
    isRevoking.value = true
    try {
      const result = await deviceService.revokeAllDevices()
      if (!isSessionCurrent(operationSessionVersion)) return
      if (result?.success === false) {
        toastStore.error(t('devices.error.revokeAllFailed'))
        return
      }
      toastStore.success(t('devices.success.revokedAll'))
      await fetchSessions()
    } catch (error) {
      if (!isSessionCurrent(operationSessionVersion) || isVerificationCancelledError(error)) return
      toastStore.error(t('devices.error.revokeAllFailed'))
    } finally {
      if (operationSessionVersion === sessionVersion) isRevoking.value = false
    }
  }

  async function toggleTrust(session: Device) {
    if (isDisposed || trustingSessionIds.value.has(session.id)) return

    if (!session.is_current) {
      toastStore.error(t('devices.error.trustCurrentOnly'))
      return
    }

    const { id, is_trusted: wasTrusted } = session
    const operationSessionVersion = sessionVersion
    trustingSessionIds.value.add(id)
    try {
      const { success } = wasTrusted
        ? await deviceService.untrustDevice(id)
        : await deviceService.trustDevice(id)
      if (!isSessionCurrent(operationSessionVersion)) return
      if (!success) {
        toastStore.error(t('devices.error.trustFailed'))
        return
      }
      sessions.value = sessions.value.map((device) =>
        device.id === id && device.is_current ? { ...device, is_trusted: !wasTrusted } : device
      )
      toastStore.success(wasTrusted ? t('devices.success.untrusted') : t('devices.success.trusted'))
      await fetchSessions()
    } catch (error) {
      if (!isSessionCurrent(operationSessionVersion) || isVerificationCancelledError(error)) return
      toastStore.error(t('devices.error.trustFailed'))
    } finally {
      if (operationSessionVersion === sessionVersion) trustingSessionIds.value.delete(id)
    }
  }

  async function updateDeviceName(sessionId: Device['id'], deviceName: string) {
    if (isDisposed || savingSessionIds.value.has(sessionId)) return false

    const name = deviceName.trim()
    if (!name) {
      toastStore.error(t('devices.error.emptyName'))
      return false
    }

    const operationSessionVersion = sessionVersion
    savingSessionIds.value.add(sessionId)
    try {
      const { success } = await deviceService.updateDeviceName(sessionId, name)
      if (!isSessionCurrent(operationSessionVersion)) return false
      if (!success) {
        toastStore.error(t('devices.error.updateNameFailed'))
        return false
      }
      sessions.value = sessions.value.map((session) =>
        session.id === sessionId ? { ...session, device_name: name } : session
      )
      toastStore.success(t('devices.success.nameUpdated'))
      await fetchSessions()
      return isSessionCurrent(operationSessionVersion)
    } catch {
      if (!isSessionCurrent(operationSessionVersion)) return false
      toastStore.error(t('devices.error.updateNameFailed'))
      return false
    } finally {
      if (operationSessionVersion === sessionVersion) savingSessionIds.value.delete(sessionId)
    }
  }

  if (getCurrentScope()) {
    const unsubscribeSessionScope = subscribeAuthSessionScope(resetSessionState)
    const unregisterSessionReset = registerPrivateSessionReset(resetSessionState)
    onScopeDispose(() => {
      isDisposed = true
      abortFetchSessions()
      unsubscribeSessionScope()
      unregisterSessionReset()
    })
  }

  return {
    sessions,
    isLoading,
    isRevoking,
    revokingSessionIds,
    trustingSessionIds,
    savingSessionIds,
    otherSessionsCount,
    fetchSessions,
    revokeSession,
    revokeAllOthers,
    toggleTrust,
    updateDeviceName,
  }
}
