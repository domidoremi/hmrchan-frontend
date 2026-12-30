import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { shallowRef } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { scheduleService, type ScheduleListResponse } from '@/api/scheduleService'
import { journalKey, journalSavesKey } from '../context'
import JournalPage from '../JournalPage.vue'
import { journalDateLabel } from '../localizedDate'
import { journalDialogsKey } from '../useJournalDialogs'
import { journalEventsKey } from '../useJournalEvents'
import { createJournalTestI18n } from './journalTestI18n'

const mocks = vi.hoisted(() => ({ edition: 'editorial' as 'editorial' | 'archive' }))
vi.mock('@/config/designEdition', () => ({
  get designEdition() {
    return mocks.edition
  },
}))
vi.mock('@/api/scheduleService', () => ({ scheduleService: { list: vi.fn() } }))
vi.mock('@/stores', () => ({
  useAuthStore: () => ({ isAuthenticated: false }),
  useFavoritesStore: () => ({ items: [] }),
  useToastStore: () => ({ error: vi.fn(), success: vi.fn() }),
}))
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ settings: { appearancePreset: 'fluent-workspace' } }),
}))

const month = '2026-07'
const counts =
  '.editorial-page-heading h1 > em, .schedule-page-tools .text-button:first-child span, .archive-calendar-inspector .meta-count'
let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.mocked(scheduleService.list).mockReset()
})

describe.each(['editorial', 'archive'] as const)('%s schedule', (edition) => {
  it('does not show empty data until the requested month succeeds after retry', async () => {
    mocks.edition = edition
    const first = Promise.withResolvers<ScheduleListResponse>()
    const retry = Promise.withResolvers<ScheduleListResponse>()
    vi.mocked(scheduleService.list)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(retry.promise)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/schedule', name: 'schedule', component: JournalPage }],
    })
    await router.push({ name: 'schedule', query: { month, day: '1' } })
    const i18n = createJournalTestI18n('en')
    const view = mount(JournalPage, {
      global: {
        plugins: [router, i18n],
        provide: {
          [journalSavesKey as symbol]: { pending: new Set<string>(), capture: () => () => true },
          [journalKey as symbol]: shallowRef(null),
          [journalDialogsKey as symbol]: { remember: vi.fn() },
          [journalEventsKey as symbol]: {
            remember: vi.fn(),
            reminders: shallowRef(new Set<string>()),
          },
        },
      },
    })
    wrapper = view
    await vi.waitFor(() => expect(view.find(`.${edition}-schedule`).exists()).toBe(true))
    const day = view.get('[data-day="1"]')
    const dayContext = day.find('.month-day-context')
    const dayLabel = () => (dayContext.exists() ? dayContext.text() : day.attributes('aria-label'))
    const date = journalDateLabel(month + '-01', 'en')
    expect(view.text()).toContain(i18n.global.t('common.loading'))

    first.reject(new Error('Month unavailable'))
    await flushPromises()

    const status = view.get('[role="status"]')
    expect(status.text()).toContain(i18n.global.t('common.loadingFailed'))
    const retryButton = status.get('button')
    expect(retryButton.text()).toBe(i18n.global.t('common.retry'))
    expect(view.text()).not.toContain(i18n.global.t('journal.states.noEvents'))
    expect(view.findAll(counts)).toHaveLength(0)
    expect(dayLabel()).toBe(date)

    await retryButton.trigger('click')
    expect(scheduleService.list).toHaveBeenCalledTimes(2)
    expect(scheduleService.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ month, cursor: null }),
      expect.anything()
    )
    expect(view.text()).toContain(i18n.global.t('common.loading'))
    expect(view.text()).not.toContain(i18n.global.t('common.loadingFailed'))
    expect(view.text()).not.toContain(i18n.global.t('journal.states.noEvents'))
    expect(view.findAll(counts)).toHaveLength(0)
    expect(dayLabel()).toBe(date)

    retry.resolve({ items: [], has_more: false, next_cursor: null, calendar_month: month })
    await flushPromises()

    expect(view.get('.empty-state').text()).toContain(i18n.global.t('journal.states.noEvents'))
    expect(view.text()).not.toContain(i18n.global.t('common.loading'))
    expect(view.findAll(counts).map((node) => Number(node.text()))).toEqual(
      edition === 'editorial' ? [0, 0] : [0]
    )
    expect(dayLabel()).toBe(i18n.global.t('journal.calendar.dayLabel', { date, count: 0 }))
    expect(router.currentRoute.value.query).toEqual({ month, day: '1' })
  })
})
