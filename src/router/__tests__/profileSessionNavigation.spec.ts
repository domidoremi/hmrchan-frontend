import { createPinia } from 'pinia'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { isNavigationFailure, NavigationFailureType, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client/error-mapping'
import i18n from '@/i18n'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { ensureAuthStoreLoaded } from '@/services/authSurface'
import { useToastStore } from '@/stores/toast'
import router from '../index'

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return { ...actual, createWebHistory: actual.createMemoryHistory }
})
vi.mock('@/services/authSurface', () => ({
  ensureAuthStoreLoaded: vi.fn(),
  useAuthSurface: () => ({ isAuthenticated: true }),
}))
vi.mock('@/features/journal/JournalPage.vue', () => ({
  default: { template: '<div id="saved"><input aria-label="Filter" /></div>' },
}))
vi.mock('@/views/ProfileSettingsPage.vue', () => ({
  default: { template: '<div id="basic-info"><input aria-label="Name" /></div>' },
}))
vi.mock('@/views/LoginPage.vue', () => ({ default: { template: '<h1>Login</h1>' } }))

const favorites = '/profile/favorites?from=account#saved'
const settings = '/profile/settings?from=account#basic-info'
type AuthStore = Awaited<ReturnType<typeof ensureAuthStoreLoaded>>
const refresh = vi.fn<AuthStore['ensureFreshAuthz']>()
let view: VueWrapper | undefined

async function openProfile(path: string) {
  await router.push('/session-unavailable')
  view = mount(RouterView, {
    attachTo: document.body,
    global: { plugins: [createPinia(), i18n, router], stubs: { transition: false } },
  })
  await router.push(path)
  return view
}

describe('profile navigation across sessions', () => {
  beforeEach(() => {
    transitionAuthSessionScope('first')
    refresh.mockReset().mockResolvedValue(true)
    vi.mocked(ensureAuthStoreLoaded, { partial: true }).mockResolvedValue({
      isInitialized: true,
      isAuthenticated: true,
      ensureFreshAuthz: refresh,
    })
  })

  afterEach(() => {
    view?.unmount()
    view = undefined
    transitionAuthSessionScope(null)
  })

  it('clears the previous account view immediately and offers the full return path on sign-out', async () => {
    const page = await openProfile(favorites)
    const filter = page.get('input')
    await filter.setValue('old filter')
    transitionAuthSessionScope('second')
    await nextTick()
    expect(page.get('input').element).not.toBe(filter.element)
    expect(page.get('input').element.value).toBe('')
    transitionAuthSessionScope(null)
    await nextTick()
    expect(page.find('input').exists()).toBe(false)
    const login = page.get('a')
    expect(login.text()).toBe(i18n.global.t('auth.loginButton'))
    expect(router.resolve(login.attributes('href')!)).toMatchObject({
      name: 'login',
      query: { redirect: favorites },
    })
  })

  it('keeps an unsaved field when navigating within the same settings session', async () => {
    const page = await openProfile(settings)
    await page.get('input').setValue('not saved')
    await router.replace('/profile/settings?from=account')
    expect(page.get('input').element.value).toBe('not saved')
  })

  it('keeps the editor and explains the failure when rechecking settings times out', async () => {
    const page = await openProfile(settings)
    await page.get('input').setValue('not saved')
    refresh.mockRejectedValueOnce(new ApiError('Timed out', 408))
    const outcome = await router.replace('/profile/settings?from=account')
    expect(isNavigationFailure(outcome, NavigationFailureType.aborted)).toBe(true)
    expect(router.currentRoute.value.fullPath).toBe(settings)
    expect(page.get('input').element.value).toBe('not saved')
    expect(useToastStore().toasts).toMatchObject([
      { message: i18n.global.t('auth.sessionUnavailable.description') },
    ])
    expect(await router.replace('/profile/settings?from=account')).toBeUndefined()
    expect(page.get('input').element.value).toBe('not saved')
  })

  it.each(['first', 'second'])(
    'checks the new session before reopening settings as %s',
    async (owner) => {
      const page = await openProfile(settings)
      await page.get('input').setValue('old name')
      if (owner === 'first') transitionAuthSessionScope(null)
      transitionAuthSessionScope(owner)
      await nextTick()
      expect(page.find('input').exists()).toBe(false)
      expect(refresh).toHaveBeenCalledExactlyOnceWith('sensitive')

      const pending = Promise.withResolvers<boolean>()
      refresh.mockReturnValueOnce(pending.promise)
      const retry = page.get('a')
      expect(retry.text()).toBe(i18n.global.t('common.retry'))
      await retry.trigger('click')
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(2))
      expect(refresh).toHaveBeenLastCalledWith('sensitive')
      expect(page.find('input').exists()).toBe(false)
      pending.resolve(true)
      await vi.waitFor(() => expect(page.get('input').element.value).toBe(''))
      expect(router.currentRoute.value.fullPath).toBe(settings)
    }
  )

  it('does not show settings if the session changed while entering the page', async () => {
    const pending = Promise.withResolvers<boolean>()
    refresh.mockReturnValueOnce(pending.promise)
    const opening = openProfile('/profile/settings')
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledExactlyOnceWith('sensitive'))
    transitionAuthSessionScope('second')
    pending.resolve(true)
    const page = await opening
    expect(page.find('input').exists()).toBe(false)
    expect(page.get('a').text()).toBe(i18n.global.t('common.retry'))
  })
})
