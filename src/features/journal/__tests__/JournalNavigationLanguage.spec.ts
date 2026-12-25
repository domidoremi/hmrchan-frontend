import { mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { nextTick } from 'vue'
import { createPinia, disposePinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import JournalShell from '../JournalShell.vue'
import AccountNavigation from '../AccountNavigation.vue'
import { createJournalTestI18n } from './journalTestI18n'

const mocks = vi.hoisted(() => ({
  edition: 'editorial' as 'editorial' | 'archive',
  auth: { isAuthenticated: true, user: { id: 'user', username: '作者原姓名' } },
  createRuntime: vi.fn(),
  refresh: vi.fn(),
  setMotion: vi.fn(),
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
vi.mock('../useJournalDirectory', async () => {
  const { ref } = await import('vue')
  return {
    useJournalDirectory: () => ({
      menuOpen: ref(false),
      menuButton: ref(null),
      directory: ref(null),
    }),
  }
})

const wrappers: VueWrapper[] = []
let pinia: Pinia
beforeEach(() => {
  pinia = createPinia()
  vi.clearAllMocks()
  mocks.auth.isAuthenticated = true
  mocks.createRuntime.mockReturnValue({
    getMotion: () => 'full',
    setMotion: mocks.setMotion,
    refreshLocalizedControls: mocks.refresh,
    transition: vi.fn(),
    mount: vi.fn(),
    dispose: vi.fn(),
  })
})
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  disposePinia(pinia)
  document.body.innerHTML = ''
})
async function routerAt(path: string) {
  const paths = [
    '/',
    '/explore',
    '/authors',
    '/about',
    '/contact',
    '/login',
    '/schedule',
    '/community',
    '/:pathMatch(.*)*',
  ]
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      ...paths.map((path) => ({
        path,
        name: path === '/login' ? 'login' : path,
        component: { template: '<div />' },
      })),
      {
        path: '/profile',
        children: ['', 'favorites', 'notifications', 'history', 'security', 'settings'].map(
          (path) => ({
            path,
            component: { template: '<div />' },
          })
        ),
      },
    ],
  })
  await router.push(path)
  await router.isReady()
  return router
}

describe.each(['editorial', 'archive'] as const)('%s public navigation language', (edition) => {
  it('marks the current tab on account routes with mixed case or trailing slashes', async () => {
    mocks.edition = edition
    const router = await routerAt('/')
    const wrapper = mount(JournalShell, {
      global: {
        plugins: [router, createJournalTestI18n('en'), pinia],
        stubs: { JournalIcon: true },
      },
    })
    wrappers.push(wrapper)

    for (const [url, path] of [
      ['/Profile/Security/?tab=devices#active', '/profile/security'],
      ['/profile/settings/', '/profile/settings'],
      ['/profile/', '/profile'],
    ] as const) {
      await router.push(url)
      const nav = wrapper.get('.account-workspace .account-navigation')
      const current = nav.get('a.is-current')
      expect(current.attributes('href')).toBe(path)
      expect(current.attributes('aria-current')).toBe('page')
      expect(nav.findAll('[aria-current="page"]')).toHaveLength(1)
    }
  })

  it('does not show an account workspace on unknown paths starting with profile', async () => {
    mocks.edition = edition
    const router = await routerAt('/profile/missing')
    const wrapper = mount(JournalShell, {
      global: {
        plugins: [router, createJournalTestI18n('en'), pinia],
        stubs: { JournalIcon: true },
      },
    })
    wrappers.push(wrapper)

    expect(wrapper.find('.account-workspace').exists()).toBe(false)
    expect(wrapper.find('.account-navigation').exists()).toBe(false)
  })

  it('uses the matched route for favorites rather than the account workspace', async () => {
    mocks.edition = edition
    const router = await routerAt('/profile/favorites/')
    const i18n = createJournalTestI18n('en')
    const wrapper = mount(JournalShell, {
      global: { plugins: [router, i18n, pinia], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)

    expect(wrapper.find('.account-workspace').exists()).toBe(false)
    expect(wrapper.find('.journal-legacy').exists()).toBe(false)
    expect(document.body.dataset['page']).toBe('favorites')
    const link =
      edition === 'archive'
        ? '.favorites-trigger'
        : '.desktop-navigation a[href="/profile/favorites"]'
    expect(wrapper.get(link).attributes('aria-current')).toBe('page')
  })

  it('keeps the intended public destinations reachable from an auth entry', async () => {
    mocks.edition = edition
    mocks.auth.isAuthenticated = false
    const router = await routerAt('/login')
    const i18n = createJournalTestI18n('zh-CN')
    const wrapper = mount(JournalShell, {
      attachTo: document.body,
      global: { plugins: [router, i18n, pinia], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    expect(wrapper.findAll('.desktop-navigation a').map((link) => link.attributes('href'))).toEqual(
      edition === 'archive' ? ['/', '/explore', '/authors', '/schedule', '/community'] : []
    )
    expect(wrapper.findAll('.idol-dock a').map((link) => link.attributes('href'))).toEqual(
      edition === 'archive' ? ['/', '/explore', '/schedule', '/community'] : []
    )
    expect(wrapper.get('.account-link').text()).toBe(i18n.global.t('nav.login'))
    expect(wrapper.find('.edition-footer').exists()).toBe(false)
    expect(router.currentRoute.value.path).toBe('/login')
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
      expect(links.map((link) => link.attributes('href'))).toEqual(
        edition === 'archive'
          ? ['/', '/explore', '/authors', '/schedule', '/community']
          : ['/', '/explore', '/schedule', '/community', '/profile/favorites']
      )
      const calendar = wrapper.get(`${selector} a[href="/schedule"]`)
      expect(calendar.attributes('aria-current')).toBe('page')
      expect(calendar.text()).toContain(
        i18n.global.t(edition === 'archive' ? 'journal.nav.calendar' : 'nav.schedule')
      )
      const nodes = links.map((link) => link.element)
      i18n.global.locale.value = locale === 'ja' ? 'en' : 'ja'
      await nextTick()
      wrapper.findAll(`${selector} a`).forEach((link, index) => {
        expect(link.element).toBe(nodes[index])
      })
      expect(calendar.attributes('aria-current')).toBe('page')
      expect(wrapper.findAll('.favorites-trigger').map((link) => link.attributes('href'))).toEqual(
        edition === 'archive' ? ['/profile/favorites'] : []
      )
      expect(wrapper.find('.edition-logo').exists()).toBe(edition === 'editorial')
      expect(wrapper.find('.edition-brand-name').exists()).toBe(edition === 'editorial')
      expect(wrapper.find('.footer-wordmark').exists()).toBe(edition === 'editorial')
      expect(wrapper.find('.reading-progress').exists()).toBe(edition === 'editorial')
      expect(wrapper.element.querySelector('.edition-logo')?.getAttribute('aria-label')).toBe(
        edition === 'editorial' ? 'MomiChan' : undefined
      )
      expect(wrapper.find('.edition-brand-name small').exists()).toBe(false)
      const nextLogo = wrapper.find('.next-edition-logo')
      const wordmark = nextLogo.exists()
        ? nextLogo.get('.next-edition-wordmark').text().replace(/\s+/g, ' ')
        : undefined
      expect(wordmark).toBe(edition === 'archive' ? 'MomiChan Next' : undefined)
      expect(wrapper.element.querySelector('.next-edition-logo[aria-label]')).toBeNull()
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
    const menuSelector = edition === 'archive' ? '.idol-menu' : '.mobile-directory'
    const menu = wrapper.get(menuSelector).element
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(wrapper.get(menuSelector).element).toBe(menu)
    expect(wrapper.get('.mobile-menu-button').attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('.header-actions .appearance-trigger').attributes('aria-label')).toBe(
      i18n.global.t('journal.appearance.title')
    )
    expect(mocks.setMotion).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/')
  })
})

it('marks the author directory in both archive menus only on a matched destination', async () => {
  mocks.edition = 'archive'
  const router = await routerAt('/Authors/')
  const wrapper = mount(JournalShell, {
    global: { plugins: [router, createJournalTestI18n('en'), pinia], stubs: { JournalIcon: true } },
  })
  wrappers.push(wrapper)

  const link = '.desktop-navigation a[href="/authors"]'
  expect(wrapper.get(link).classes()).toContain('active')
  expect(wrapper.get(link).attributes('aria-current')).toBe('page')
  await wrapper.get('.mobile-menu-button').trigger('click')
  expect(wrapper.get('.idol-menu a[href="/authors"]').attributes('aria-current')).toBe('page')

  await router.push('/authors/missing')
  expect(wrapper.get(link).classes()).not.toContain('active')
  expect(wrapper.get(link).attributes('aria-current')).toBeUndefined()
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
