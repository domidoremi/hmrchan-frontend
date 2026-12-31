import {
  computed,
  onBeforeUnmount,
  onMounted,
  provide,
  shallowRef,
  watch,
  type InjectionKey,
  type ShallowRef,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores'
import { ApiError } from '@/api/client'
import { scheduleService } from '@/api/scheduleService'
import { matchesPublicId, publicIdKey } from '@/types/publicId'
import { resolveScheduleSourceDays } from '@/utils/scheduleSourceTime'
import { eventModel, type JournalEvent } from './models'
import { journalDateLabel } from './localizedDate'
import { journalEventTimeLabel } from './localizedEventTime'
import { readScheduleReminders } from './scheduleReminders'
import type { JournalRuntime } from './runtime'

const detailFields = [
  'title',
  'date',
  'time',
  'allDay',
  'venue',
  'type',
  'tone',
  'description',
  'url',
] as const

export const journalEventsKey: InjectionKey<ReturnType<typeof useJournalEvents>> =
  Symbol('journal-events')
export function useJournalEvents(runtime: ShallowRef<JournalRuntime | null>) {
  const { locale, t } = useI18n({ useScope: 'global' })
  const route = useRoute(),
    router = useRouter()
  const auth = useAuthStore(),
    savedEvents = new Map<string, JournalEvent>(),
    recentEvents = new Map<string, JournalEvent>()
  let pageEvents: Map<string, JournalEvent> | undefined
  const key = computed(() => `momichan-journal:reminders:${auth.user?.id ?? 'guest'}`)
  const lifetime = new AbortController()
  let version = 0
  let notificationController: AbortController | null = null
  const unavailableEvents = new Set<string>()
  const ui = () => runtime.value!.UI
  let notificationState = { loading: false, failed: false, count: 0, unavailableCount: 0 }
  function notificationSummary() {
    return notificationState.loading
      ? t('common.loading')
      : notificationState.failed
        ? t('journal.calendar.partialLoad')
        : notificationState.count
          ? t('journal.calendar.eventCount', { count: notificationState.count })
          : t('journal.states.noEvents')
  }
  let storageFailed = false
  function readReminders() {
    const current = readScheduleReminders(key.value)
    storageFailed = current.failed
    return current.failed && !current.ids.size ? null : current.ids
  }
  const initialReminders = readScheduleReminders(key.value)
  storageFailed = initialReminders.failed
  const reminders = shallowRef(initialReminders.ids)
  function storageChanged(event: StorageEvent) {
    if (event.key !== null && event.key !== key.value) return
    if (event.storageArea !== localStorage) return
    if (document.querySelector('#app-dialog.notifications-dialog[open]')) {
      void notifications()
      return
    }
    reminders.value = readReminders() ?? reminders.value
    refreshLocalizedControls()
  }
  function trimRecentEvents() {
    while (recentEvents.size > 300) recentEvents.delete(recentEvents.keys().next().value!)
  }
  watch(
    reminders,
    (selected) => {
      for (const [id, item] of savedEvents) {
        if (selected.has(id)) continue
        savedEvents.delete(id)
        recentEvents.set(id, item)
      }
      for (const [id, item] of recentEvents) {
        if (!selected.has(id)) continue
        recentEvents.delete(id)
        savedEvents.set(id, item)
      }
      trimRecentEvents()
    },
    { flush: 'sync' }
  )
  function cacheEvents(items: JournalEvent[]) {
    for (const item of items) {
      const eventKey = publicIdKey(item.id)
      unavailableEvents.delete(eventKey)
      const cache = reminders.value.has(eventKey) ? savedEvents : recentEvents
      cache.set(eventKey, item)
    }
    trimRecentEvents()
  }
  function remember(items: JournalEvent[], onCleanup?: (cleanup: () => void) => void) {
    const fillsGap =
      (notificationState.failed ||
        notificationState.loading ||
        notificationState.unavailableCount > 0) &&
      items.some((item) => reminders.value.has(publicIdKey(item.id)) && !findEvent(item.id))
    const snapshot = new Map(items.map((item) => [publicIdKey(item.id), item]))
    const dialog = items.length ? document.querySelector('#app-dialog[open]') : null
    const openId = dialog?.querySelector<HTMLElement>('.event-dialog-remind')?.dataset['remind']
    const detail = openId ? snapshot.get(publicIdKey(openId)) : undefined
    const previous = detail && findEvent(detail.id)
    pageEvents = snapshot
    cacheEvents(items)
    onCleanup?.(() => {
      if (pageEvents === snapshot) pageEvents = undefined
    })
    if (detail && openId && detailFields.some((field) => detail[field] !== previous?.[field])) {
      renderEvent(detail, openId)
    }
    if (!dialog?.classList.contains('notifications-dialog')) return
    // Replacing the dialog cancels its request, so keep any other pending details alive.
    if (
      fillsGap &&
      (!notificationState.loading || [...reminders.value.keys()].every((id) => findEvent(id)))
    ) {
      renderNotifications()
      return
    }
    updateNotificationRows(dialog, snapshot)
  }
  function findEvent(id: string) {
    const eventKey = publicIdKey(id)
    return pageEvents?.get(eventKey) ?? savedEvents.get(eventKey) ?? recentEvents.get(eventKey)
  }
  function clockTimezone(item: JournalEvent, place: 'event' | 'notification') {
    return item.allDay
      ? ''
      : ` · <span class="${place}-timezone">${ui().escape(t('journal.calendar.taipeiTime'))}</span>`
  }
  function detailLocation(id: string) {
    return { name: 'schedule-detail', params: { id }, query: route.query }
  }
  function rememberSavedRow(trigger: HTMLElement) {
    const list = trigger.closest('[data-journal-page="schedule"]')
    if (!list || route.query['saved'] !== '1' || document.activeElement !== trigger) return
    const source = router.currentRoute.value
    const owner = key.value
    const titles = () => Array.from(list.querySelectorAll<HTMLElement>('button[data-event]'))
    const index = titles().indexOf(trigger)
    document.addEventListener(
      'dialogclosed',
      () => {
        // The dialog restores its opener unless the saved-only filter removed it.
        if (
          trigger.isConnected ||
          !list.isConnected ||
          source !== router.currentRoute.value ||
          owner !== key.value
        )
          return
        const active = document.activeElement
        if (active !== document.body && !active?.closest('#app-dialog')) return
        const remaining = titles()
        const target =
          remaining.find((button) =>
            matchesPublicId(trigger.dataset['event'], button.dataset['event'])
          ) ??
          remaining[Math.min(index, remaining.length - 1)] ??
          list.querySelector<HTMLElement>('.empty-state h3')
        target?.focus()
      },
      { once: true, signal: lifetime.signal }
    )
  }
  function openEvent(id: string, trigger?: HTMLElement) {
    const item = findEvent(id)
    if (!item) return
    if (trigger) rememberSavedRow(trigger)
    reminders.value = readReminders() ?? reminders.value
    renderEvent(item, id)
  }
  function renderEvent(item: JournalEvent, id: string) {
    const esc = ui().escape,
      saved = reminders.value.has(publicIdKey(id))
    const url = item.url && /^https?:\/\//i.test(item.url) ? item.url : null
    const detailHref = router.resolve(detailLocation(id)).href
    ui().openDialog(
      `<span class="badge badge-${esc(item.tone)}">${esc(item.type)}</span><h2 id="dialog-title" style="margin-top:14px">${esc(item.title)}</h2><p class="dialog-copy"><span class="event-date" data-date="${esc(item.date)}">${esc(journalDateLabel(item.date, locale.value))}</span><br><span class="event-time">${esc(journalEventTimeLabel(item, t))}</span>${clockTimezone(item, 'event')}<br>${esc(item.venue)}</p><p class="dialog-copy">${esc(item.description).replace(/\n/g, '<br>')}</p><div class="dialog-actions"><button id="event-dialog-close" class="button button-outline" data-close>${esc(t('common.close'))}</button><a id="event-dialog-details" class="text-button" href="${esc(detailHref)}" data-event-detail="${esc(id)}"><span class="event-details-label">${esc(t('schedule.viewDetail'))}</span> ${ui().icon('arrow')}</a>${url ? `<a id="event-dialog-page" class="text-button event-page-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer"><span class="event-page-label">${esc(t('schedule.detail.eventPage'))}</span> ${ui().icon('arrow-up-right')}</a>` : ''}<button class="button button-dark event-dialog-remind" data-remind="${esc(id)}" aria-pressed="${saved}" aria-label="${esc(t(saved ? 'journal.actions.removeReminderNamed' : 'journal.actions.remindNamed', { title: item.title }))}">${ui().icon(saved ? 'check' : 'bell')}<span class="event-remind-label">${esc(t(saved ? 'journal.actions.reminded' : 'journal.actions.remind'))}</span></button></div>`,
      'event-dialog',
      { key: `event:${id}`, labelKey: 'nav.schedule', render: () => openEvent(id) }
    )
  }
  function toggle(id: string, pressed: string | null) {
    if (!findEvent(id)) return
    updateReminders([id], pressed === null ? undefined : pressed === 'false')
  }
  function updateReminders(ids: string[], save?: boolean) {
    const selected = readReminders()
    if (!selected || storageFailed) {
      ui().toast(t('journal.toast.saveFailed'))
      return false
    }
    const previousSize = selected.size
    save ??= !selected.has(publicIdKey(ids[0]!))
    for (const id of ids) {
      const eventKey = publicIdKey(id)
      if (!save) selected.delete(eventKey)
      else if (!selected.has(eventKey)) selected.set(eventKey, id)
    }
    if (selected.size !== previousSize) {
      try {
        localStorage.setItem(key.value, JSON.stringify([...selected.values()]))
      } catch {
        ui().toast(t('journal.toast.saveFailed'))
        return false
      }
    }
    reminders.value = selected
    refreshLocalizedControls()
    document.dispatchEvent(new Event('journalreminderschange'))
    ui().toast(t(save ? 'journal.actions.reminded' : 'journal.toast.reminderRemoved'))
    return true
  }
  function notificationLabel(item: JournalEvent) {
    const esc = ui().escape
    return `${esc(item.title)}<small><span class="notification-date" data-date="${esc(item.date)}">${esc(journalDateLabel(item.date, locale.value, true))}</span> · <span class="notification-time" data-event-time="${esc(item.id)}">${esc(journalEventTimeLabel(item, t))}</span>${clockTimezone(item, 'notification')}</small>`
  }
  function notificationRow(item: JournalEvent) {
    const id = reminders.value.get(publicIdKey(item.id)) ?? item.id
    return `<button class="search-result" data-event="${ui().escape(id)}">${ui().icon('calendar')}<span>${notificationLabel(item)}</span>${ui().icon('chevron')}</button>`
  }
  function updateNotificationRows(dialog: Element, snapshot: Map<string, JournalEvent>) {
    let anchor = dialog.querySelector('.dialog-actions')
    if (!anchor) return
    const rows = new Map(
      Array.from(
        dialog.querySelectorAll<HTMLButtonElement>('.search-result[data-event]'),
        (row) => [publicIdKey(row.dataset['event']!), row]
      )
    )
    // Insert in saved order without detaching focused buttons or restarting detail requests.
    for (const id of [...reminders.value.keys()].reverse()) {
      const row = rows.get(id)
      const item = snapshot.get(id)
      if (row) {
        const label = item && row.querySelector(':scope > span')
        if (label) label.innerHTML = notificationLabel(item)
        anchor = row
      } else if (item) {
        anchor.insertAdjacentHTML('beforebegin', notificationRow(item))
        anchor = anchor.previousElementSibling!
      }
    }
  }
  function renderNotifications(loading = false) {
    const list = Array.from(reminders.value.keys(), findEvent).filter((item) => item !== undefined)
    const unavailableCount = loading
      ? 0
      : [...unavailableEvents].filter((id) => reminders.value.has(id)).length
    const failed =
      storageFailed || (!loading && list.length + unavailableCount < reminders.value.size)
    const esc = ui().escape
    notificationState = { loading, failed, count: list.length, unavailableCount }
    const remove = unavailableCount
      ? `<button class="button button-outline" data-remove-unavailable>${esc(t('journal.calendar.removeUnavailable', { count: unavailableCount }))}</button>`
      : ''
    ui().openDialog(
      `<h2 id="dialog-title">${esc(t('journal.nav.savedSchedule'))}</h2><p class="dialog-copy notification-summary">${esc(notificationSummary())}</p>${list.map(notificationRow).join('')}<div class="dialog-actions">${remove}${failed ? `<button class="button button-outline" data-action="notifications">${esc(t('common.retry'))}</button>` : ''}<button class="button button-dark" data-action="goto-schedule"><span class="all-events-label">${esc(t('journal.calendar.allEvents'))}</span> ${ui().icon('arrow')}</button></div>`,
      'notifications-dialog',
      {
        key: 'notifications',
        labelKey: 'journal.nav.savedSchedule',
        render: () => {
          void notifications()
        },
      }
    )
  }
  async function notifications() {
    reminders.value = readReminders() ?? reminders.value
    unavailableEvents.clear()
    const owner = key.value
    const missing = [...reminders.value.values()].filter((id) => !findEvent(id))
    renderNotifications(missing.length > 0)
    if (!missing.length) return
    const request = version
    const controller = new AbortController()
    notificationController = controller
    try {
      for (let index = 0; index < missing.length; index += 3) {
        const batch = missing.slice(index, index + 3).filter((id) => !findEvent(id))
        if (!batch.length) continue
        const loaded = await Promise.allSettled(
          batch.map(async (id) => {
            const event = await scheduleService.getById(id, {
              signal: controller.signal,
              skipErrorToast: true,
            })
            if (publicIdKey(event.id) !== publicIdKey(id))
              throw new Error('Unexpected saved schedule detail')
            const source = resolveScheduleSourceDays(event)
            return eventModel(
              source ? { ...event, id, display_day: source.start } : { ...event, id }
            )
          })
        )
        if (
          owner !== key.value ||
          request !== version ||
          lifetime.signal.aborted ||
          controller.signal.aborted
        ) {
          return
        }
        for (const [offset, value] of loaded.entries()) {
          const id = batch[offset]!
          if (findEvent(id)) continue
          if (value.status === 'fulfilled') cacheEvents([value.value])
          else if (
            value.reason instanceof ApiError &&
            (value.reason.status === 404 || value.reason.status === 410)
          ) {
            unavailableEvents.add(publicIdKey(id))
          }
        }
      }
      reminders.value = readReminders() ?? reminders.value
      renderNotifications()
    } finally {
      if (notificationController === controller) notificationController = null
    }
  }
  function refreshReminder(button: HTMLElement) {
    const id = button.dataset['remind']!
    const saved = reminders.value.has(publicIdKey(id))
    if (button.getAttribute('aria-pressed') !== String(saved)) {
      button.setAttribute('aria-pressed', String(saved))
      const icon = button.querySelector('svg')
      if (icon) icon.outerHTML = ui().icon(saved ? 'check' : 'bell')
    }
    const label = button.querySelector('.event-remind-label')
    if (label) label.textContent = t(saved ? 'journal.actions.reminded' : 'journal.actions.remind')
    const item = findEvent(id)
    if (item) {
      button.setAttribute(
        'aria-label',
        t(saved ? 'journal.actions.removeReminderNamed' : 'journal.actions.remindNamed', {
          title: item.title,
        })
      )
    }
    return item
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
        const item = refreshReminder(button)
        const time = root.querySelector('.event-time')
        if (item && time) time.textContent = journalEventTimeLabel(item, t)
      }
    }
    if (root.classList.contains('notifications-dialog')) {
      const heading = root.querySelector('#dialog-title')
      if (heading) heading.textContent = t('journal.nav.savedSchedule')
      const summary = root.querySelector('.notification-summary')
      if (summary) summary.textContent = notificationSummary()
      const retry = root.querySelector('[data-action="notifications"]')
      if (retry) retry.textContent = t('common.retry')
      const remove = root.querySelector('[data-remove-unavailable]')
      if (remove)
        remove.textContent = t('journal.calendar.removeUnavailable', {
          count: notificationState.unavailableCount,
        })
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
      unavailableEvents.clear()
      reminders.value = readReminders() ?? new Map<string, string>()
      if (document.querySelector('#app-dialog[open]:is(.event-dialog, .notifications-dialog)')) {
        runtime.value?.UI.closeDialog(true)
      } else refreshLocalizedControls()
    },
    { flush: 'sync' }
  )
  onMounted(() => {
    window.addEventListener('storage', storageChanged, { signal: lifetime.signal })
    document.addEventListener(
      'dialogwillchange',
      () => {
        version++
        notificationController?.abort()
        notificationController = null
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
        if (target?.dataset['event']) openEvent(target.dataset['event'], target)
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
        if (
          event.target instanceof Element &&
          event.target.closest(
            '#app-dialog.notifications-dialog[open] [data-remove-unavailable]'
          ) &&
          notificationState.unavailableCount &&
          updateReminders([...unavailableEvents], false)
        ) {
          unavailableEvents.clear()
          renderNotifications()
        }
      },
      { signal: lifetime.signal }
    )
  })
  onBeforeUnmount(() => {
    notificationController?.abort()
    lifetime.abort()
  })
  const controller = { remember, reminders: computed(() => new Set(reminders.value.values())) }
  provide(journalEventsKey, controller)
  return controller
}
