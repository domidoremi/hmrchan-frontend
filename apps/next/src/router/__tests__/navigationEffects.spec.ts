import { flushPromises, shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { isNavigationFailure, NavigationFailureType } from 'vue-router'
import { scheduleService } from '@/api/scheduleService'
import i18n, { ensureLocaleMessagesLoaded } from '@/i18n'
import type en from '@/i18n/locales/en.json'
import { applyPageMeta } from '@/utils/pageMeta'
import SchedulePage from '@/views/SchedulePage.vue'
import router from '../index'

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return { ...actual, createWebHistory: actual.createMemoryHistory }
})

vi.mock('@/utils/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/cache')>()),
  setPublicSnapshot: vi.fn().mockResolvedValue(undefined),
}))

function canonicalPath() {
  const link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')
  return link && new URL(link.href).pathname
}

it('keeps the current page metadata when returning to the schedule list is blocked', async () => {
  const path = '/schedule/018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10'
  const removeGuard = router.beforeEach((to) => (to.name === 'schedule' ? false : undefined))
  const originalHead = document.head.innerHTML
  const originalLanguage = document.documentElement.lang

  try {
    expect(await router.push(path)).toBeUndefined()
    expect(canonicalPath()).toBe(path)
    applyPageMeta({ title: 'Current live', canonicalPath: path })

    const outcome = await router.replace({ name: 'schedule' })

    expect(isNavigationFailure(outcome, NavigationFailureType.aborted)).toBe(true)
    expect(router.currentRoute.value.path).toBe(path)
    expect(canonicalPath()).toBe(path)
    expect(document.title).toContain('Current live')
  } finally {
    removeGuard()
    router.options.history.destroy()
    document.head.innerHTML = originalHead
    document.documentElement.lang = originalLanguage
  }
})

it.each(['date query', 'locale', 'locale dictionary'] as const)(
  'keeps the loaded event metadata through a %s update',
  async (update) => {
    const event = {
      id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a11',
      title: 'Current live',
      description: 'Live recording session',
      category: 'live',
      start_date: new Date(2026, 6, 20, 12).toISOString(),
      is_all_day: false,
      is_published: true,
      created_at: '2026-07-01T00:00:00Z',
    } as const
    const getById = vi.spyOn(scheduleService, 'getById').mockResolvedValue(event)
    const calendar = vi.spyOn(scheduleService, 'calendar').mockResolvedValue([])
    const originalHead = document.head.innerHTML
    const originalLanguage = document.documentElement.lang
    const originalLocale = i18n.global.locale.value
    const english = i18n.global.getLocaleMessage<typeof en>('en')
    const newScheduleLabel = 'Updated schedule label'
    let wrapper: { unmount(): void } | undefined

    try {
      const path = `/schedule/${event.id}`
      const date = '2026-07-20'
      i18n.global.locale.value = 'en'
      expect(
        await router.push({
          path,
          query: {
            month: '2026-07',
            view: 'month',
            date: update === 'date query' ? undefined : date,
          },
        })
      ).toBeUndefined()
      const page = shallowMount(SchedulePage, {
        global: { plugins: [createPinia(), i18n, router] },
      })
      wrapper = page
      await flushPromises()
      expect(page.get('h1').text()).toBe(event.title)
      expect(router.currentRoute.value.query['date']).toBe(date)

      if (update === 'locale') {
        await ensureLocaleMessagesLoaded('ja')
        i18n.global.locale.value = 'ja'
      } else if (update === 'locale dictionary') {
        i18n.global.setLocaleMessage('en', {
          ...english,
          nav: { ...english.nav, schedule: newScheduleLabel },
        })
      }
      await flushPromises()

      expect(document.documentElement.lang).toBe(update === 'locale' ? 'ja' : 'en')
      expect(i18n.global.t('nav.schedule')).toBe(
        update === 'locale dictionary'
          ? newScheduleLabel
          : i18n.global.getLocaleMessage<typeof en>(i18n.global.locale.value).nav.schedule
      )
      expect(canonicalPath()).toBe(path)
      expect(getById).toHaveBeenCalledTimes(1)
      expect({
        title: document.title,
        description: document.querySelector('meta[name="description"]')?.getAttribute('content'),
      }).toEqual({ title: expect.stringContaining(event.title), description: event.description })
    } finally {
      wrapper?.unmount()
      getById.mockRestore()
      calendar.mockRestore()
      if (update === 'locale dictionary') i18n.global.setLocaleMessage('en', english)
      i18n.global.locale.value = originalLocale
      await flushPromises()
      router.options.history.destroy()
      document.head.innerHTML = originalHead
      document.documentElement.lang = originalLanguage
    }
  }
)
