import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia, disposePinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import JournalShell from '../JournalShell.vue'
import AccountNavigation from '../AccountNavigation.vue'
import { createJournalTestI18n } from './journalTestI18n'
import { journalRouterAt as routerAt } from './journalTestRouter'

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return { ...actual, createWebHistory: actual.createMemoryHistory }
})

const mocks = vi.hoisted(() => ({
  edition: 'editorial' as 'editorial' | 'archive',
  auth: { isAuthenticated: true, user: { id: 'user', username: '作者原姓名' } },
  createRuntime: vi.fn(),
  refresh: vi.fn(),
  setMotion: vi.fn(),
  transition: vi.fn(),
  mount: vi.fn(),
}))
vi.mock('@/config/designEdition', () => ({
  get designEdition() {
    return mocks.edition
  },
}))
vi.mock('@/stores', async () => {
  const { useToastStore } = await import('@/stores/toast')
  return { useAuthStore: () => mocks.auth, useToastStore }
})
vi.mock('../runtime', () => ({ createJournalRuntime: mocks.createRuntime }))
vi.mock('../useJournalDialogs', () => ({ useJournalDialogs: () => undefined }))
vi.mock('../useJournalEvents', () => ({ useJournalEvents: () => undefined }))
const wrappers: VueWrapper[] = []
let pinia: Pinia
beforeEach(() => {
  pinia = createPinia()
  vi.clearAllMocks()
  vi.stubGlobal(
    'matchMedia',
    vi.fn((media: string) => ({
      matches: false,
      media,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  )
  mocks.createRuntime.mockReturnValue({
    getMotion: () => 'full',
    setMotion: mocks.setMotion,
    refreshLocalizedControls: mocks.refresh,
    transition: mocks.transition,
    mount: mocks.mount,
    dispose: vi.fn(),
  })
})
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  disposePinia(pinia)
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe.each(['editorial', 'archive'] as const)('%s public navigation language', (edition) => {
  it.each([
    ['/explore/', 'explore', '/explore'],
    ['/EXPLORE/?q=needle#results', 'explore', '/explore'],
    ['/Schedule/?month=2026-07#calendar', 'schedule', '/schedule'],
    ['/COMMUNITY/', 'community', '/community'],
    ['/profile/favorites/', 'favorites', '/profile/favorites'],
    ['/PROFILE/FAVORITES/?q=saved#records', 'favorites', '/profile/favorites'],
    ['/FAVORITES/?q=saved#records', 'favorites', '/profile/favorites'],
  ])('keeps Journal chrome and active navigation for %s', async (path, page, destination) => {
    mocks.edition = edition
    const router = await routerAt(path)
    const wrapper = mount(JournalShell, {
      global: {
        plugins: [router, createJournalTestI18n('en'), pinia],
        stubs: { JournalIcon: true },
      },
    })
    wrappers.push(wrapper)
    expect(document.body.dataset['page']).toBe(page)
    expect(wrapper.get('main').classes()).not.toContain('journal-legacy')
    expect(wrapper.find('.account-navigation').exists()).toBe(false)
    for (const selector of ['.desktop-navigation', '.mobile-navigation']) {
      const links = wrapper.findAll(`${selector} a[aria-current="page"]`)
      expect(links).toHaveLength(1)
      expect(links[0]!.attributes('href')).toBe(destination)
      expect(links[0]!.classes()).toContain('active')
    }
  })

  it.each(['/profile/', '/PROFILE/SECURITY/', '/Profile/History/?page=2'])(
    'keeps account navigation for the matched profile route %s',
    async (path) => {
      mocks.edition = edition
      const router = await routerAt(path)
      const wrapper = mount(JournalShell, {
        global: {
          plugins: [router, createJournalTestI18n('en'), pinia],
          stubs: { JournalIcon: true },
        },
      })
      wrappers.push(wrapper)
      expect(wrapper.get('main').classes()).toContain('account-workspace')
      expect(wrapper.find('.account-navigation').exists()).toBe(true)
      expect(document.body.dataset['page']).toBe('other')
    }
  )

  it.each(['/profile-unknown', '/profile/does-not-exist'])(
    'keeps the unknown route %s outside Journal and account navigation',
    async (path) => {
      mocks.edition = edition
      const router = await routerAt(path)
      const wrapper = mount(JournalShell, {
        global: {
          plugins: [router, createJournalTestI18n('en'), pinia],
          stubs: { JournalIcon: true },
        },
      })
      wrappers.push(wrapper)
      expect(router.currentRoute.value.name).toBe('not-found')
      expect(document.body.dataset['page']).toBe('other')
      expect(wrapper.get('main').classes()).toContain('journal-legacy')
      expect(wrapper.find('.account-navigation').exists()).toBe(false)
    }
  )

  it('updates the existing shell across favorites, account, unknown and DEV fixture routes', async () => {
    mocks.edition = edition
    const router = await routerAt('/FAVORITES/?q=saved#records')
    const wrapper = mount(JournalShell, {
      global: {
        plugins: [router, createJournalTestI18n('en'), pinia],
        stubs: { JournalIcon: true },
      },
    })
    wrappers.push(wrapper)
    const main = wrapper.get('main').element
    expect(router.currentRoute.value.name).toBe('profile-favorites')
    expect(router.currentRoute.value.query).toEqual({ q: 'saved' })
    expect(router.currentRoute.value.hash).toBe('#records')
    expect(document.body.dataset['page']).toBe('favorites')
    expect(wrapper.find('.account-navigation').exists()).toBe(false)
    await router.push('/PROFILE/SECURITY/?tab=keys#keys')
    await nextTick()
    expect(wrapper.get('main').element).toBe(main)
    expect(wrapper.get('main').classes()).toContain('account-workspace')
    expect(document.body.dataset['page']).toBe('other')
    expect(wrapper.get('.account-navigation a.is-current').attributes('href')).toBe(
      '/profile/security'
    )
    await router.push('/profile/does-not-exist')
    await nextTick()
    expect(wrapper.get('main').element).toBe(main)
    expect(wrapper.get('main').classes()).toContain('journal-legacy')
    expect(wrapper.get('main').classes()).not.toContain('account-workspace')
    expect(document.body.dataset['page']).toBe('other')
    expect(wrapper.find('.account-navigation').exists()).toBe(false)
    await router.push('/PROFILE/FAVORITES/')
    await nextTick()
    expect(document.body.dataset['page']).toBe('favorites')
    expect(wrapper.get('main').classes()).not.toContain('journal-legacy')
    expect(wrapper.find('.account-navigation').exists()).toBe(false)
    await router.push('/__journal/schedule')
    await nextTick()
    expect(document.body.dataset['page']).toBe('schedule')
    await router.push('/__journal/EXPLORE')
    await nextTick()
    expect(document.body.dataset['page']).toBe('EXPLORE')
    expect(wrapper.find('.account-navigation').exists()).toBe(false)
  })

  it.each(['en', 'ja', 'zh-CN', 'zh-TW'] as const)(
    'uses %s labels and keeps stable routes',
    async (locale) => {
      mocks.edition = edition
      const router = await routerAt('/schedule')
      const i18n = createJournalTestI18n(locale)
      const wrapper = mount(JournalShell, {
        attachTo: document.body,
        global: { plugins: [router, i18n, pinia], stubs: { JournalIcon: true } },
      })
      wrappers.push(wrapper)
      const selector = '.desktop-navigation'
      const links = wrapper.findAll(`${selector} a`)
      expect(links.map((link) => link.attributes('href'))).toEqual([
        '/',
        '/explore',
        '/schedule',
        '/community',
        '/profile/favorites',
      ])
      expect(links[2]!.attributes('aria-current')).toBe('page')
      expect(links[2]!.text()).toContain(
        i18n.global.t(edition === 'archive' ? 'journal.nav.calendar' : 'nav.schedule')
      )
      const nodes = links.map((link) => link.element)
      i18n.global.locale.value = locale === 'ja' ? 'en' : 'ja'
      await nextTick()
      wrapper.findAll(`${selector} a`).forEach((link, index) => {
        expect(link.element).toBe(nodes[index])
      })
      expect(links[2]!.attributes('aria-current')).toBe('page')
      expect(router.currentRoute.value.path).toBe('/schedule')
      expect(mocks.refresh).toHaveBeenCalledOnce()
      const translate = mocks.createRuntime.mock.calls[0]![1].translate as (key: string) => string
      expect(translate('common.search')).toBe(i18n.global.t('common.search'))
      expect(wrapper.find('.archive-sidebar').exists()).toBe(false)
      expect(wrapper.find('.motion-switch').exists()).toBe(false)
      expect(wrapper.text()).toContain(
        edition === 'archive' ? '作者原姓名' : i18n.global.t('journal.nav.my')
      )
      expect(mocks.createRuntime.mock.calls[0]![1].feedback).toEqual(
        expect.objectContaining({
          show: expect.any(Function),
          reset: expect.any(Function),
          dispose: expect.any(Function),
        })
      )
    }
  )

  it('keeps an open menu and the settings entry while language changes', async () => {
    mocks.edition = edition
    const router = await routerAt('/')
    const i18n = createJournalTestI18n('en')
    const wrapper = mount(JournalShell, {
      attachTo: document.body,
      global: { plugins: [router, i18n, pinia], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    await wrapper.get('.mobile-menu-button').trigger('click')
    expect(wrapper.find('.motion-switch').exists()).toBe(false)
    const menu = wrapper.get('.mobile-directory').element
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(wrapper.get('.mobile-directory').element).toBe(menu)
    expect(wrapper.get('.mobile-menu-button').attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('.appearance-trigger').attributes('aria-label')).toBe(
      i18n.global.t('journal.appearance.title')
    )
    expect(mocks.setMotion).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/')
  })
})

describe('mobile directory navigation focus', () => {
  beforeEach(() => {
    mocks.edition = 'editorial'
  })

  async function openMobileDirectory(path: string, selector: string) {
    const router = await routerAt(path)
    const wrapper = mount(JournalShell, {
      attachTo: document.body,
      global: {
        plugins: [router, createJournalTestI18n('en'), pinia],
        stubs: { JournalIcon: true },
      },
    })
    wrappers.push(wrapper)
    const opener = wrapper.get<HTMLButtonElement>('.mobile-menu-button')
    opener.element.focus()
    await opener.trigger('click')
    const directory = wrapper.get('.mobile-directory')
    const link = wrapper.get<HTMLAnchorElement>(selector)
    link.element.focus()
    expect(document.activeElement).toBe(link.element)
    expect(opener.attributes('aria-expanded')).toBe('true')
    expect(document.body.classList.contains('journal-directory-open')).toBe(true)
    expect(mocks.transition).not.toHaveBeenCalled()
    expect(mocks.mount).not.toHaveBeenCalled()
    return { router, wrapper, opener, directory, link }
  }

  it.each([
    ['/explore', '/explore', '.mobile-directory nav a[href="/explore"]', 0],
    ['/profile', '/profile', '.directory-footer a[href="/profile"]', 0],
    ['/explore', '/schedule', '.mobile-directory nav a[href="/schedule"]', 1],
  ] as const)(
    'restores focus when activating the directory link from %s to %s',
    async (path, destination, selector, runtimeUpdates) => {
      const { router, wrapper, opener, directory, link } = await openMobileDirectory(path, selector)

      // jsdom does not synthesize a click from Enter, so activate the focused RouterLink.
      link.element.click()
      expect(document.body.classList.contains('journal-directory-open')).toBe(false)
      expect(directory.element.hasAttribute('inert')).toBe(true)
      expect.soft(document.activeElement).toBe(opener.element)

      await nextTick()
      expect(wrapper.find('.mobile-directory').exists()).toBe(false)
      expect(opener.attributes('aria-expanded')).toBe('false')
      expect(document.body.classList.contains('journal-directory-open')).toBe(false)
      expect.soft(document.activeElement).toBe(opener.element)

      await flushPromises()
      await nextTick()
      expect(router.currentRoute.value.path).toBe(destination)
      expect.soft(document.activeElement).toBe(opener.element)
      expect(mocks.createRuntime).toHaveBeenCalledOnce()
      expect(mocks.transition).toHaveBeenCalledTimes(runtimeUpdates)
      expect(mocks.mount).toHaveBeenCalledTimes(runtimeUpdates)
    }
  )

  it('keeps focus on an outside control when leaving the directory', async () => {
    const { router, wrapper, opener, directory } = await openMobileDirectory(
      '/explore',
      '.mobile-directory nav a[href="/explore"]'
    )
    const outside = wrapper.get<HTMLButtonElement>('.appearance-trigger')

    outside.element.focus()
    expect(document.body.classList.contains('journal-directory-open')).toBe(false)
    expect(directory.element.hasAttribute('inert')).toBe(true)
    expect(document.activeElement).toBe(outside.element)

    await nextTick()
    expect(wrapper.find('.mobile-directory').exists()).toBe(false)
    expect(opener.attributes('aria-expanded')).toBe('false')
    expect(document.body.classList.contains('journal-directory-open')).toBe(false)
    expect(document.activeElement).toBe(outside.element)

    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/explore')
    expect(mocks.createRuntime).toHaveBeenCalledOnce()
    expect(mocks.transition).not.toHaveBeenCalled()
    expect(mocks.mount).not.toHaveBeenCalled()
  })
})

it('keeps the account security destination and current marker when its label changes', async () => {
  const router = await routerAt('/profile/security')
  const i18n = createJournalTestI18n('en')
  const wrapper = mount(AccountNavigation, {
    global: { plugins: [router, i18n, pinia], stubs: { JournalIcon: true } },
  })
  wrappers.push(wrapper)
  const current = wrapper.get('a[aria-current="page"]')
  expect(current.attributes('href')).toBe('/profile/security')
  i18n.global.locale.value = 'ja'
  await nextTick()
  expect(wrapper.get('a[aria-current="page"]').element).toBe(current.element)
  expect(current.attributes('href')).toBe('/profile/security')
  expect(current.text()).toBe(i18n.global.t('profile.tabs.security'))
  expect(wrapper.get('nav').attributes('aria-label')).toBe(
    i18n.global.t('journal.nav.accountNavigation')
  )
})

it.each([
  ['/profile/', '/profile', 'profile'],
  ['/PROFILE/SECURITY/?tab=keys#keys', '/profile/security', 'profile-security'],
  ['/Profile/History/', '/profile/history', 'profile-history'],
  ['/PROFILE/DEVICES/?from=settings', '/profile/security', 'profile-security'],
])('keeps exactly one account current marker for %s', async (path, destination, name) => {
  const router = await routerAt(path)
  const wrapper = mount(AccountNavigation, {
    global: { plugins: [router, createJournalTestI18n('en'), pinia], stubs: { JournalIcon: true } },
  })
  wrappers.push(wrapper)
  expect(router.currentRoute.value.name).toBe(name)
  const current = wrapper.findAll('.is-current')
  expect(current).toHaveLength(1)
  expect(current[0]!.attributes('href')).toBe(destination)
  expect(current[0]!.attributes('aria-current')).toBe('page')
  expect(wrapper.findAll('a[aria-current="page"]')).toHaveLength(1)
  expect(wrapper.get('a[href="/profile"]').classes().includes('is-current')).toBe(
    name === 'profile'
  )
})
