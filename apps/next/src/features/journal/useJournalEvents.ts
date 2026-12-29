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
import { scheduleService } from '@/api/scheduleService'
import { publicIdKey } from '@/types/publicId'
import { resolveScheduleSourceDays } from '@/utils/scheduleSourceTime'
import { eventModel, type JournalEvent } from './models'
import { journalDateLabel } from './localizedDate'
import { journalEventTimeLabel } from './localizedEventTime'
import { readScheduleReminders } from './scheduleReminders'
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
  let notificationEvents: { owner: string; items: Map<string, JournalEvent> } | undefined
  const key = computed(() => `momichan-journal:reminders:${auth.user?.id ?? 'guest'}`)
  const lifetime = new AbortController()
  let notificationView: AbortController | undefined
  const ui = () => runtime.value!.UI
  let notificationState = { loading: false, failed: false, count: 0 }
  function notificationSummary() {
    return notificationState.loading
      ? t('common.loading')
      : notificationState.failed
        ? t('journal.calendar.partialLoad')
        : notificationState.count
          ? t('journal.calendar.eventCount', { count: notificationState.count })
          : t('journal.states.noEvents')
  }
  function cacheEvents(items: JournalEvent[]) {
    for (const item of items) recentEvents.set(item.id, item)
    while (recentEvents.size > 300) recentEvents.delete(recentEvents.keys().next().value!)
  }
  function remember(items: JournalEvent[], onCleanup?: (cleanup: () => void) => void) {
    const snapshot = new Map(items.map((item) => [item.id, item]))
    pageEvents = snapshot
    cacheEvents(items)
    onCleanup?.(() => {
      if (pageEvents === snapshot) pageEvents = undefined
    })
  }
  function findEvent(id: string) {
    return (
      pageEvents?.get(id) ??
      (notificationEvents?.owner === key.value ? notificationEvents.items.get(id) : undefined) ??
      recentEvents.get(id)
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
  function openEvent(id: string) {
    const item = findEvent(id)
    if (!item) return
    const esc = ui().escape,
      saved = readScheduleReminders(key.value).ids.has(id)
    const url = item.url && /^https?:\/\//i.test(item.url) ? item.url : null
    const detailHref = router.resolve(detailLocation(id)).href
    ui().openDialog(
      `<span class="badge badge-${esc(item.tone)}">${esc(item.type)}</span><h2 id="dialog-title" style="margin-top:14px">${esc(item.title)}</h2><p class="dialog-copy"><span class="event-date" data-date="${esc(item.date)}">${esc(journalDateLabel(item.date, locale.value))}</span><br><span class="event-time">${esc(journalEventTimeLabel(item, t))}</span>${clockTimezone(item, 'event')}<br>${esc(item.venue)}</p><p class="dialog-copy">${esc(item.description).replace(/\n/g, '<br>')}</p><div class="dialog-actions"><button class="button button-outline" data-close>${esc(t('common.close'))}</button><a class="text-button" href="${esc(detailHref)}" data-event-detail="${esc(id)}"><span class="event-details-label">${esc(t('schedule.viewDetail'))}</span> ${ui().icon('arrow')}</a>${url ? `<a class="text-button event-page-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer"><span class="event-page-label">${esc(t('schedule.detail.eventPage'))}</span> ${ui().icon('arrow-up-right')}</a>` : ''}<button class="button button-dark event-dialog-remind" data-remind="${esc(id)}" aria-pressed="${saved}" aria-label="${esc(t(saved ? 'journal.actions.removeReminderNamed' : 'journal.actions.remindNamed', { title: item.title }))}">${ui().icon(saved ? 'check' : 'bell')}<span class="event-remind-label">${esc(t(saved ? 'journal.actions.reminded' : 'journal.actions.remind'))}</span></button></div>`,
      'event-dialog',
      { key: `event:${id}`, labelKey: 'nav.schedule', render: () => openEvent(id) }
    )
  }
  function toggle(id: string, pressed: string | null) {
    if (!findEvent(id)) return
    const { ids: selected, failed } = readScheduleReminders(key.value)
    if (failed) {
      ui().toast(t('journal.toast.saveFailed'))
      return
    }
    const wasSaved = selected.has(id)
    const save = pressed === null ? !wasSaved : pressed === 'false'
    if (save !== wasSaved) {
      if (save) selected.add(id)
      else selected.delete(id)
      try {
        localStorage.setItem(key.value, JSON.stringify([...selected]))
      } catch {
        ui().toast(t('journal.toast.saveFailed'))
        return
      }
    }
    syncReminders(selected)
    ui().toast(t(save ? 'journal.actions.reminded' : 'journal.toast.reminderRemoved'))
  }
  function syncReminders(selected: Set<string>) {
    document.dispatchEvent(new CustomEvent('journalreminderschange', { detail: selected }))
    const button = document.querySelector<HTMLElement>(
      '#app-dialog[open].event-dialog .event-dialog-remind'
    )
    if (!button) return
    const saved = selected.has(button.dataset['remind']!)
    button.setAttribute('aria-pressed', String(saved))
    button.innerHTML = `${ui().icon(saved ? 'check' : 'bell')}<span class="event-remind-label"></span>`
    refreshLocalizedControls()
  }
  function storage(event: StorageEvent) {
    if (event.key !== null && event.key !== key.value) return
    const current = readScheduleReminders(key.value)
    if (!current.failed) syncReminders(current.ids)
    if (notificationView) void notifications(current)
  }
  function leaveNotifications() {
    notificationView?.abort()
    notificationView = undefined
  }
  async function loadSavedEvent(id: string, signal: AbortSignal) {
    const event = await scheduleService.getById(id, {
      signal,
      skipErrorToast: true,
    })
    if (publicIdKey(event.id) !== publicIdKey(id)) throw new Error('Unexpected saved event ID')
    const source = resolveScheduleSourceDays(event)
    // Keep the saved key when the API changes the case of a UUID.
    return eventModel(source ? { ...event, id, display_day: source.start } : { ...event, id })
  }
  async function notifications(initial = readScheduleReminders(key.value)) {
    const owner = key.value
    if (
      initial.failed &&
      !initial.ids.size &&
      notificationView &&
      notificationEvents?.owner === owner
    ) {
      initial.ids = new Set(notificationEvents.items.keys())
    }
    const ids = [...initial.ids]
    const snapshot = new Map<string, JournalEvent>()
    for (const id of ids) {
      const item = findEvent(id)
      if (item) snapshot.set(id, item)
    }
    notificationEvents = { owner, items: snapshot }
    const render = (loading: boolean, readFailed: boolean, selected: Set<string>) => {
      const list = [...selected].map(findEvent).filter((item) => item !== undefined)
      const failed = readFailed || (!loading && list.length !== selected.size)
      const esc = ui().escape
      notificationState = { loading, failed, count: list.length }
      ui().openDialog(
        `<h2 id="dialog-title">${esc(t('journal.nav.savedSchedule'))}</h2><p class="dialog-copy notification-summary">${esc(notificationSummary())}</p>${list.map((item) => `<button class="search-result" data-event="${esc(item.id)}">${ui().icon('calendar')}<span>${esc(item.title)}<small><span class="notification-date" data-date="${esc(item.date)}">${esc(journalDateLabel(item.date, locale.value, true))}</span> · <span class="notification-time" data-event-time="${esc(item.id)}">${esc(journalEventTimeLabel(item, t))}</span>${clockTimezone(item, 'notification')}</small></span>${ui().icon('chevron')}</button>`).join('')}<div class="dialog-actions">${failed ? `<button class="button button-outline" data-action="notifications">${esc(t('common.retry'))}</button>` : ''}<button class="button button-dark" data-action="goto-schedule"><span class="all-events-label">${esc(t('journal.calendar.allEvents'))}</span> ${ui().icon('arrow')}</button></div>`,
        'notifications-dialog',
        {
          key: 'notifications',
          labelKey: 'journal.nav.savedSchedule',
          render: () => {
            void notifications()
          },
        }
      )
      // openDialog first emits dialogwillchange, retiring the previous view even on refresh.
      notificationView = new AbortController()
      return notificationView.signal
    }
    const missing = ids.filter((id) => !snapshot.has(id))
    const signal = render(Boolean(missing.length), initial.failed, initial.ids)
    for (let index = 0; index < missing.length; index += 3) {
      const loaded = await Promise.allSettled(
        missing.slice(index, index + 3).map((id) => loadSavedEvent(id, signal))
      )
      if (signal.aborted || owner !== key.value) return
      for (const value of loaded) {
        if (value.status !== 'fulfilled') continue
        const item = findEvent(value.value.id) ?? value.value
        snapshot.set(item.id, item)
        cacheEvents([item])
      }
    }
    if (missing.length) {
      const current = readScheduleReminders(owner)
      render(false, current.failed, current.failed ? initial.ids : current.ids)
    }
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
        const saved = button.getAttribute('aria-pressed') === 'true'
        const label = button.querySelector('.event-remind-label')
        if (label)
          label.textContent = t(saved ? 'journal.actions.reminded' : 'journal.actions.remind')
        const item = findEvent(button.dataset['remind']!)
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
  watch(
    key,
    () => {
      notificationEvents = undefined
      if (document.querySelector('#app-dialog[open]:is(.event-dialog, .notifications-dialog)')) {
        runtime.value?.UI.closeDialog(true)
      }
    },
    { flush: 'sync' }
  )
  onMounted(() => {
    document.addEventListener('dialogwillchange', leaveNotifications, { signal: lifetime.signal })
    window.addEventListener('storage', storage, { signal: lifetime.signal })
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
        if (target?.dataset['remind'])
          toggle(target.dataset['remind'], target.getAttribute('aria-pressed'))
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
    lifetime.abort()
    leaveNotifications()
  })
  const controller = { remember }
  provide(journalEventsKey, controller)
  return controller
}
