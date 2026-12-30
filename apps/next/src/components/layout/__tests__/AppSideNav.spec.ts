import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import AppSideNav from '../AppSideNav.vue'
import { computed } from 'vue'

const MOBILE_DOCK_QUERY = '(max-width: 960px)'

const prefetchMocks = vi.hoisted(() => ({
  journal: vi.fn(),
  profileLayout: vi.fn(),
  communityLayout: vi.fn(),
  legacyPage: vi.fn(),
  exploreData: vi.fn(),
  authorsData: vi.fn(),
}))

vi.mock('@/features/journal/JournalPage.vue', () => {
  prefetchMocks.journal()
  return { default: {} }
})
vi.mock('@/layouts/ProfileLayout.vue', () => {
  prefetchMocks.profileLayout()
  return { default: {} }
})
vi.mock('@/layouts/CommunityLayout.vue', () => {
  prefetchMocks.communityLayout()
  return { default: {} }
})
vi.mock('@/views/ExplorePage.vue', () => {
  prefetchMocks.legacyPage('explore')
  return { default: {} }
})
vi.mock('@/views/profile/ProfileSectionPage.vue', () => {
  prefetchMocks.legacyPage('favorites')
  return { default: {} }
})
vi.mock('@/views/CommunityPage.vue', () => {
  prefetchMocks.legacyPage('community')
  return { default: {} }
})
vi.mock('@/views/SchedulePage.vue', () => {
  prefetchMocks.legacyPage('schedule')
  return { default: {} }
})
vi.mock('@/utils/prefetch', () => ({
  prefetchExploreData: prefetchMocks.exploreData,
  prefetchAuthorsData: prefetchMocks.authorsData,
}))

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
  user: null as { username: string } | null,
  isAuthenticated: false,
})

vi.mock('@/stores', () => ({
  useAuthStore: () => authStoreState,
}))

vi.mock('@/services/authSurface', () => ({
  useAuthSurface: () => ({
    isAuthenticated: computed(() => authStoreState.isAuthenticated),
  }),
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
        siteNavigation: 'Site navigation',
        primaryNavigation: 'Primary navigation',
        utilityNavigation: 'Utility navigation',
      },
      nav: {
        home: 'Home',
        explore: 'Explore',
        favorites: 'Favorites',
        authors: 'Authors',
        community: 'Community',
        schedule: 'Schedule',
        about: 'About',
        profileSettings: 'Profile Settings',
      },
    },
  },
})

async function createWrapper(initialPath = '/explore') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div>home</div>' } },
      { path: '/explore', component: { template: '<div>explore</div>' } },
      { path: '/profile/favorites', component: { template: '<div>favorites</div>' } },
      { path: '/authors', component: { template: '<div>authors</div>' } },
      { path: '/community', component: { template: '<div>community</div>' } },
      { path: '/schedule', component: { template: '<div>schedule</div>' } },
      { path: '/about', component: { template: '<div>about</div>' } },
      { path: '/profile/settings', component: { template: '<div>settings</div>' } },
      { path: '/login', component: { template: '<div>login</div>' } },
    ],
  })

  await router.push(initialPath)
  await router.isReady()

  return mount(AppSideNav, {
    attachTo: document.body,
    global: {
      plugins: [router, i18n],
    },
  })
}

function stubMatchMedia(isMobile: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: query === MOBILE_DOCK_QUERY ? isMobile : false,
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

function createRect(width: number, height: number): DOMRect {
  return {
    x: 0,
    y: 0,
    top: 0,
    right: width,
    bottom: height,
    left: 0,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect
}

describe('AppSideNav', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authStoreState.user = null
    authStoreState.isAuthenticated = false
    stubMatchMedia(false)
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    )
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.classList?.contains('app-mobile-dock')) {
        return createRect(390, 88)
      }

      return createRect(48, 48)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.documentElement.style.removeProperty('--mobile-nav-height')
    document.body.innerHTML = ''
  })

  it('renders logo, primary routes, and utility routes for guests', async () => {
    const wrapper = await createWrapper('/explore')

    expect(wrapper.find('.app-side-nav__brand').attributes('title')).toBe('MomiChan')
    expect(
      wrapper
        .find('.app-side-nav__brand-mark img[src="/images/expressions/standing-sm.webp"]')
        .exists()
    ).toBe(true)
    expect(wrapper.find('nav[aria-label="Primary navigation"]').exists()).toBe(true)
    expect(wrapper.find('nav[aria-label="Utility navigation"]').exists()).toBe(false)
    const primaryLinks = wrapper.findAll('.app-side-nav__section--primary .app-side-nav__link')
    const primaryTitles = primaryLinks.map((link) => link.attributes('title'))

    expect(primaryLinks).toHaveLength(6)
    expect(primaryTitles).toContain('About')
    expect(wrapper.find('.app-side-nav__link[title="Profile Settings"]').exists()).toBe(false)
    expect(wrapper.find('.app-side-nav__link--active').attributes('title')).toBe('Explore')
  })

  it('adds the favorites route to the primary rail for authenticated users', async () => {
    authStoreState.user = { username: 'momo' }
    authStoreState.isAuthenticated = true

    const wrapper = await createWrapper('/profile/favorites')
    const primaryLinks = wrapper.findAll('.app-side-nav__section--primary .app-side-nav__link')
    const titles = primaryLinks.map((link) => link.attributes('title'))

    expect(primaryLinks).toHaveLength(7)
    expect(titles).toContain('Favorites')
    expect(wrapper.find('.app-side-nav__link--active').attributes('title')).toBe('Favorites')
  })

  it('does not duplicate profile settings in the authenticated side navigation', async () => {
    authStoreState.user = { username: 'momo' }
    authStoreState.isAuthenticated = true

    const wrapper = await createWrapper('/explore')

    expect(wrapper.find('.app-side-nav__section--utility').exists()).toBe(false)
    expect(wrapper.find('.app-side-nav__link[title="Profile Settings"]').exists()).toBe(false)
  })

  it('warms the active journal routes and their layouts from the navigation links', async () => {
    vi.resetModules()
    authStoreState.user = { username: 'momo' }
    authStoreState.isAuthenticated = true
    const wrapper = await createWrapper()

    try {
      for (const title of ['Explore', 'Favorites', 'Community', 'Schedule']) {
        const link = wrapper.get('.app-side-nav__link[title="' + title + '"]')
        await link.trigger('mouseenter')
        await link.trigger('focus')
        await vi.dynamicImportSettled()
      }

      expect(prefetchMocks.journal).toHaveBeenCalledOnce()
      expect(prefetchMocks.profileLayout).toHaveBeenCalledOnce()
      expect(prefetchMocks.communityLayout).toHaveBeenCalledOnce()
      expect(prefetchMocks.legacyPage).not.toHaveBeenCalled()
      expect(prefetchMocks.exploreData).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('renders the mobile floating dock with six primary routes and syncs its height', async () => {
    stubMatchMedia(true)
    const wrapper = await createWrapper('/community')
    await nextTick()

    const mobileLinks = wrapper.findAll('.app-mobile-dock__link')
    const titles = mobileLinks.map((link) => link.attributes('title'))

    expect(mobileLinks).toHaveLength(6)
    expect(titles).toEqual(['Home', 'Explore', 'Authors', 'Community', 'Schedule', 'About'])
    expect(wrapper.find('.app-mobile-dock__link--active').attributes('title')).toBe('Community')
    expect(document.documentElement.style.getPropertyValue('--mobile-nav-height')).toBe('88px')
  })
})
