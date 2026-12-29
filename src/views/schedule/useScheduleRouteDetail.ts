import { computed, onWatcherCleanup, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ApiError } from '@/api'
import { scheduleService, type ScheduleResponse } from '@/api/scheduleService'
import {
  isServiceUnavailableError,
  type PublicPageDataSource,
} from '@/fallbacks/publicPageFallback'
import { getFallbackScheduleById } from '@/fallbacks/scheduleFallback'
import { getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import { resolveScheduleDetailDates, scheduleReturnQuery } from './scheduleDetailDates'
import { resolveScheduleDetailRecoverySource } from './schedulePageModel'

interface ScheduleRouteDetailOptions {
  onReady: (source: PublicPageDataSource) => void
  onEnter: () => void
  getErrorMessage: () => string
}

const SCHEDULE_DETAIL_SNAPSHOT_SCOPE = 'schedule/detail'

export function useScheduleRouteDetail(options: ScheduleRouteDetailOptions) {
  const route = useRoute()
  const router = useRouter()
  const detailEvent = ref<ScheduleResponse | null>(null)
  const detailDates = computed(() => resolveScheduleDetailDates(detailEvent.value))
  const detailLoading = ref(false)
  const detailStatus = ref<'idle' | 'ready' | 'not-found' | 'error'>('idle')
  const detailError = ref<string | null>(null)
  let detailRequest: AbortController | undefined
  let detailReturn: symbol | undefined
  const routeScheduleId = computed(() => {
    if (route.name !== 'schedule-detail') return null
    const value = route.params['id']
    return typeof value === 'string' && value.trim().length > 0 ? value : null
  })
  const initialDetailLoadSettled = ref(!routeScheduleId.value)
  const initialDetailLoadPending = computed(
    () => Boolean(routeScheduleId.value) && !initialDetailLoadSettled.value
  )

  function applyReadyScheduleDetail(event: ScheduleResponse, source: PublicPageDataSource) {
    detailEvent.value = event
    detailStatus.value = 'ready'
    options.onReady(source)
  }

  function cancelDetailRequest() {
    const previous = detailRequest
    detailRequest = undefined
    previous?.abort()
  }

  async function loadDetail(eventId: string) {
    if (detailReturn) return
    cancelDetailRequest()
    const controller = new AbortController()
    detailRequest = controller
    const isCurrent = () => detailRequest === controller && eventId === routeScheduleId.value
    const params = { id: eventId }

    detailLoading.value = true
    detailStatus.value = 'idle'
    detailError.value = null
    detailEvent.value = null
    try {
      const liveDetail = await scheduleService.getById(eventId, {
        skipErrorToast: true,
        signal: controller.signal,
      })
      if (!isCurrent()) return
      if (liveDetail?.id !== eventId) throw new Error('Unexpected schedule detail')
      await setPublicSnapshot(SCHEDULE_DETAIL_SNAPSHOT_SCOPE, params, liveDetail)
      if (isCurrent()) applyReadyScheduleDetail(liveDetail, 'live')
    } catch (err) {
      if (!isCurrent()) return
      const notFound = err instanceof ApiError && err.status === 404
      // A missing snapshot (undefined) allows bundled data; a confirmed 404 (null) supersedes it.
      if (notFound) await setPublicSnapshot(SCHEDULE_DETAIL_SNAPSHOT_SCOPE, params, null)
      const serviceUnavailable = !notFound && isServiceUnavailableError(err)
      const snapshot = serviceUnavailable
        ? await getPublicSnapshot<ScheduleResponse | null>(SCHEDULE_DETAIL_SNAPSHOT_SCOPE, params)
        : undefined
      if (!isCurrent()) return
      const cachedDetail = snapshot?.id === eventId ? snapshot : undefined
      const fallbackDetail =
        serviceUnavailable && snapshot !== null && !cachedDetail
          ? getFallbackScheduleById(eventId)
          : null
      const recoverySource = resolveScheduleDetailRecoverySource({
        serviceUnavailable,
        notFound: notFound || snapshot === null,
        hasCachedDetail: Boolean(cachedDetail),
        hasFallbackDetail: Boolean(fallbackDetail),
      })

      if (recoverySource === 'cached' && cachedDetail) {
        applyReadyScheduleDetail(cachedDetail, 'cached')
        return
      }

      if (recoverySource === 'fallback' && fallbackDetail) {
        applyReadyScheduleDetail(fallbackDetail, 'fallback')
        return
      }

      detailEvent.value = null
      if (recoverySource === 'not-found') {
        detailStatus.value = 'not-found'
      } else {
        detailStatus.value = 'error'
        detailError.value = err instanceof ApiError ? err.message : options.getErrorMessage()
      }
    } finally {
      if (isCurrent()) {
        detailLoading.value = false
        initialDetailLoadSettled.value = true
      }
      if (detailRequest === controller) detailRequest = undefined
    }
  }

  async function openDetail(eventId: string) {
    if (routeScheduleId.value === eventId) return loadDetail(eventId)
    await router.push({ name: 'schedule-detail', params: { id: eventId }, query: route.query })
  }

  async function closeDetail() {
    const eventId = routeScheduleId.value
    if (!eventId || detailReturn) return

    const returnAttempt = Symbol()
    detailReturn = returnAttempt
    cancelDetailRequest()

    try {
      const dates = detailEvent.value?.id === eventId ? detailDates.value : null
      await router.replace({ name: 'schedule', query: scheduleReturnQuery(route.query, dates) })
    } finally {
      if (detailReturn === returnAttempt) {
        detailReturn = undefined
        // If the return was blocked, restart only the read it interrupted.
        if (eventId === routeScheduleId.value && detailLoading.value) void loadDetail(eventId)
      }
    }
  }

  function retryDetail() {
    if (!routeScheduleId.value) return
    void loadDetail(routeScheduleId.value)
  }

  function connectRoute() {
    watch(
      routeScheduleId,
      (nextId) => {
        if (!nextId) {
          detailEvent.value = null
          detailLoading.value = false
          detailStatus.value = 'idle'
          detailError.value = null
          return
        }

        onWatcherCleanup(() => {
          detailReturn = undefined
          cancelDetailRequest()
        })
        options.onEnter()
        void loadDetail(nextId)
      },
      { immediate: true }
    )
  }

  return {
    detailEvent,
    detailDates,
    detailLoading,
    detailStatus,
    detailError,
    routeScheduleId,
    initialDetailLoadPending,
    openDetail,
    closeDetail,
    retryDetail,
    connectRoute,
  }
}
