import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, reactive } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import vClickOutside from '@/directives/clickOutside'
import Dialog from '@/components/ui/Dialog.vue'

vi.mock('@/components/ui/Avatar.vue', () => ({
  default: {
    name: 'Avatar',
    props: ['src', 'alt', 'fallback'],
    template: `
      <span class="ui-avatar">
        <img v-if="src" :src="src" :alt="alt" />
        <span v-else>{{ fallback }}</span>
      </span>
    `,
  },
}))

import AppNavbar from '../AppNavbar.vue'

const appNavbarSource = readFileSync(
  resolve(process.cwd(), 'src/components/layout/AppNavbar.vue'),
  'utf8'
)
const appNavbarStyles = readFileSync(
  resolve(process.cwd(), 'src/styles/components/app-navbar.css'),
  'utf8'
)

const MOBILE_NAV_QUERY = '(max-width: 960px)'
const navbarMocks = vi.hoisted(() => {
  const idleTasks: Array<{ task: () => void; cancel: ReturnType<typeof vi.fn> }> = []
  const prefetchExploreDataMock = vi.fn()
  const prefetchAuthorsDataMock = vi.fn()
  const scheduleDOMUpdateMock = vi.fn<typeof import('@/utils/performance').scheduleDOMUpdate>()
  const runWhenIdleMock = vi.fn((task: () => void) => {
    const cancel = vi.fn()
    idleTasks.push({ task, cancel })
    return cancel
  })

  return {
    idleTasks,
    prefetchExploreDataMock,
    prefetchAuthorsDataMock,
    scheduleDOMUpdateMock,
    runWhenIdleMock,
  }
})

vi.mock('pinia', async () => {
  const actual = await vi.importActual<typeof import('pinia')>('pinia')
  const vue = await vi.importActual<typeof import('vue')>('vue')

  return {
    ...actual,
    storeToRefs: (store: Record<string, unknown>) => {
      const refs: Record<string, unknown> = {}
      for (const key of Object.keys(store)) {
        if (typeof store[key] === 'function') continue
        refs[key] = vue.toRef(store, key)
      }
      return refs
    },
  }
})

const authStoreState = reactive({
  user: null as { username: string; full_name?: string | null; email?: string } | null,
  isAuthenticated: false,
  logout: vi.fn(),
})

const settingsStoreState = reactive({
  settings: {
    enableAnimations: true,
  },
})

const scheduleStoreState = reactive({
  hasNew: false,
  checkForNew: vi.fn(),
})

vi.mock('@/stores', () => ({
  useAuthStore: () => authStoreState,
  useSettingsStore: () => settingsStoreState,
}))

vi.mock('@/services/authSurface', () => ({
  useAuthSurface: () => ({
    user: computed(() => authStoreState.user),
    isAuthenticated: computed(() => authStoreState.isAuthenticated),
  }),
  logoutFromAuthSurface: () => authStoreState.logout(),
}))

vi.mock('@/stores/schedule', () => ({
  useScheduleStore: () => scheduleStoreState,
}))

vi.mock('@/composables/useUserAvatar', () => ({
  useUserAvatar: () => ({
    avatarUrl: computed(() => '/images/avatar.webp'),
  }),
  preloadUserAvatar: vi.fn(),
}))

vi.mock('@/utils/prefetch', () => ({
  prefetchExploreData: navbarMocks.prefetchExploreDataMock,
  prefetchAuthorsData: navbarMocks.prefetchAuthorsDataMock,
}))

vi.mock('@/utils/performance', () => ({
  runWhenIdle: navbarMocks.runWhenIdleMock,
  prefersReducedMotion: () => false,
  scheduleDOMUpdate: navbarMocks.scheduleDOMUpdateMock,
  throttleRAF: (fn: (...args: unknown[]) => void) => {
    const wrapped = (...args: unknown[]) => fn(...args)
    ;(wrapped as typeof wrapped & { cancel?: () => void }).cancel = vi.fn()
    return wrapped
  },
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      app: {
        name: 'MomiChan',
      },
      common: {
        search: 'Search',
        close: 'Close',
        siteNavigation: 'Site navigation',
        primaryNavigation: 'Primary navigation',
      },
      spatial: {
        directory: 'Directory',
      },
      home: {
        hero: {
          primaryAction: 'Start Exploring',
        },
      },
      nav: {
        home: 'Home',
        explore: 'Explore',
        favorites: 'Favorites',
        authors: 'Authors',
        community: 'Community',
        schedule: 'Schedule',
        about: 'About',
        settings: 'Settings',
        login: 'Login',
        profile: 'Profile',
        logout: 'Logout',
        profileSettings: 'Profile Settings',
      },
      profile: {
        summary: 'Account summary',
        securityHubTitle: 'Security Center',
        tabs: {
          notifications: 'Notifications',
        },
      },
    },
  },
})

async function createWrapper(initialPath = '/') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div>home</div>' } },
      { path: '/explore', component: { template: '<div>explore</div>' } },
      { path: '/search', component: { template: '<div>search</div>' } },
      { path: '/post/:id', name: 'post-detail', component: { template: '<div>post detail</div>' } },
      { path: '/favorites', component: { template: '<div>favorites</div>' } },
      { path: '/authors', component: { template: '<div>authors</div>' } },
      { path: '/community', component: { template: '<div>community</div>' } },
      { path: '/schedule', component: { template: '<div>schedule</div>' } },
      { path: '/about', component: { template: '<div>about</div>' } },
      { path: '/profile', component: { template: '<div>profile</div>' } },
      { path: '/profile/settings', component: { template: '<div>profile settings</div>' } },
      {
        path: '/profile/notifications',
        component: { template: '<div>profile notifications</div>' },
      },
      { path: '/profile/security', component: { template: '<div>profile security</div>' } },
      { path: '/login', component: { template: '<div>login</div>' } },
      { path: '/:pathMatch(.*)*', component: { template: '<div>fallback</div>' } },
    ],
  })

  await router.push(initialPath)
  await router.isReady()

  const wrapper = mount(AppNavbar, {
    attachTo: document.body,
    props: {
      chromeless: true,
    },
    global: {
      plugins: [router, i18n],
      directives: {
        'click-outside': vClickOutside,
      },
      stubs: {
        SpatialDirectory: true,
        transition: true,
        AnimatedIcon: {
          template: '<span aria-hidden="true" />',
        },
        Avatar: {
          props: ['src', 'alt', 'fallback'],
          template: `
            <span class="ui-avatar">
              <img v-if="src" :src="src" :alt="alt" />
              <span v-else>{{ fallback }}</span>
            </span>
          `,
        },
        Separator: {
          template: '<hr />',
        },
        SettingsPanel: {
          props: ['externalScroll'],
          template:
            '<div class="settings-panel-stub" :data-external-scroll="String(externalScroll)"><button type="button" class="settings-panel-focus">Settings panel</button></div>',
        },
      },
    },
  })

  mountedWrappers.push(wrapper)
  return { wrapper, router }
}

const mountedWrappers: Array<VueWrapper> = []

function stubMatchMedia(isMobile: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: query === MOBILE_NAV_QUERY ? isMobile : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  )
}

function setNavigatorOnline(online: boolean) {
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value: online,
  })
}

function setDocumentVisibilityState(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  })
}

describe('AppNavbar', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    navbarMocks.idleTasks.length = 0
    navbarMocks.runWhenIdleMock.mockClear()
    navbarMocks.prefetchExploreDataMock.mockClear()
    navbarMocks.prefetchAuthorsDataMock.mockClear()
    navbarMocks.scheduleDOMUpdateMock.mockReset().mockImplementation((read, write) => write(read()))
    authStoreState.user = null
    authStoreState.isAuthenticated = false
    authStoreState.logout.mockClear()
    scheduleStoreState.hasNew = false
    scheduleStoreState.checkForNew.mockClear()
    stubMatchMedia(false)
    setNavigatorOnline(true)
    setDocumentVisibilityState('visible')
  })

  it('keeps navbar presentation in an external scoped stylesheet', () => {
    expect(appNavbarSource).toContain(
      '<style scoped src="../../styles/components/app-navbar.css"></style>'
    )
    expect(appNavbarSource).not.toContain('<style scoped>\n')
    expect(appNavbarStyles).toContain('.navbar {')
    expect(appNavbarStyles).toContain('.nav-action-btn {')
    expect(appNavbarStyles).toContain('.route-dropdown {')
    expect(appNavbarStyles).toContain('@media (max-width: 960px)')
  })

  afterEach(() => {
    while (mountedWrappers.length > 0) {
      const wrapper = mountedWrappers.pop()
      try {
        wrapper?.unmount()
      } catch {
        // ignore wrappers already unmounted inside the test body
      }
    }
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('closes settings dropdown when clicking outside', async () => {
    const { wrapper } = await createWrapper()

    const settingsButton = wrapper.find('button[aria-label="Settings"]')
    await settingsButton.trigger('click')
    await nextTick()

    expect(wrapper.find('#navbar-settings-panel').exists()).toBe(true)

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()

    expect(wrapper.find('#navbar-settings-panel').exists()).toBe(false)

    wrapper.unmount()
  })

  it('expands desktop search before routing and submits the typed query', async () => {
    const { wrapper, router } = await createWrapper()

    const searchForm = wrapper.find('.nav-search-shell')
    expect(searchForm.exists()).toBe(true)

    await searchForm.trigger('submit')
    await nextTick()

    expect(router.currentRoute.value.fullPath).toBe('/')
    expect(searchForm.classes()).toContain('nav-search-shell--expanded')

    const searchInput = wrapper.find('#navbar-desktop-search')
    await searchInput.setValue('momo')
    await searchForm.trigger('submit')
    await flushPromises()
    await nextTick()

    expect(router.currentRoute.value.fullPath).toBe('/search?q=momo')

    wrapper.unmount()
  })

  it.each([
    { isComposing: true, keyCode: 27 },
    { isComposing: false, keyCode: 229 },
  ])('preserves desktop search during IME Escape ($isComposing, $keyCode)', async (eventInit) => {
    const { wrapper, router } = await createWrapper()
    const searchForm = wrapper.get('.nav-search-shell')
    const searchInput = wrapper.get<HTMLInputElement>('#navbar-desktop-search')
    await searchInput.setValue('未提交的草稿')
    searchInput.element.focus()
    await nextTick()
    expect(searchForm.classes()).toContain('nav-search-shell--expanded')

    const event = new KeyboardEvent('keydown', {
      ...eventInit,
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    searchInput.element.dispatchEvent(event)
    await nextTick()

    expect.soft(event.defaultPrevented).toBe(false)
    expect.soft(searchInput.element.value).toBe('未提交的草稿')
    expect.soft(document.activeElement).toBe(searchInput.element)
    expect.soft(searchForm.classes()).toContain('nav-search-shell--expanded')
    expect.soft(router.currentRoute.value.fullPath).toBe('/')
  })

  it.each([
    { initialPath: '/search?q=momo', restoredQuery: 'momo', expanded: true },
    { initialPath: '/search', restoredQuery: '', expanded: false },
  ])('restores the route query on desktop search Escape ($initialPath)', async (testCase) => {
    const { wrapper, router } = await createWrapper(testCase.initialPath)
    const searchForm = wrapper.get('.nav-search-shell')
    const searchInput = wrapper.get<HTMLInputElement>('#navbar-desktop-search')
    await searchInput.setValue('未提交的草稿')
    searchInput.element.focus()
    await nextTick()
    expect(searchForm.classes()).toContain('nav-search-shell--expanded')

    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    searchInput.element.dispatchEvent(event)
    await nextTick()

    expect(event.defaultPrevented).toBe(true)
    expect(searchInput.element.value).toBe(testCase.restoredQuery)
    expect(document.activeElement).toBe(searchInput.element)
    expect(searchForm.classes().includes('nav-search-shell--expanded')).toBe(testCase.expanded)
    expect(router.currentRoute.value.fullPath).toBe(testCase.initialPath)
  })

  it('renders the desktop transparent shell without top-level route links', async () => {
    const { wrapper } = await createWrapper()

    expect(wrapper.find('.brand-mark').exists()).toBe(false)
    expect(wrapper.find('.brand-tagline').exists()).toBe(false)
    expect(wrapper.find('.navbar-brand').exists()).toBe(false)
    expect(wrapper.find('.navbar-shell').exists()).toBe(true)
    expect(wrapper.find('.navbar-shell--actions-only').exists()).toBe(true)
    expect(wrapper.find('.glass-navbar').exists()).toBe(false)
    expect(wrapper.find('.navbar-links').exists()).toBe(false)
    expect(wrapper.find('.mobile-nav').exists()).toBe(false)
    expect(wrapper.find('.navbar-cta').exists()).toBe(false)

    wrapper.unmount()
  })

  it('adds the post-detail chromeless class on post routes', async () => {
    const { wrapper } = await createWrapper('/post/post-1')

    expect(wrapper.classes()).toContain('navbar--chromeless')
    expect(wrapper.classes()).toContain('navbar--post-detail')

    wrapper.unmount()
  })

  it('keeps brand and omits the legacy mobile route trigger', async () => {
    stubMatchMedia(true)
    const { wrapper } = await createWrapper()

    expect(wrapper.find('.navbar-brand .brand-name').text()).toContain('MomiChan')
    expect(
      wrapper.find('.navbar-brand__logo img[src="/images/expressions/standing-sm.webp"]').exists()
    ).toBe(true)
    expect(appNavbarStyles).toContain('min-block-size: var(--ui-action-size, 2.75rem)')
    expect(appNavbarStyles).toContain('inline-size: var(--ui-action-size, 2.75rem)')
    expect(wrapper.find('.navbar-shell--actions-only').exists()).toBe(false)
    expect(wrapper.find('.navbar-cta').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="Primary navigation"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it.each([
    { menu: 'settings', mobile: false, trigger: 'Settings', target: '.settings-panel-focus' },
    { menu: 'user', mobile: false, trigger: 'Profile', target: '.user-menu-card' },
    { menu: 'settings', mobile: true, trigger: 'Settings', target: '.settings-panel-focus' },
    { menu: 'user', mobile: true, trigger: 'Profile', target: '.user-menu-card' },
  ])('focuses the $menu dropdown after positioning (mobile: $mobile)', async (testCase) => {
    const { scheduleDOMUpdate } =
      await vi.importActual<typeof import('@/utils/performance')>('@/utils/performance')
    navbarMocks.scheduleDOMUpdateMock.mockImplementation(scheduleDOMUpdate)
    stubMatchMedia(testCase.mobile)
    authStoreState.isAuthenticated = true
    authStoreState.user = { username: 'test-user' }
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.isConnected ? this.parentElement : null
    })
    const nativeFocus = HTMLElement.prototype.focus
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
      this: HTMLElement,
      options?: FocusOptions
    ) {
      if (getComputedStyle(this).visibility !== 'hidden') nativeFocus.call(this, options)
    })
    const { wrapper } = await createWrapper()
    const trigger = wrapper.get<HTMLButtonElement>(`button[aria-label="${testCase.trigger}"]`)
    trigger.element.focus()
    await trigger.trigger('click')

    const dropdown = wrapper.get<HTMLElement>(
      testCase.menu === 'settings' ? '#navbar-settings-panel' : '#navbar-user-menu'
    )
    expect(dropdown.attributes('data-positioned')).toBe(String(testCase.mobile))
    expect(dropdown.element.style.visibility).toBe(testCase.mobile ? '' : 'hidden')
    expect(document.activeElement).toBe(
      testCase.mobile ? dropdown.get(testCase.target).element : trigger.element
    )

    await vi.advanceTimersByTimeAsync(48)

    expect(dropdown.attributes('data-positioned')).toBe('true')
    expect(document.activeElement).toBe(dropdown.get(testCase.target).element)
  })

  it('closes settings dropdown on Escape and restores focus to the trigger', async () => {
    const { wrapper } = await createWrapper()

    const settingsButton = wrapper.find('button[aria-label="Settings"]')
    await settingsButton.trigger('click')
    await nextTick()

    const panelButton = wrapper.find('.settings-panel-focus')
    ;(panelButton.element as HTMLButtonElement).focus()
    expect(document.activeElement).toBe(panelButton.element)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    await nextTick()

    expect(wrapper.find('#navbar-settings-panel').exists()).toBe(false)
    expect(document.activeElement).toBe(settingsButton.element)

    wrapper.unmount()
  })

  it.each([
    { isComposing: true, keyCode: 27 },
    { isComposing: false, keyCode: 229 },
  ])('keeps settings open during composition ($isComposing, $keyCode)', async (eventInit) => {
    const { wrapper } = await createWrapper()
    await wrapper.get('button[aria-label="Settings"]').trigger('click')
    await vi.advanceTimersByTimeAsync(48)

    const panelButton = wrapper.get<HTMLButtonElement>('.settings-panel-focus')
    panelButton.element.focus()
    const event = new KeyboardEvent('keydown', {
      ...eventInit,
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    panelButton.element.dispatchEvent(event)
    await nextTick()

    expect(wrapper.find('#navbar-settings-panel').exists()).toBe(true)
    expect(document.activeElement).toBe(panelButton.element)
    expect(event.defaultPrevented).toBe(false)

    panelButton.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    )
    await nextTick()
    expect(wrapper.find('#navbar-settings-panel').exists()).toBe(false)
  })

  it.each([false, true])(
    'keeps settings open below a dialog (positioned before dialog: %s)',
    async (positionedBeforeDialog) => {
      const { scheduleDOMUpdate } =
        await vi.importActual<typeof import('@/utils/performance')>('@/utils/performance')
      navbarMocks.scheduleDOMUpdateMock.mockImplementation(scheduleDOMUpdate)
      const { wrapper } = await createWrapper()
      await wrapper.get('button[aria-label="Settings"]').trigger('click')
      if (positionedBeforeDialog) await vi.advanceTimersByTimeAsync(48)

      const dialog = mount(Dialog, {
        attachTo: document.body,
        props: { isOpen: true, closeOnEscape: false, showClose: false },
        global: { plugins: [i18n], stubs: { transition: true } },
      })
      mountedWrappers.push(dialog)
      await vi.advanceTimersByTimeAsync(48)
      const dialogElement = document.querySelector('.ui-dialog-overlay [role="dialog"]')
      expect(dialogElement?.contains(document.activeElement)).toBe(true)

      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
      await nextTick()

      expect(wrapper.find('#navbar-settings-panel').exists()).toBe(true)
      expect(dialog.emitted('update:isOpen')).toBeUndefined()

      await dialog.setProps({ isOpen: false })
      await vi.advanceTimersByTimeAsync(32)
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await nextTick()

      expect(wrapper.find('#navbar-settings-panel').exists()).toBe(false)
    }
  )

  it('does not move focus into a dropdown closed before positioning completes', async () => {
    const { scheduleDOMUpdate } =
      await vi.importActual<typeof import('@/utils/performance')>('@/utils/performance')
    navbarMocks.scheduleDOMUpdateMock.mockImplementation(scheduleDOMUpdate)
    const { wrapper } = await createWrapper()
    const trigger = wrapper.get<HTMLButtonElement>('button[aria-label="Settings"]')
    trigger.element.focus()
    await trigger.trigger('click')
    await trigger.trigger('click')

    await vi.advanceTimersByTimeAsync(48)

    expect(wrapper.find('#navbar-settings-panel').exists()).toBe(false)
    expect(document.activeElement).toBe(trigger.element)
  })

  it('passes external scrolling mode to the navbar settings panel', async () => {
    const { wrapper } = await createWrapper()

    await wrapper.get('button[aria-label="Settings"]').trigger('click')
    await nextTick()

    expect(
      wrapper.find('.settings-panel-stub').attributes('data-external-scroll')
    ).not.toBeUndefined()

    wrapper.unmount()
  })

  it('keeps the navbar visible while the settings panel is open during scroll', async () => {
    const { wrapper } = await createWrapper()

    await wrapper.get('button[aria-label="Settings"]').trigger('click')
    await nextTick()

    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      value: 240,
    })
    window.dispatchEvent(new Event('scroll'))
    await nextTick()

    expect(wrapper.classes()).not.toContain('navbar-hidden')

    wrapper.unmount()
  })

  it('cancels pending idle prefetch on route change and only executes once per visible cycle', async () => {
    authStoreState.isAuthenticated = true
    authStoreState.user = { username: 'momo', email: 'momo@example.com' }
    const { wrapper, router } = await createWrapper()

    await vi.advanceTimersByTimeAsync(8000)
    expect(navbarMocks.runWhenIdleMock).toHaveBeenCalledTimes(1)
    expect(navbarMocks.idleTasks).toHaveLength(1)

    await router.push('/search')
    await nextTick()

    expect(navbarMocks.idleTasks[0]?.cancel).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(8000)
    expect(navbarMocks.runWhenIdleMock).toHaveBeenCalledTimes(2)

    navbarMocks.idleTasks[1]?.task()
    await nextTick()

    expect(navbarMocks.prefetchExploreDataMock).toHaveBeenCalledTimes(1)
    expect(navbarMocks.prefetchAuthorsDataMock).toHaveBeenCalledTimes(1)

    await router.push('/')
    await nextTick()
    await vi.advanceTimersByTimeAsync(8000)

    expect(navbarMocks.runWhenIdleMock).toHaveBeenCalledTimes(2)

    wrapper.unmount()
  })

  it('cancels pending idle prefetch while hidden and reschedules after becoming visible again', async () => {
    authStoreState.isAuthenticated = true
    authStoreState.user = { username: 'momo', email: 'momo@example.com' }
    const { wrapper } = await createWrapper()

    await vi.advanceTimersByTimeAsync(8000)
    expect(navbarMocks.runWhenIdleMock).toHaveBeenCalledTimes(1)
    expect(navbarMocks.idleTasks).toHaveLength(1)

    setDocumentVisibilityState('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()

    expect(navbarMocks.idleTasks[0]?.cancel).toHaveBeenCalledTimes(1)

    setDocumentVisibilityState('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    await vi.advanceTimersByTimeAsync(8000)

    expect(navbarMocks.runWhenIdleMock).toHaveBeenCalledTimes(2)

    navbarMocks.idleTasks[1]?.task()
    await nextTick()

    expect(navbarMocks.prefetchExploreDataMock).toHaveBeenCalledTimes(1)
    expect(navbarMocks.prefetchAuthorsDataMock).toHaveBeenCalledTimes(1)

    wrapper.unmount()
  })

  it('schedules idle prefetch after the browser comes back online', async () => {
    authStoreState.isAuthenticated = true
    authStoreState.user = { username: 'momo', email: 'momo@example.com' }
    setNavigatorOnline(false)
    const { wrapper } = await createWrapper()

    await vi.advanceTimersByTimeAsync(8000)
    expect(navbarMocks.runWhenIdleMock).not.toHaveBeenCalled()

    setNavigatorOnline(true)
    window.dispatchEvent(new Event('online'))
    await nextTick()
    await vi.advanceTimersByTimeAsync(8000)

    expect(navbarMocks.runWhenIdleMock).toHaveBeenCalledTimes(1)

    navbarMocks.idleTasks[0]?.task()
    await nextTick()

    expect(navbarMocks.prefetchExploreDataMock).toHaveBeenCalledTimes(1)
    expect(navbarMocks.prefetchAuthorsDataMock).toHaveBeenCalledTimes(1)

    wrapper.unmount()
  })

  it('cancels pending idle prefetch on unmount', async () => {
    authStoreState.isAuthenticated = true
    authStoreState.user = { username: 'momo', email: 'momo@example.com' }
    const { wrapper } = await createWrapper()

    await vi.advanceTimersByTimeAsync(8000)
    expect(navbarMocks.runWhenIdleMock).toHaveBeenCalledTimes(1)

    wrapper.unmount()

    expect(navbarMocks.idleTasks[0]?.cancel).toHaveBeenCalledTimes(1)
  })

  it('keeps the user menu open when opening profile links outside the current tab', async () => {
    authStoreState.isAuthenticated = true
    authStoreState.user = { username: 'momo', email: 'momo@example.com' }
    const { wrapper, router } = await createWrapper('/search?q=anime')
    await wrapper.get('.nav-user-btn').trigger('click')
    await nextTick()

    const links = wrapper.findAll('#navbar-user-menu .user-menu-card')
    expect(links).toHaveLength(4)
    for (const link of links) {
      // Suppress jsdom navigation only after RouterLink and the menu have handled the click.
      link.element.addEventListener('click', (event) => event.preventDefault(), { once: true })
      await link.trigger('click', { metaKey: true })
      expect(wrapper.find('#navbar-user-menu').exists()).toBe(true)
    }
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/search?q=anime')

    wrapper.get<HTMLAnchorElement>('#navbar-user-menu a[href="/profile"]').element.click()
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/profile')
    expect(wrapper.find('#navbar-user-menu').exists()).toBe(false)
  })

  it('uses deterministic profile return links inside the authenticated user menu', async () => {
    authStoreState.isAuthenticated = true
    authStoreState.user = { username: 'momo', email: 'momo@example.com' }

    const { wrapper } = await createWrapper('/search?q=anime')

    await wrapper.get('.nav-user-btn').trigger('click')
    await nextTick()

    const userMenuLinks = wrapper.findAll('#navbar-user-menu .user-menu-card')
    const hrefs = userMenuLinks.map((link) => decodeURIComponent(link.attributes('href') ?? ''))

    expect(hrefs).toContain('/profile')
    expect(hrefs).toContain('/profile/settings?returnTo=/search?q=anime')
    expect(hrefs).toContain('/profile/notifications?returnTo=/search?q=anime')
    expect(hrefs).toContain('/profile/security?returnTo=/search?q=anime')
  })
})
