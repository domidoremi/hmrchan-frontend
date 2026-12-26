import {
  computed,
  onBeforeUnmount,
  onMounted,
  provide,
  watch,
  type InjectionKey,
  type ShallowRef,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores'
import { ApiError } from '@/api/client/error-mapping'
import { scheduleService } from '@/api/scheduleService'
import { matchesPublicId, publicIdKey } from '@/types/publicId'
import { matchScheduleDetail } from '@/utils/scheduleDetail'
import { resolveScheduleSourceDays } from '@/utils/scheduleSourceTime'
import { eventModel, type JournalEvent } from './models'
import { readJournalReminders } from './journalReminders'
import { journalDateLabel } from './localizedDate'
import { journalEventTimeLabel } from './localizedEventTime'
import type { JournalRuntime } from './runtime'

export const journalEventsKey: InjectionKey<ReturnType<typeof useJournalEvents>> =
  Symbol('journal-events')
export function useJournalEvents(runtime: ShallowRef<JournalRuntime | null>) {
  const { locale, t } = useI18n({ useScope: 'global' })
  const route = useRoute(),
    router = useRouter()
  const auth = useAuthStore(),
    recentEvents = new Map<string, JournalEvent>()
  let pageEvents: Map<string, JournalEvent> | undefined
  let dialogEvent: JournalEvent | undefined
  let notificationEvents:
    { owner: string; items: Map<string, JournalEvent | undefined> } | undefined
  const key = computed(() => `momichan-journal:reminders:${auth.user?.id ?? 'guest'}`)
  const lifetime = new AbortController()
  let notificationLoad: AbortController | undefined
  function cancelNotificationLoad() {
    notificationLoad?.abort()
    notificationLoad = undefined
  }
  function leaveDialog() {
    dialogEvent = undefined
    cancelNotificationLoad()
  }
  const ui = () => runtime.value!.UI
  let notificationState = { loading: false, failed: false, count: 0, missingCount: 0 }
  function notificationSummary() {
    return notificationState.loading
      ? t('common.loading')
      : notificationState.failed
        ? t('journal.calendar.partialLoad')
        : notificationState.count
          ? t('journal.calendar.eventCount', { count: notificationState.count })
          : t('journal.states.noEvents')
  }
  const reminders = () => readJournalReminders(key.value)
  function cacheEvents(items: JournalEvent[]) {
    for (const item of items) recentEvents.set(publicIdKey(item.id), item)
    while (recentEvents.size > 300) recentEvents.delete(recentEvents.keys().next().value!)
  }
  function remember(items: JournalEvent[], onCleanup?: (cleanup: () => void) => void) {
    const snapshot = new Map(items.map((item) => [publicIdKey(item.id), item]))
    pageEvents = snapshot
    if (notificationEvents?.owner === key.value) {
      const saved = notificationEvents.items
      for (const [id, item] of snapshot) {
        if (saved.has(id)) saved.set(id, item)
      }
    }
    cacheEvents(items)
    onCleanup?.(() => {
      if (pageEvents === snapshot) pageEvents = undefined
    })
  }
  function findEvent(id: string, fallback?: JournalEvent) {
    const eventKey = publicIdKey(id)
    return (
      pageEvents?.get(eventKey) ??
      (notificationEvents?.owner === key.value
        ? notificationEvents.items.get(eventKey)
        : undefined) ??
      recentEvents.get(eventKey) ??
      (fallback && matchesPublicId(fallback.id, id) ? fallback : undefined)
    )
  }
  function clockTimezone(item: JournalEvent, place: 'event' | 'notification') {
    return item.allDay
      ? ''
      : ` · <span class="${place}-timezone">${ui().escape(t('journal.calendar.taipeiTime'))}</span>`
  }
  function detailLocation(id: string) {
    return { name: 'schedule-detail', params: { id }, query: route.query }
  }
  function openEvent(id: string, previous?: JournalEvent) {
    const item = findEvent(id, previous)
    if (!item) return
    const esc = ui().escape,
      saved = reminders()?.has(publicIdKey(id)) ?? false
    const url = item.url && /^https?:\/\//i.test(item.url) ? item.url : null
    const detailHref = router.resolve(detailLocation(id)).href
    ui().openDialog(
      `<span class="badge badge-${esc(item.tone)}">${esc(item.type)}</span><h2 id="dialog-title" style="margin-top:14px">${esc(item.title)}</h2><p class="dialog-copy"><span class="event-date" data-date="${esc(item.date)}">${esc(journalDateLabel(item.date, locale.value))}</span><br><span class="event-time">${esc(journalEventTimeLabel(item, t))}</span>${clockTimezone(item, 'event')}<br>${esc(item.venue)}</p><p class="dialog-copy">${esc(item.description).replace(/\n/g, '<br>')}</p><div class="dialog-actions"><button class="button button-outline" data-close>${esc(t('common.close'))}</button><a class="text-button" href="${esc(detailHref)}" data-event-detail="${esc(id)}"><span class="event-details-label">${esc(t('schedule.viewDetail'))}</span> ${ui().icon('arrow')}</a>${url ? `<a class="text-button event-page-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer"><span class="event-page-label">${esc(t('schedule.detail.eventPage'))}</span> ${ui().icon('arrow-up-right')}</a>` : ''}<button class="button button-dark event-dialog-remind" data-remind="${esc(id)}" aria-pressed="${saved}" aria-label="${esc(t(saved ? 'journal.actions.removeReminderNamed' : 'journal.actions.remindNamed', { title: item.title }))}">${ui().icon(saved ? 'check' : 'bell')}<span class="event-remind-label">${esc(t(saved ? 'journal.actions.reminded' : 'journal.actions.remind'))}</span></button></div>`,
      'event-dialog',
      { key: `event:${id}`, labelKey: 'nav.schedule', render: () => openEvent(id, item) }
    )
    // openDialog emits dialogwillchange first. Keep the displayed event, never the owner's reminders.
    dialogEvent = item
  }
  function syncReminders(selected: ReadonlyMap<string, string>, changed: boolean) {
    if (changed) {
      try {
        localStorage.setItem(key.value, JSON.stringify([...selected.values()]))
      } catch {
        ui().toast(t('journal.toast.saveFailed'))
        return false
      }
    }
    document.dispatchEvent(new Event('journalreminderschange'))
    return true
  }
  function setReminder(id: string, enabled: boolean) {
    if (!findEvent(id, dialogEvent)) return
    const selected = reminders()
    if (!selected) {
      ui().toast(t('journal.toast.saveFailed'))
      return
    }
    // Storage can be newer than the button, so apply the displayed action only once.
    const eventKey = publicIdKey(id)
    const changed = selected.has(eventKey) !== enabled
    if (enabled) selected.set(eventKey, id)
    else selected.delete(eventKey)
    if (syncReminders(selected, changed)) {
      refreshLocalizedControls()
      ui().toast(t(enabled ? 'journal.actions.reminded' : 'journal.toast.reminderRemoved'))
    }
  }
  async function notifications() {
    const saved = reminders()
    const ids = saved ? [...saved.values()] : []
    const owner = key.value
    // Keep missing IDs in the snapshot so the calendar can fill them while details load.
    const snapshot = new Map(ids.map((id) => [publicIdKey(id), findEvent(id)]))
    notificationEvents = { owner, items: snapshot }
    const unavailable = new Set<string>()
    const isMissing = (id: string) => !snapshot.get(publicIdKey(id))
    const render = (selected: ReadonlyMap<string, string> | null, loading = false) => {
      const list = [...snapshot]
        .filter(([id]) => selected?.has(id))
        .map(([, item]) => item)
        .filter((item) => item !== undefined)
      const failed = !selected || (!loading && list.length < selected.size)
      const esc = ui().escape
      const removable = [...unavailable].filter((id) => selected?.has(id) && isMissing(id))
      const missingCount = removable.length
      notificationState = { loading, failed, count: list.length, missingCount }
      const removeAction = missingCount
        ? `<button class="button button-outline" data-remove-missing>${esc(t('journal.calendar.removeMissing', { count: missingCount }))}</button>`
        : ''
      ui().openDialog(
        `<h2 id="dialog-title">${esc(t('journal.nav.savedSchedule'))}</h2><p class="dialog-copy notification-summary">${esc(notificationSummary())}</p>${list.map((item) => `<button class="search-result" data-event="${esc(item.id)}">${ui().icon('calendar')}<span>${esc(item.title)}<small><span class="notification-date" data-date="${esc(item.date)}">${esc(journalDateLabel(item.date, locale.value, true))}</span> · <span class="notification-time" data-event-time="${esc(item.id)}">${esc(journalEventTimeLabel(item, t))}</span>${clockTimezone(item, 'notification')}</small></span>${ui().icon('chevron')}</button>`).join('')}<div class="dialog-actions">${removeAction}${failed ? `<button class="button button-outline" data-action="notifications">${esc(t('common.retry'))}</button>` : ''}<button class="button button-dark" data-action="goto-schedule"><span class="all-events-label">${esc(t('journal.calendar.allEvents'))}</span> ${ui().icon('arrow')}</button></div>`,
        'notifications-dialog',
        {
          key: 'notifications',
          labelKey: 'journal.nav.savedSchedule',
          render: () => {
            void notifications()
          },
        }
      )
      const remove = document.querySelector(
        '#app-dialog[open].notifications-dialog [data-remove-missing]'
      )
      remove?.addEventListener('click', () => {
        if (
          lifetime.signal.aborted ||
          owner !== key.value ||
          notificationEvents?.items !== snapshot ||
          !remove.closest('#app-dialog[open].notifications-dialog')
        )
          return
        const current = reminders()
        if (!current) {
          ui().toast(t('journal.toast.saveFailed'))
          return
        }
        const size = current.size
        for (const id of removable) {
          if (isMissing(id)) current.delete(id)
        }
        if (syncReminders(current, size !== current.size)) render(current)
      })
    }
    const missing = ids.filter(isMissing)
    render(saved, missing.length > 0)
    if (!missing.length) return
    notificationLoad = new AbortController()
    const { signal } = notificationLoad
    for (let index = 0; index < missing.length; index += 3) {
      const batch = missing.slice(index, index + 3).filter(isMissing)
      if (!batch.length) continue
      const loaded = await Promise.allSettled(
        batch.map(async (id) => {
          const response = await scheduleService.getById(id, { signal, skipErrorToast: true })
          if (signal.aborted) return null
          const event = matchScheduleDetail(response, id)
          if (!event) return null
          const source = resolveScheduleSourceDays(event)
          return eventModel(source ? { ...event, display_day: source.start } : event)
        })
      )
      if (
        signal.aborted ||
        owner !== key.value ||
        !document.querySelector('#app-dialog[open].notifications-dialog')
      )
        return
      for (const [offset, result] of loaded.entries()) {
        if (result.status === 'rejected') {
          const id = batch[offset]
          const error: unknown = result.reason
          if (id && error instanceof ApiError && (error.status === 404 || error.status === 410)) {
            unavailable.add(publicIdKey(id))
          }
          continue
        }
        if (!result.value || !isMissing(result.value.id)) continue
        const item = result.value
        snapshot.set(publicIdKey(item.id), item)
        cacheEvents([item])
      }
    }
    notificationLoad = undefined
    render(reminders())
  }
  function refreshLocalizedControls() {
    const root = document.querySelector('#app-dialog[open]')
    if (!root) return
    if (root.classList.contains('event-dialog')) {
      const close = root.querySelector('.dialog-actions [data-close]')
      if (close) close.textContent = t('common.close')
      const details = root.querySelector('.event-details-label')
      if (details) details.textContent = t('schedule.viewDetail')
      const eventPage = root.querySelector('.event-page-label')
      if (eventPage) eventPage.textContent = t('schedule.detail.eventPage')
      const timezone = root.querySelector('.event-timezone')
      if (timezone) timezone.textContent = t('journal.calendar.taipeiTime')
      const date = root.querySelector<HTMLElement>('.event-date')
      if (date) date.textContent = journalDateLabel(date.dataset['date']!, locale.value)
      const button = root.querySelector<HTMLElement>('.event-dialog-remind')
      if (button) {
        const saved = reminders()?.has(publicIdKey(button.dataset['remind']!)) ?? false
        if (button.getAttribute('aria-pressed') !== String(saved)) {
          const icon = button.querySelector('.icon')
          if (icon) icon.outerHTML = ui().icon(saved ? 'check' : 'bell')
        }
        button.classList.toggle('is-set', saved)
        button.setAttribute('aria-pressed', String(saved))
        const label = button.querySelector('.event-remind-label')
        if (label)
          label.textContent = t(saved ? 'journal.actions.reminded' : 'journal.actions.remind')
        const item = findEvent(button.dataset['remind']!, dialogEvent)
        if (item) {
          const time = root.querySelector('.event-time')
          if (time) time.textContent = journalEventTimeLabel(item, t)
          button.setAttribute(
            'aria-label',
            t(saved ? 'journal.actions.removeReminderNamed' : 'journal.actions.remindNamed', {
              title: item.title,
            })
          )
        }
      }
    }
    if (root.classList.contains('notifications-dialog')) {
      const heading = root.querySelector('#dialog-title')
      if (heading) heading.textContent = t('journal.nav.savedSchedule')
      const summary = root.querySelector('.notification-summary')
      if (summary) summary.textContent = notificationSummary()
      const retry = root.querySelector('[data-action="notifications"]')
      if (retry) retry.textContent = t('common.retry')
      const remove = root.querySelector('[data-remove-missing]')
      if (remove) {
        remove.textContent = t('journal.calendar.removeMissing', {
          count: notificationState.missingCount,
        })
      }
      const all = root.querySelector('.all-events-label')
      if (all) all.textContent = t('journal.calendar.allEvents')
      for (const node of root.querySelectorAll('.notification-timezone'))
        node.textContent = t('journal.calendar.taipeiTime')
      for (const node of root.querySelectorAll<HTMLElement>('.notification-date'))
        node.textContent = journalDateLabel(node.dataset['date']!, locale.value, true)
      for (const node of root.querySelectorAll<HTMLElement>('.notification-time')) {
        const item = findEvent(node.dataset['eventTime']!)
        if (item) node.textContent = journalEventTimeLabel(item, t)
      }
    }
  }
  watch(locale, refreshLocalizedControls, { flush: 'post' })
  watch(key, () => {
    cancelNotificationLoad()
    if (document.querySelector('#app-dialog[open].notifications-dialog')) void notifications()
    else refreshLocalizedControls()
  })
  onMounted(() => {
    document.addEventListener('dialogwillchange', leaveDialog, { signal: lifetime.signal })
    document.addEventListener('dialogclosed', leaveDialog, { signal: lifetime.signal })
    window.addEventListener(
      'storage',
      (event) => {
        if (event.storageArea !== localStorage || (event.key !== null && event.key !== key.value))
          return
        if (document.querySelector('#app-dialog[open].notifications-dialog')) void notifications()
        else refreshLocalizedControls()
      },
      { signal: lifetime.signal }
    )
    document.addEventListener(
      'journalnotifications',
      () => {
        void notifications()
      },
      { signal: lifetime.signal }
    )
    document.addEventListener(
      'click',
      (event) => {
        const target =
          event.target instanceof Element
            ? event.target.closest<HTMLElement>('[data-event],[data-remind],[data-event-detail]')
            : null
        if (target?.dataset['event']) openEvent(target.dataset['event'])
        if (target?.dataset['remind']) {
          setReminder(target.dataset['remind'], target.getAttribute('aria-pressed') !== 'true')
        }
        const detailId = target?.dataset['eventDetail']
        if (
          detailId &&
          !event.defaultPrevented &&
          event.button === 0 &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          !event.altKey
        ) {
          event.preventDefault()
          void router.push(detailLocation(detailId))
        }
      },
      { signal: lifetime.signal }
    )
  })
  onBeforeUnmount(() => {
    leaveDialog()
    lifetime.abort()
  })
  const controller = { remember }
  provide(journalEventsKey, controller)
  return controller
}
