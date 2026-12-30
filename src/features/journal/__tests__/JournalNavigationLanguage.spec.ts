import { mount, type VueWrapper } from '@vue/test-utils'
import type { Router } from 'vue-router'
import { nextTick } from 'vue'
import { createPinia, disposePinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import JournalShell from '../JournalShell.vue'
import AccountNavigation from '../AccountNavigation.vue'
import { createJournalTestI18n } from './journalTestI18n'
import { journalRouterAt } from './journalTestRouter'

const mocks = vi.hoisted(() => ({
  edition: 'editorial' as 'editorial' | 'archive',
  auth: { isAuthenticated: true, user: { id: 'user', username: '作者原姓名' } },
  createRuntime: vi.fn(),
  refresh: vi.fn(),
  setMotion: vi.fn(),
}))
vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return { ...actual, createWebHistory: actual.createMemoryHistory }
})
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
const routers: Router[] = []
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
  for (const router of routers.splice(0)) router.options.history.destroy()
  disposePinia(pinia)
  document.body.innerHTML = ''
})
async function routerAt(path: string) {
  const router = await journalRouterAt(path)
  routers.push(router)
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

it('respects a dialog veto before navigating away without closing it on query or hash changes', async () => {
  const router = await routerAt('/community')
  const wrapper = mount(JournalShell, {
    attachTo: document.body,
    global: { plugins: [router, createJournalTestI18n('en'), pinia], stubs: { JournalIcon: true } },
  })
  wrappers.push(wrapper)
  const dialog = wrapper.get<HTMLDialogElement>('#app-dialog').element
  dialog.open = true
  const guard = vi.fn((event: Event) => event.preventDefault())
  dialog.addEventListener('journalbeforeclose', guard)
  const current = '/community?category=general#threads'
  await router.push(current)
  expect(guard).not.toHaveBeenCalled()

  await router.push('/search?q=test')
  expect(router.currentRoute.value.fullPath).toBe(current)
  expect(dialog.open).toBe(true)
  expect(guard).toHaveBeenCalledOnce()
  guard.mockImplementationOnce(() => undefined)
  await router.push('/search?q=test')
  expect(router.currentRoute.value.fullPath).toBe('/search?q=test')
  expect(guard).toHaveBeenCalledTimes(2)
  dialog.open = false
  await router.push('/')
  expect(router.currentRoute.value.path).toBe('/')
  expect(guard).toHaveBeenCalledTimes(2)

  // As with other draft guards, required account redirects must still be allowed.
  dialog.open = true
  for (const name of ['login', 'session-unavailable']) {
    await router.push({ name })
    expect(router.currentRoute.value.name).toBe(name)
  }
  expect(guard).toHaveBeenCalledTimes(2)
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

describe.each(['editorial', 'archive'] as const)('%s matched navigation identity', (edition) => {
  it.each([
    ['/EXPLORE/?q=route#results', 'explore', '/explore'],
    ['/Schedule/?month=2026-07&day=20#calendar', 'schedule', '/schedule'],
    ['/COMMUNITY/?category=general#threads', 'community', '/community'],
    ['/PROFILE/FAVORITES/?q=saved#collection', 'favorites', '/profile/favorites'],
  ] as const)('uses the matched public destination at %s', async (path, page, href) => {
    mocks.edition = edition
    const router = await routerAt(path)
    const wrapper = mount(JournalShell, {
      attachTo: document.body,
      global: {
        plugins: [router, createJournalTestI18n('en'), pinia],
        stubs: { JournalIcon: true },
      },
    })
    wrappers.push(wrapper)
    expect(document.body.dataset['page']).toBe(page)
    expect(wrapper.get('main').classes()).not.toContain('journal-legacy')
    expect(wrapper.get('main').classes()).not.toContain('account-workspace')
    expect(wrapper.find('.account-navigation').exists()).toBe(false)
    const current = wrapper.get(
      edition === 'archive' && page === 'favorites'
        ? '.favorites-trigger'
        : `.desktop-navigation a[href="${href}"]`
    )
    expect(current.attributes('aria-current')).toBe('page')
  })

  it.each([
    ['/PROFILE/', 'profile', '/profile', '', {}],
    [
      '/PROFILE/NOTIFICATIONS/?page=2#latest',
      'profile-notifications',
      '/profile/notifications',
      '#latest',
      { page: '2' },
    ],
    [
      '/profile/SECURITY/?source=menu#activity',
      'profile-security',
      '/profile/security',
      '#activity',
      { source: 'menu' },
    ],
    [
      '/PROFILE/DEVICES/?source=menu',
      'profile-security',
      '/profile/security',
      '#devices',
      { source: 'menu' },
    ],
  ] as const)(
    'keeps one exact account destination current at %s',
    async (path, name, href, hash, query) => {
      mocks.edition = edition
      const router = await routerAt(path)
      const wrapper = mount(JournalShell, {
        attachTo: document.body,
        global: {
          plugins: [router, createJournalTestI18n('en'), pinia],
          stubs: { JournalIcon: true },
        },
      })
      wrappers.push(wrapper)
      expect(router.currentRoute.value.name).toBe(name)
      expect(wrapper.get('main').classes()).toContain('account-workspace')
      const navigation = wrapper.get('.account-navigation')
      expect(navigation.findAll('.is-current')).toHaveLength(1)
      expect(navigation.get('.is-current').attributes('href')).toBe(href)
      expect(navigation.findAll('[aria-current="page"]')).toHaveLength(1)
      expect(navigation.get('[aria-current="page"]').attributes('href')).toBe(href)
      expect(router.currentRoute.value.hash).toBe(hash)
      expect(router.currentRoute.value.query).toEqual(query)
    }
  )

  it.each([
    ['/about', 'other', true],
    ['/profile/does-not-exist', 'other', true],
    ['/__journal/schedule/?journal-fixture=reference', 'schedule', false],
    ['/__journal/custom/?q=raw#preview', 'custom', false],
  ] as const)('preserves the shell fallback and DEV identity at %s', async (path, page, legacy) => {
    mocks.edition = edition
    const router = await routerAt(path)
    const wrapper = mount(JournalShell, {
      attachTo: document.body,
      global: {
        plugins: [router, createJournalTestI18n('en'), pinia],
        stubs: { JournalIcon: true },
      },
    })
    wrappers.push(wrapper)
    expect(document.body.dataset['page']).toBe(page)
    expect(wrapper.get('main').classes().includes('journal-legacy')).toBe(legacy)
    expect(wrapper.find('.account-navigation').exists()).toBe(false)
  })

  it('updates the same shell from a favorites redirect through account and unknown routes', async () => {
    mocks.edition = edition
    const router = await routerAt('/FAVORITES/?q=saved#collection')
    const wrapper = mount(JournalShell, {
      attachTo: document.body,
      global: {
        plugins: [router, createJournalTestI18n('en'), pinia],
        stubs: { JournalIcon: true },
      },
    })
    wrappers.push(wrapper)
    const root = wrapper.element
    expect(router.currentRoute.value.name).toBe('profile-favorites')
    expect(router.currentRoute.value.fullPath).toBe('/profile/favorites?q=saved#collection')
    expect(document.body.dataset['page']).toBe('favorites')
    expect(wrapper.find('.account-navigation').exists()).toBe(false)
    await router.push('/PROFILE/SECURITY/?source=favorites#activity')
    await nextTick()
    expect(wrapper.element).toBe(root)
    expect(document.body.dataset['page']).toBe('other')
    expect(wrapper.get('main').classes()).toContain('account-workspace')
    expect(wrapper.get('.account-navigation .is-current').attributes('href')).toBe(
      '/profile/security'
    )
    await router.push('/profile/does-not-exist?q=unknown#fallback')
    await nextTick()
    expect(wrapper.element).toBe(root)
    expect(router.currentRoute.value.name).toBe('not-found')
    expect(document.body.dataset['page']).toBe('other')
    expect(wrapper.get('main').classes()).toContain('journal-legacy')
    expect(wrapper.get('main').classes()).not.toContain('account-workspace')
    expect(wrapper.find('.account-navigation').exists()).toBe(false)
    await router.push('/PROFILE/FAVORITES/?q=return#saved')
    await nextTick()
    expect(wrapper.element).toBe(root)
    expect(document.body.dataset['page']).toBe('favorites')
    expect(wrapper.get('main').classes()).not.toContain('journal-legacy')
    expect(wrapper.find('.account-navigation').exists()).toBe(false)
  })
})

it.each(['/authors/', '/AUTHORS/?q=route#authors'])(
  'keeps the Next authors entry current at %s without classifying it as a Journal page',
  async (path) => {
    mocks.edition = 'archive'
    const router = await routerAt(path)
    const wrapper = mount(JournalShell, {
      attachTo: document.body,
      global: {
        plugins: [router, createJournalTestI18n('en'), pinia],
        stubs: { JournalIcon: true },
      },
    })
    wrappers.push(wrapper)
    expect(router.currentRoute.value.name).toBe('authors')
    expect(document.body.dataset['page']).toBe('other')
    expect(wrapper.get('main').classes()).toContain('journal-legacy')
    expect(wrapper.get('.desktop-navigation a[href="/authors"]').attributes('aria-current')).toBe(
      'page'
    )
    expect(wrapper.find('.idol-dock a[href="/authors"]').exists()).toBe(false)
    await wrapper.get('.mobile-menu-button').trigger('click')
    expect(wrapper.get('.idol-menu a[href="/authors"]').attributes('aria-current')).toBe('page')
    await router.push('/author/019ab001-0000-7000-8005-000000000001')
    await nextTick()
    expect(router.currentRoute.value.name).toBe('author-detail')
    expect(wrapper.get('.desktop-navigation a[href="/authors"]').attributes('aria-current')).toBe(
      undefined
    )
    expect(document.body.dataset['page']).toBe('other')
  }
)
