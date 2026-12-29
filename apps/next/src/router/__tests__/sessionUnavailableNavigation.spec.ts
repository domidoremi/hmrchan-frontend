import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { RouterView } from 'vue-router'
import { onRequest as gateway } from '../../../functions/api/[[path]]'
import { clearAuthRuntimeSession } from '@/api/client/auth-runtime'
import { ApiError } from '@/api/client/error-mapping'
import i18n from '@/i18n'
import { enterRiskMode, resetRiskMode } from '@/security/runtimeState'
import { createAuthSessionController } from '@/services/authSessionController'
import { ensureAuthStoreLoaded } from '@/services/authSurface'
import router from '../index'

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return { ...actual, createWebHistory: actual.createMemoryHistory }
})

vi.mock('@/services/authSurface', () => ({
  ensureAuthStoreLoaded: vi.fn(),
  useAuthSurface: () => ({ isAuthenticated: signedIn }),
}))
vi.mock('@/api/client/client-security', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client/client-security')>()),
  attachClientSecurityHeaders: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/layouts/ProfileLayout.vue', () => ({ default: { template: '<RouterView />' } }))
vi.mock('@/features/journal/JournalPage.vue', () => ({
  default: { template: '<div id="saved" />' },
}))
vi.mock('@/views/AboutPage.vue', () => ({ default: { template: '<div>About</div>' } }))
vi.mock('@/views/ProfileSecurityPage.vue', () => ({
  default: { template: '<div id="security" />' },
}))
vi.mock('@/views/LoginPage.vue', () => ({ default: { template: '<div>Login</div>' } }))

const destination = '/profile/favorites?from=offline#saved'
const security = '/profile/security?from=offline#security'
const signedIn = ref(false)
type AuthStore = Awaited<ReturnType<typeof ensureAuthStoreLoaded>>
const loadAuth = vi.mocked(ensureAuthStoreLoaded)

function session(isInitialized: boolean, isAuthenticated = false) {
  const state: Pick<AuthStore, 'isInitialized' | 'isAuthenticated' | 'ensureFreshAuthz'> = {
    isInitialized,
    isAuthenticated,
    ensureFreshAuthz: vi.fn().mockResolvedValue(true),
  }
  return state as AuthStore
}

describe('session recovery through the app router', () => {
  let view: ReturnType<typeof mount> | undefined

  function mountRoute() {
    return (view = mount(RouterView, {
      attachTo: document.body,
      global: { plugins: [i18n, router] },
    }))
  }

  beforeEach(() => {
    signedIn.value = false
    loadAuth.mockReset().mockResolvedValue(session(false))
  })

  afterEach(() => {
    view?.unmount()
    view = undefined
    clearAuthRuntimeSession()
    vi.unstubAllGlobals()
  })

  it.each([
    { target: security, status: 503, level: 'sensitive' },
    { target: destination, status: 0, level: 'authenticated' },
    { target: security, status: 408, level: 'sensitive' },
  ])('recovers after a temporary authorization failure: %o', async ({ target, status, level }) => {
    const store = session(true, true)
    signedIn.value = true
    loadAuth.mockResolvedValue(store)
    const refresh = vi.mocked(store.ensureFreshAuthz)
    const unavailable = new ApiError('Temporarily unavailable', status)
    refresh.mockRejectedValueOnce(unavailable).mockRejectedValueOnce(unavailable)

    await Promise.all([router.push(target), router.isReady()])
    const page = mountRoute()
    expect(router.currentRoute.value).toMatchObject({
      name: 'session-unavailable',
      query: { redirect: target },
    })
    expect(refresh).toHaveBeenCalledExactlyOnceWith(level)
    expect(page.find('#security, #saved').exists()).toBe(false)
    expect(page.get('a').attributes('href')).toBe('/')

    const retry = page.get('button')
    await retry.trigger('click')
    await vi.waitFor(() =>
      expect(page.get('[role="status"]').text()).toBe(i18n.global.t('error.tryAgain'))
    )
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(router.currentRoute.value.name).toBe('session-unavailable')
    expect(page.find('#security, #saved').exists()).toBe(false)

    await retry.trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(target))
    expect(refresh).toHaveBeenCalledTimes(3)
    expect(refresh).toHaveBeenLastCalledWith(level)
    expect(page.find(target === security ? '#security' : '#saved').exists()).toBe(true)
  })

  it('ignores a temporary failure that arrives after the user navigates away', async () => {
    const store = session(true, true)
    const refresh = Promise.withResolvers<boolean>()
    vi.mocked(store.ensureFreshAuthz).mockReturnValueOnce(refresh.promise)
    loadAuth.mockResolvedValue(store)
    await router.push('/session-unavailable')
    const navigation = router.push(security)
    await vi.waitFor(() => expect(store.ensureFreshAuthz).toHaveBeenCalledOnce())
    await router.push('/about')
    refresh.reject(new ApiError('Offline', 0))
    await navigation
    expect(router.currentRoute.value.name).toBe('about')
  })

  it.each([new ApiError('Denied', 403), new Error('Unexpected error')])(
    'does not disguise %s as a temporary session failure',
    async (failure) => {
      const store = session(true, true)
      vi.mocked(store.ensureFreshAuthz).mockRejectedValueOnce(failure)
      loadAuth.mockResolvedValue(store)
      await router.push('/about')
      const onError = vi.fn()
      const remove = router.onError(onError)
      try {
        await expect(router.push(security)).rejects.toBe(failure)
        expect(onError).toHaveBeenCalledOnce()
        expect(router.currentRoute.value.name).toBe('about')
      } finally {
        remove()
      }
    }
  )

  it('keeps one focusable retry when unconfirmed and returns to the complete path when confirmed', async () => {
    await router.push(destination)
    const page = mountRoute()
    expect(router.currentRoute.value).toMatchObject({
      name: 'session-unavailable',
      query: { redirect: destination },
    })
    expect(loadAuth).toHaveBeenCalledExactlyOnceWith({ initialize: true })
    const retry = page.get('button')
    expect(retry.text()).toBe('Retry')
    retry.element.focus()

    const pending = Promise.withResolvers<AuthStore>()
    loadAuth.mockReturnValueOnce(pending.promise)
    await retry.trigger('click')
    await retry.trigger('click')
    expect(loadAuth).toHaveBeenCalledTimes(2)
    expect(retry.attributes('aria-disabled')).toBe('true')
    expect(page.get('[role="status"]').text()).toBe(
      i18n.global.t('auth.sessionUnavailable.checking')
    )

    pending.resolve(session(false))
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('session-unavailable')
    expect(page.get('button').element).toBe(retry.element)
    expect(document.activeElement).toBe(retry.element)
    expect(retry.attributes('aria-disabled')).toBeUndefined()
    expect(page.get('[role="status"]').text()).toBe(i18n.global.t('error.tryAgain'))

    loadAuth.mockResolvedValue(session(true, true))
    await retry.trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(destination))
  })

  it('does not redirect when a late retry succeeds while the user is leaving', async () => {
    await router.push(destination)
    const page = mountRoute()
    const pending = Promise.withResolvers<AuthStore>()
    loadAuth.mockReturnValueOnce(pending.promise)
    await page.get('button').trigger('click')

    const leaving = Promise.withResolvers<void>()
    const allowLeave = Promise.withResolvers<void>()
    const dropGuard = router.beforeEach((to) => {
      if (to.name !== 'about') return
      leaving.resolve()
      return allowLeave.promise
    })

    try {
      const navigation = router.push('/about')
      await leaving.promise
      pending.resolve(session(true, true))
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('session-unavailable')
      expect(loadAuth).toHaveBeenCalledTimes(2)
      allowLeave.resolve()
      expect(await navigation).toBeUndefined()
      expect(router.currentRoute.value.name).toBe('about')
    } finally {
      allowLeave.resolve()
      dropGuard()
    }
  })

  it('keeps the existing login redirect for a confirmed visitor', async () => {
    loadAuth.mockResolvedValue(session(true))
    await router.push(destination)
    expect(router.currentRoute.value).toMatchObject({
      name: 'login',
      query: { redirect: destination },
    })
  })

  it.each([
    { initialized: true, refreshed: false, target: 'login' },
    { initialized: true, refreshed: true, target: 'login' },
    { initialized: false, refreshed: false, target: 'session-unavailable' },
  ])(
    'rechecks the current session before opening favorites: %o',
    async ({ initialized, refreshed, target }) => {
      const store = session(true, true)
      const refresh = Promise.withResolvers<boolean>()
      vi.mocked(store.ensureFreshAuthz).mockReturnValueOnce(refresh.promise)
      loadAuth.mockResolvedValue(store)
      await router.push('/about')
      const page = mountRoute()

      const navigation = router.push(destination)
      await vi.waitFor(() =>
        expect(store.ensureFreshAuthz).toHaveBeenCalledExactlyOnceWith('authenticated')
      )
      Object.assign(store, { isAuthenticated: false, isInitialized: initialized })
      refresh.resolve(refreshed)
      await navigation

      expect(router.currentRoute.value).toMatchObject({
        name: target,
        query: { redirect: destination },
      })
      expect(page.find('#saved').exists()).toBe(false)
    }
  )

  it.each([destination, '/profile/security'])(
    'does not redirect a later public visit when the check for %s expires',
    async (path) => {
      const store = session(true, true)
      const refresh = Promise.withResolvers<boolean>()
      vi.mocked(store.ensureFreshAuthz).mockReturnValueOnce(refresh.promise)
      loadAuth.mockResolvedValue(store)
      await router.push('/session-unavailable')
      const navigation = router.push(path)
      await vi.waitFor(() => expect(store.ensureFreshAuthz).toHaveBeenCalledOnce())
      await router.push('/about')
      Object.assign(store, { isAuthenticated: false })
      refresh.resolve(false)
      await navigation
      expect(router.currentRoute.value.name).toBe('about')
      expect(loadAuth).toHaveBeenCalledOnce()
    }
  )

  it('does not open the login page if a visitor stays on the current public page during session initialization', async () => {
    const pending = Promise.withResolvers<AuthStore>()
    loadAuth.mockReturnValueOnce(pending.promise)
    await router.push('/about')
    const navigation = router.push(destination)
    await vi.waitFor(() => expect(loadAuth).toHaveBeenCalledOnce())
    await router.push('/about')
    pending.resolve(session(true))
    await navigation
    expect(router.currentRoute.value.name).toBe('about')
  })

  it('still requires explicit reauthentication for sensitive routes in degraded mode', async () => {
    const store = session(true, true)
    loadAuth.mockResolvedValue(store)
    enterRiskMode('fixture')
    try {
      await router.push('/profile/security')
      expect(router.currentRoute.value).toMatchObject({
        name: 'login',
        query: { redirect: '/profile/security', reauth: 'sensitive' },
      })
      expect(store.ensureFreshAuthz).not.toHaveBeenCalled()
    } finally {
      resetRiskMode()
    }
  })

  it('redirects to login when retry confirms a visitor', async () => {
    await router.push(destination)
    const page = mountRoute()
    loadAuth.mockResolvedValue(session(true))
    await page.get('button').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value).toMatchObject({
        name: 'login',
        query: { redirect: destination },
      })
    })
  })

  it.each(['delivered', 'lost before gateway', 'lost before browser'] as const)(
    'handles committed refresh credentials %s',
    async (delivery) => {
      const origin = 'https://momichan.com'
      const internal = 'https://identity.fixture.test'
      const backend = 'https://api.fixture.test'
      const accessCookie = '__Host-momi_bff_at'
      const refreshCookie = '__Host-momi_bff_rt'
      const csrfCookie = '__Host-momi_origin_csrf'
      const csrf = 'synthetic-csrf'
      const user = { id: 'fixture-user', username: 'fixture', email: 'fixture@example.test' }
      const browserCookies = new Map([
        [refreshCookie, 'old-refresh'],
        [csrfCookie, csrf],
      ])
      let currentRefresh = 'old-refresh'
      const refreshRequests: unknown[] = []
      const requests: { status: number; setCookies: number }[] = []
      document.cookie = `${csrfCookie}=${csrf}; Secure; Path=/`

      vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
        const url = new URL(input, origin)
        if (url.origin === internal) {
          const payload = JSON.parse(String(init.body))
          if (url.pathname.endsWith('/refresh')) {
            refreshRequests.push(payload.refresh_token)
            if (payload.refresh_token !== currentRefresh) {
              return Response.json({ detail: 'Refresh token has been revoked' }, { status: 401 })
            }
            currentRefresh = 'new-refresh'
            if (delivery === 'lost before gateway') throw new TypeError('Identity reply lost')
            return Response.json({
              data: {
                access_token: 'new-access',
                refresh_token: currentRefresh,
                expires_in: 3600,
                user,
              },
            })
          }
          if (url.pathname.endsWith('/session:resolve') && payload.access_token === 'new-access') {
            return Response.json({ data: { user } })
          }
        }
        if (url.origin === backend && url.pathname.endsWith('/auth/me')) {
          return Response.json({ data: user })
        }
        if (url.origin !== origin || !url.pathname.startsWith('/api/v1/')) {
          throw Error(`Unexpected fixture request: ${url}`)
        }
        const headers = new Headers(init.headers)
        headers.set('Origin', origin)
        headers.set(
          'Cookie',
          [...browserCookies].map(([name, value]) => `${name}=${value}`).join('; ')
        )
        const response = await gateway({
          request: new Request(url, { ...init, headers }),
          env: {
            API_BASE_URL: backend,
            BACKEND_INTERNAL_ORIGIN: internal,
            BACKEND_INTERNAL_AUTH_SHARED_SECRET: 'synthetic-shared-key',
            INTERNAL_API_GATEWAY_SHARED_SECRET: 'synthetic-shared-key',
          },
          params: { path: url.pathname.slice('/api/'.length).split('/') },
        })
        if (!url.pathname.endsWith('/session:resolve')) return response

        const cookies = response.headers.getSetCookie()
        requests.push({ status: response.status, setCookies: cookies.length })
        if (delivery === 'lost before browser' && requests.length === 1) {
          throw new TypeError('Gateway reply lost before headers arrived')
        }
        for (const cookie of cookies) {
          const pair = cookie.split(';')[0]!
          const separator = pair.indexOf('=')
          browserCookies.set(pair.slice(0, separator), pair.slice(separator + 1))
        }
        return response
      })

      const state = {
        user: ref(null),
        runtimeAuthzCache: ref(null),
        sessionExpiresAt: ref(null),
        stepUpRequired: ref(false),
        isInitialized: ref(false),
      }
      const controller = createAuthSessionController({ router, state })
      loadAuth.mockImplementation(async (options) => {
        if (options?.initialize) await controller.ensureAuthInitialized()
        return session(state.isInitialized.value, Boolean(state.user.value))
      })

      try {
        await router.replace('/about')
        const page = mountRoute()
        await router.replace(destination)
        expect(currentRefresh).toBe('new-refresh')
        expect(refreshRequests).toEqual(['old-refresh'])

        const committedReply =
          delivery === 'lost before gateway'
            ? { status: 503, setCookies: 0 }
            : { status: 200, setCookies: 2 }
        const delivered = delivery === 'delivered'
        expect(requests).toEqual([committedReply])
        expect(browserCookies.get(accessCookie)).toBe(delivered ? 'new-access' : undefined)
        expect(browserCookies.get(refreshCookie)).toBe(delivered ? 'new-refresh' : 'old-refresh')
        expect(router.currentRoute.value).toMatchObject(
          delivered ? { fullPath: destination } : { name: 'session-unavailable' }
        )
        if (delivered) return

        await page.get('button').trigger('click')
        await vi.waitFor(() =>
          expect(page.get('button').attributes('aria-disabled')).toBeUndefined()
        )
        expect(requests).toEqual([committedReply, { status: 503, setCookies: 0 }])
        expect(refreshRequests).toEqual(['old-refresh', 'old-refresh'])
        expect(browserCookies.get(refreshCookie)).toBe('old-refresh')
        expect(browserCookies.has(accessCookie)).toBe(false)
        expect(state.isInitialized.value).toBe(false)
        expect(page.find('#saved').exists()).toBe(false)

        const signIn = page.get('a')
        expect(signIn.text()).toBe(i18n.global.t('auth.loginButton'))
        await signIn.trigger('click')
        await vi.waitFor(() =>
          expect(router.currentRoute.value).toMatchObject({
            name: 'login',
            query: { redirect: destination },
          })
        )
        expect(refreshRequests).toHaveLength(2)
      } finally {
        document.cookie = `${csrfCookie}=; Secure; Path=/; Max-Age=0`
      }
    }
  )

  it('offers a home link and does not check auth for an invalid target', async () => {
    await router.push({ name: 'session-unavailable', query: { redirect: '/about' } })
    const page = mountRoute()
    expect(page.find('button').exists()).toBe(false)
    expect(page.get('a').attributes('href')).toBe('/')
    expect(loadAuth).not.toHaveBeenCalled()
  })
})
