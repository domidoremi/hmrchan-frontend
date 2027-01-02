import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref, shallowRef, type AsyncComponentLoader } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { matchedRouteKey, type Router } from 'vue-router'
import JournalPage from '../JournalPage.vue'
import { journalKey, journalSavesKey } from '../context'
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
    discussionRevision: ref(0),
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

function holdSearch(router: Router, query = 'summer') {
  const pending = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const removeGuard = router.beforeEach((to) => {
    if ((to.query['q'] ?? '') !== query) return true
    removeGuard()
    started.resolve()
    return pending.promise
  })
  return {
    started: started.promise,
    release() {
      removeGuard()
      pending.resolve()
    },
  }
}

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
        [matchedRouteKey as symbol]: shallowRef(router.currentRoute.value.matched.at(-1)),
        [journalSavesKey as symbol]: { pending: new Set<string>(), capture: () => () => true },
        [journalKey as symbol]: shallowRef(null),
        [journalDialogsKey as symbol]: { remember: vi.fn(), openPost: vi.fn() },
        [journalEventsKey as symbol]: {
          remember: vi.fn(),
          reminders: shallowRef(new Set<string>()),
        },
      },
      stubs: { JournalIcon: true, JournalImage: true, HomeAtmosphere: true },
    },
  })
  wrappers.push(wrapper)
  await vi.dynamicImportSettled()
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

  it.each(['summer beach', 'summer '])('keeps a newer favorites search draft %j', async (draft) => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt('/profile/favorites?platform=official')
    const input = wrapper.get<HTMLInputElement>('#explore-input')
    const { started, release } = holdSearch(router)

    try {
      await input.setValue(' summer ')
      await wrapper.get('form').trigger('submit')
      await started
      await input.setValue(draft)
      release()
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ platform: 'official', q: 'summer' })
      expect(input.element.value).toBe(draft)

      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ platform: 'official', q: draft.trim() })
      await router.replace('/profile/favorites?q=external')
      expect(input.element.value).toBe('external')
    } finally {
      release()
      await flushPromises()
    }
  })

  it.runIf(edition === 'archive')('clears the input when removing a search chip', async () => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt('/explore?q=summer')
    await wrapper.get('.active-query-summary > button').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({})
    expect(wrapper.get<HTMLInputElement>('#explore-input').element.value).toBe('')
  })

  it.runIf(edition === 'archive').each(['summer beach', ''])(
    'applies a newer home search %j across a late update',
    async (draft) => {
      mocks.edition = edition
      const { router, wrapper } = await renderAt('/')
      const input = wrapper.get<HTMLInputElement>('.next-searchbar input')
      const { started, release } = holdSearch(router)
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        await input.setValue('summer')
        await wrapper.get('.next-searchbar').trigger('submit')
        await started
        await input.setValue(draft)
        if (!draft) await vi.advanceTimersByTimeAsync(300)
        release()
        await flushPromises()
        expect(router.currentRoute.value.query).toEqual(draft ? { q: 'summer' } : {})
        expect(input.element.value).toBe(draft)
        await vi.advanceTimersByTimeAsync(300)
        await flushPromises()
        expect(router.currentRoute.value.query).toEqual(draft ? { q: draft } : {})
      } finally {
        vi.useRealTimers()
        release()
        await flushPromises()
      }
    }
  )

  it.each([
    ['reset', '.browse-filter-row > .text-button, .archive-querybar > .text-button'],
    ...(edition === 'archive' ? [['chip', '.active-query-summary > button']] : []),
  ])('keeps newer input when clearing search via %s finishes late', async (_action, selector) => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt('/explore?q=summer')
    const input = wrapper.get<HTMLInputElement>('#explore-input')
    const { started, release } = holdSearch(router, '')
    try {
      await wrapper.get(selector).trigger('click')
      await started
      await input.setValue('winter')
      release()
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({})
      expect(input.element.value).toBe('winter')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ q: 'winter' })
      await router.replace('/explore')
      expect(input.element.value).toBe('')
    } finally {
      release()
      await flushPromises()
    }
  })

  it.runIf(edition === 'archive').each([
    ['reset', '.next-filter-selects > .text-button'],
    ['chip removal', '.active-query-summary > button'],
  ])('only schedules home input typed after a delayed %s', async (_action, selector) => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt('/?q=summer')
    const input = wrapper.get<HTMLInputElement>('.next-searchbar input')
    const { started, release } = holdSearch(router, '')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await input.setValue('before reset')
      await wrapper.get(selector).trigger('click')
      await started
      await vi.advanceTimersByTimeAsync(300)
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ q: 'summer' })
      await input.setValue('winter')
      release()
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({})
      expect(input.element.value).toBe('winter')
      await vi.advanceTimersByTimeAsync(300)
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ q: 'winter' })
    } finally {
      vi.useRealTimers()
      release()
      await flushPromises()
    }
  })

  it('keeps a pending search when sorting changes before navigation completes', async () => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt('/explore?platform=official')
    const input = wrapper.get<HTMLInputElement>('#explore-input')
    const { started, release } = holdSearch(router)

    try {
      await input.setValue('summer')
      await wrapper.get('form').trigger('submit')
      await started
      expect(router.currentRoute.value.query).toEqual({ platform: 'official' })
      await input.setValue('summer beach')
      await wrapper.get('select:has(option[value="popular"])').setValue('popular')
      await flushPromises()
      release()
      await flushPromises()

      expect(router.currentRoute.value.query).toEqual({
        platform: 'official',
        q: 'summer',
        sort: 'popular',
      })
      expect(input.element.value).toBe('summer beach')
    } finally {
      release()
      await flushPromises()
    }
  })

  it('does not restore a rejected search when sorting changes after navigation settles', async () => {
    mocks.edition = edition
    const { router, wrapper } = await renderAt('/explore?platform=official')
    await vi.waitFor(() => expect(wrapper.find('#explore-input').exists()).toBe(true))
    const rejected = Promise.withResolvers<unknown>()
    const removeGuard = router.beforeEach(
      (to) => to.query['q'] !== 'summer' || to.query['platform'] !== 'official'
    )
    const removeAfterEach = router.afterEach((to, _from, failure) => {
      if (to.query['q'] === 'summer') rejected.resolve(failure)
    })

    try {
      await wrapper.get('#explore-input').setValue('summer')
      await wrapper.get('form').trigger('submit')
      expect(await rejected.promise).toBeTruthy()
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ platform: 'official' })

      const input = wrapper.get<HTMLInputElement>('#explore-input')
      await input.setValue('unsubmitted')

      await wrapper.get('select:has(option[value="popular"])').setValue('popular')
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({
        platform: 'official',
        sort: 'popular',
      })
      expect(input.element.value).toBe('unsubmitted')
      await router.replace('/explore?q=summer')
      expect(input.element.value).toBe('summer')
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
