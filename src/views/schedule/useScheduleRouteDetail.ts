import { computed, inject, nextTick, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ApiError } from '@/api'
import { scheduleService, type ScheduleResponse } from '@/api/scheduleService'
import {
  isServiceUnavailableError,
  type PublicPageDataSource,
} from '@/fallbacks/publicPageFallback'
import { getFallbackScheduleById } from '@/fallbacks/scheduleFallback'
import { publicIdKey } from '@/types/publicId'
import { getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import { reportClientError } from '@/utils/clientReporter'
import { liveScheduleDetailKey, matchScheduleDetail } from '@/utils/scheduleDetail'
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
  const publishDetail = inject(liveScheduleDetailKey, null)
  const detailEvent = ref<ScheduleResponse | null>(null)
  const detailDates = computed(() => resolveScheduleDetailDates(detailEvent.value))
  const detailLoading = ref(false)
  const detailStatus = ref<'idle' | 'ready' | 'not-found' | 'error'>('idle')
  const detailErrorSource = shallowRef<ApiError | 'fallback' | null>(null)
  const detailError = computed(() => {
    const failure = detailErrorSource.value
    if (failure instanceof ApiError) return failure.message
    return failure ? options.getErrorMessage() : null
  })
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
    const params = { id: publicIdKey(eventId) }

    detailLoading.value = true
    detailStatus.value = 'idle'
    detailErrorSource.value = null
    detailEvent.value = null
    try {
      const response = await scheduleService.getById(eventId, {
        skipErrorToast: true,
        signal: controller.signal,
      })
      if (!isCurrent()) return
      const liveDetail = matchScheduleDetail(response, eventId)
      if (!liveDetail) throw new Error('Invalid schedule detail')
      // Let route-query restoration finish before selecting the fetched event day.
      await nextTick()
      if (!isCurrent()) return
      applyReadyScheduleDetail(liveDetail, 'live')
      publishDetail?.(eventId, liveDetail)
      void setPublicSnapshot(SCHEDULE_DETAIL_SNAPSHOT_SCOPE, params, response).catch(
        (error: unknown) => {
          reportClientError('schedule.cache_write_failed', error, { source: 'detail' })
        }
      )
    } catch (err) {
      if (!isCurrent()) return
      const notFound = err instanceof ApiError && (err.status === 404 || err.status === 410)
      // A confirmed removal supersedes snapshots and bundled fallback data.
      if (notFound) {
        publishDetail?.(eventId, null)
        void setPublicSnapshot(SCHEDULE_DETAIL_SNAPSHOT_SCOPE, params, null).catch(
          (error: unknown) => {
            reportClientError('schedule.cache_write_failed', error, { source: 'detail' })
          }
        )
      }
      const serviceUnavailable = !notFound && isServiceUnavailableError(err)
      const snapshot = serviceUnavailable
        ? await getPublicSnapshot<ScheduleResponse | null>(
            SCHEDULE_DETAIL_SNAPSHOT_SCOPE,
            params
          ).catch((error: unknown) => {
            reportClientError('schedule.cache_read_failed', error, { source: 'detail' })
            return undefined
          })
        : undefined
      if (!isCurrent()) return
      const cachedDetail = matchScheduleDetail(snapshot ?? undefined, eventId)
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
        detailErrorSource.value = err instanceof ApiError ? err : 'fallback'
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
      async (nextId, _, onCleanup) => {
        if (!nextId) {
          detailEvent.value = null
          detailLoading.value = false
          detailStatus.value = 'idle'
          detailErrorSource.value = null
          return
        }

        let current = true
        onCleanup(() => {
          current = false
          detailReturn = undefined
          cancelDetailRequest()
        })
        // Restore the route query before a fast detail response selects its event day.
        await nextTick()
        if (!current || nextId !== routeScheduleId.value) return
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
