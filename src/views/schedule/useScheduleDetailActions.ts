import { computed, onScopeDispose, watch, type Ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useObjectUrl } from '@vueuse/core'
import type { ScheduleResponse } from '@/api/scheduleService'
import { useToastStore } from '@/stores'
import { scheduleCalendarFile } from './scheduleCalendarFile'
import {
  buildScheduleDetailSharePayload,
  canShareScheduleDetail,
  resolveScheduleDetailLead,
  resolveScheduleDetailPermalink,
} from './schedulePageModel'

export function useScheduleDetailActions(
  detailEvent: Ref<ScheduleResponse | null>,
  routeScheduleId: Ref<string | null>,
  isLiveDetail: Ref<boolean>
) {
  const { t } = useI18n()
  const router = useRouter()
  const toastStore = useToastStore()
  let detailFeedbackVersion = 0
  function invalidateDetailFeedback() {
    detailFeedbackVersion += 1
  }
  watch(routeScheduleId, invalidateDetailFeedback, { flush: 'sync' })
  onScopeDispose(invalidateDetailFeedback)

  const detailPermalink = computed(() => {
    const eventId = detailEvent.value?.id || routeScheduleId.value
    if (!eventId) return ''
    return resolveScheduleDetailPermalink({
      href: router.resolve({ name: 'schedule-detail', params: { id: eventId } }).href,
      origin: typeof window === 'undefined' ? null : window.location.origin,
    })
  })

  const calendarFile = computed(() => {
    const event = detailEvent.value
    if (
      typeof URL.createObjectURL !== 'function' ||
      !isLiveDetail.value ||
      !event ||
      event.id !== routeScheduleId.value
    )
      return null
    return scheduleCalendarFile(event, detailPermalink.value)
  })
  const calendarUrl = useObjectUrl(() => {
    const file = calendarFile.value
    return file ? new Blob([file.contents], { type: 'text/calendar;charset=utf-8' }) : undefined
  })
  const calendarDownload = computed(() =>
    calendarFile.value && calendarUrl.value
      ? { href: calendarUrl.value, download: calendarFile.value.filename }
      : null
  )

  const canShareDetail = computed(() =>
    canShareScheduleDetail({
      hasDetail: Boolean(detailEvent.value),
      permalink: detailPermalink.value,
      shareAvailable: typeof navigator !== 'undefined' && typeof navigator.share === 'function',
    })
  )

  async function copyDetailLink() {
    if (
      !detailPermalink.value ||
      typeof navigator === 'undefined' ||
      !navigator.clipboard?.writeText
    ) {
      toastStore.error(t('schedule.detail.copyFailed'))
      return
    }

    const version = detailFeedbackVersion
    try {
      await navigator.clipboard.writeText(detailPermalink.value)
      if (version === detailFeedbackVersion) toastStore.success(t('schedule.detail.copySuccess'))
    } catch {
      if (version === detailFeedbackVersion) toastStore.error(t('schedule.detail.copyFailed'))
    }
  }

  async function shareDetail() {
    if (!detailEvent.value || !detailPermalink.value || typeof navigator === 'undefined') return

    if (typeof navigator.share !== 'function') {
      await copyDetailLink()
      return
    }

    const version = detailFeedbackVersion
    try {
      await navigator.share(
        buildScheduleDetailSharePayload({
          title: detailEvent.value.title,
          lead: resolveScheduleDetailLead(detailEvent.value),
          venue: detailEvent.value.venue,
          url: detailPermalink.value,
        })
      )
    } catch (error) {
      if (version !== detailFeedbackVersion) return
      if (error instanceof DOMException && error.name === 'AbortError') {
        return
      }
      toastStore.error(t('schedule.detail.shareFailed'))
    }
  }

  return { canShareDetail, copyDetailLink, shareDetail, calendarDownload }
}
