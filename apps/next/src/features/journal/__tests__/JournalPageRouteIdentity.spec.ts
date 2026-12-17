import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref, shallowRef, type AsyncComponentLoader } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Router } from 'vue-router'
import JournalPage from '../JournalPage.vue'
import { journalKey } from '../context'
import { journalDialogsKey } from '../useJournalDialogs'
import { journalEventsKey } from '../useJournalEvents'
import { createJournalTestI18n } from './journalTestI18n'
import { journalRouterAt } from './journalTestRouter'

const mocks = vi.hoisted(() => ({ edition: 'archive' as 'editorial' | 'archive' }))
vi.mock('@/config/designEdition', () => ({
  get designEdition() {
    return mocks.edition
  },
}))
vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return { ...actual, createWebHistory: actual.createMemoryHistory }
})
vi.mock('@/stores', () => ({
  useAuthStore: () => ({ isAuthenticated: false }),
  useFavoritesStore: () => ({ items: [] }),
}))
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ settings: { appearancePreset: 'fluent-workspace' } }),
}))
vi.mock('@/services/authSurface', () => ({ ensureAuthStoreLoaded: vi.fn() }))
vi.mock('@/utils/modernAPIs', () => ({
  createResizeObserver: () => null,
  createVisibilityObserver: () => ({
    observe: vi.fn(),
    unobserve: vi.fn(),
    disconnect: vi.fn(),
  }),
}))
vi.mock('../useJournalData', () => ({
  useJournalData: () => ({
    posts: ref([]),
    events: ref([]),
    discussions: ref([]),
    resourceStates: ref({ posts: 'ready', events: 'ready', discussions: 'ready' }),
    loading: ref(false),
    error: ref(''),
    hasMore: ref(false),
    fixture: ref(false),
    month: ref('2026-07'),
    load: vi.fn().mockResolvedValue(undefined),
  }),
}))
vi.mock('../useJournalDialogs', () => ({ journalDialogsKey: Symbol('test-journal-dialogs') }))
vi.mock('../useJournalEvents', () => ({ journalEventsKey: Symbol('test-journal-events') }))
vi.mock('../useJournalDiscussion', () => ({
  useJournalDiscussion: () => ({ open: vi.fn() }),
}))
vi.mock('../useJournalOperationScope', () => ({
  useJournalOperationScope: () => ({ capture: () => () => true }),
}))
vi.mock('../asyncView', async () => {
  const { defineAsyncComponent } = await import('vue')
  return {
    journalAsyncView: (loader: AsyncComponentLoader) =>
      defineAsyncComponent({ loader, delay: 0, suspensible: false }),
    useJournalModuleRecovery: () => undefined,
  }
})

const wrappers: VueWrapper[] = []
const routers: Router[] = []
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  for (const router of routers.splice(0)) router.options.history.destroy()
  document.body.innerHTML = ''
})

async function renderAt(path: string) {
  const router = await journalRouterAt(path)
  routers.push(router)
  const wrapper = mount(JournalPage, {
    global: {
      plugins: [router, createJournalTestI18n('en')],
      provide: {
        [journalKey as symbol]: shallowRef(null),
        [journalDialogsKey as symbol]: { remember: vi.fn(), openPost: vi.fn() },
        [journalEventsKey as symbol]: { remember: vi.fn() },
      },
      stubs: { JournalIcon: true, JournalImage: true, HomeAtmosphere: true },
    },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return { router, wrapper }
}

const publicRoutes = [
  ['/', 'home', 'home'],
  ['/explore', 'explore', 'explore'],
  ['/EXPLORE/?q=route#results', 'explore', 'explore'],
  ['/schedule', 'schedule', 'schedule'],
  ['/Schedule/?month=2026-07&day=20#calendar', 'schedule', 'schedule'],
  ['/community', 'community', 'community'],
  ['/COMMUNITY/?category=general#threads', 'community', 'community'],
  ['/profile/favorites', 'profile-favorites', 'favorites'],
  ['/PROFILE/FAVORITES/?q=saved#collection', 'profile-favorites', 'favorites'],
] as const

describe.each(['editorial', 'archive'] as const)('%s matched Journal identity', (edition) => {
  it.each(publicRoutes)('renders %s using the matched %s route', async (path, name, page) => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt(path)
    expect(router.currentRoute.value.name).toBe(name)
    expect(router.currentRoute.value.fullPath).toBe(path)
    expect(router.currentRoute.value.params).toEqual({})
    expect(wrapper.attributes('data-journal-page')).toBe(page)
    const view = page === 'explore' || page === 'favorites' ? 'browse' : page
    await vi.waitFor(() => expect(wrapper.find(`.${edition}-${view}`).exists()).toBe(true))
  })

  it('round-trips a search for 全部 and clears only the search parameter', async () => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt('/explore?sort=popular&q=previous')
    await vi.waitFor(() => expect(wrapper.find('#explore-input').exists()).toBe(true))
    await wrapper.get('#explore-input').setValue(' 全部 ')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(router.resolve(router.currentRoute.value.fullPath).query).toEqual({
      sort: 'popular',
      q: '全部',
    })

    await wrapper.get('#explore-input').setValue('')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/explore?sort=popular')
  })

  it('keeps a pending search when sorting changes before navigation completes', async () => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt('/explore?platform=official')
    await vi.waitFor(() => expect(wrapper.find('#explore-input').exists()).toBe(true))
    const pending = Promise.withResolvers<void>()
    let waiting = false
    const removeGuard = router.beforeEach(async (to) => {
      if (to.query['q'] === 'summer' && to.query['sort'] !== 'popular') {
        waiting = true
        await pending.promise
      }
    })

    try {
      await wrapper.get('#explore-input').setValue('summer')
      await wrapper.get('form').trigger('submit')
      await vi.waitFor(() => expect(waiting).toBe(true))
      expect(router.currentRoute.value.query).toEqual({ platform: 'official' })
      await wrapper.get('select:has(option[value="popular"])').setValue('popular')
      await flushPromises()
      pending.resolve()
      await flushPromises()

      expect(router.currentRoute.value.query).toEqual({
        platform: 'official',
        q: 'summer',
        sort: 'popular',
      })
    } finally {
      pending.resolve()
      removeGuard()
      await flushPromises()
    }
  })

  it('does not restore a rejected search when sorting changes after navigation settles', async () => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt('/explore?platform=official')
    await vi.waitFor(() => expect(wrapper.find('#explore-input').exists()).toBe(true))
    const rejected = Promise.withResolvers<unknown>()
    const removeGuard = router.beforeEach((to) => (to.query['q'] === 'summer' ? false : undefined))
    const removeAfterEach = router.afterEach((to, _from, failure) => {
      if (to.query['q'] === 'summer') rejected.resolve(failure)
    })

    try {
      await wrapper.get('#explore-input').setValue('summer')
      await wrapper.get('form').trigger('submit')
      expect(await rejected.promise).toBeTruthy()
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ platform: 'official' })

      await wrapper.get('select:has(option[value="popular"])').setValue('popular')
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({
        platform: 'official',
        sort: 'popular',
      })
    } finally {
      removeGuard()
      removeAfterEach()
      await flushPromises()
    }
  })

  it('changes page identity on the same instance while preserving query and params', async () => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt('/Schedule/?month=2026-07&day=20')
    const root = wrapper.element
    expect(wrapper.attributes('data-journal-page')).toBe('schedule')
    await router.push('/COMMUNITY/?category=general&q=first#threads')
    await flushPromises()
    expect(wrapper.element).toBe(root)
    expect(wrapper.attributes('data-journal-page')).toBe('community')
    await vi.waitFor(() => expect(wrapper.find(`.${edition}-community`).exists()).toBe(true))
    await router.replace({ query: { category: 'general', q: 'second' }, hash: '#threads' })
    await nextTick()
    expect(wrapper.element).toBe(root)
    expect(wrapper.attributes('data-journal-page')).toBe('community')
    expect(router.currentRoute.value.query).toEqual({ category: 'general', q: 'second' })
    expect(router.currentRoute.value.params).toEqual({})
    expect(router.currentRoute.value.hash).toBe('#threads')
  })

  it('preserves the favorites redirect query and hash', async () => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt('/FAVORITES/?q=x#saved')
    expect(router.currentRoute.value.name).toBe('profile-favorites')
    expect(router.currentRoute.value.fullPath).toBe('/profile/favorites?q=x#saved')
    expect(wrapper.attributes('data-journal-page')).toBe('favorites')
  })

  it.each([
    ['/__journal/schedule/?journal-fixture=reference', 'schedule', 'schedule'],
    ['/__journal/community/?category=general', 'community', 'community'],
    ['/__journal/custom/?q=raw#preview', 'custom', 'community'],
  ] as const)('keeps the DEV preview parameter at %s', async (path, page, view) => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt(path)
    expect(router.currentRoute.value.params).toEqual({ page })
    expect(router.currentRoute.value.fullPath).toBe(path)
    expect(wrapper.attributes('data-journal-page')).toBe(page)
    await vi.waitFor(() => expect(wrapper.find(`.${edition}-${view}`).exists()).toBe(true))
  })

  it('keeps the home fallback for a matched non-Journal route', async () => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt('/about?source=journal#about')
    expect(router.currentRoute.value.name).toBe('about')
    expect(wrapper.attributes('data-journal-page')).toBe('home')
    expect(wrapper.find(`.${edition}-home`).exists()).toBe(true)
  })
})
