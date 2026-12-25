import assert from 'node:assert/strict'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { Pinia } from 'pinia'
import type { Router } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type AuthStore = ReturnType<(typeof import('@/stores'))['useAuthStore']>
type GoogleService = typeof import('@/services/googleAuthService')

const state = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
  fetch: vi.fn(() => {
    throw new Error('Unexpected network request in auth return journey')
  }),
  unexpectedRequests: [] as string[],
  serverRedirect: undefined as string | undefined,
}))

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return { ...actual, createWebHistory: actual.createMemoryHistory }
})
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>()
  return { ...actual, apiClient: { ...actual.apiClient, post: state.post, get: state.get } }
})
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))
vi.mock('@/utils/device', () => ({
  getDeviceInfo: () => ({ device_name: 'Fixture', device_type: 'desktop' }),
  getScreenResolution: () => '1440x900',
  getTimezone: () => 'Asia/Taipei',
}))
vi.mock('@/utils/fingerprint', () => ({
  getDeviceFingerprint: async () => 'fixture',
  getDeviceFingerprintMetadata: async () => ({
    value: 'fixture',
    source: 'oss_browser',
    componentsVersion: 'fixture',
  }),
}))
vi.mock('@/composables/useTurnstileConfig', async () => {
  const { ref } = await import('vue')
  return {
    useTurnstileConfig: () => ({
      turnstileSiteKey: ref('site-key'),
      turnstileEnabled: ref(true),
    }),
  }
})
// Keep production routes/guards, authentication pages and comment forms; simplify destination shells.
vi.mock('@/features/journal/JournalPage.vue', () => ({
  default: { template: '<main data-testid="business-target">Business target</main>' },
}))
vi.mock('@/layouts/ProfileLayout.vue', () => ({
  default: { template: '<router-view />' },
}))
vi.mock('@/layouts/CommunityLayout.vue', () => ({
  default: { template: '<router-view />' },
}))
vi.mock('@/views/PostDetailPage.vue', async () => {
  const { h } = await import('vue')
  const { default: CommentForm } = await import('@/components/comment/CommentForm.vue')
  return {
    default: {
      setup: () => () =>
        h('main', { id: 'comments' }, [
          h(CommentForm, { postId: 'aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa' }),
        ]),
    },
  }
})
vi.mock('@/views/DiscussionDetailPage.vue', async () => {
  const { h } = await import('vue')
  const { default: DiscussionCommentForm } =
    await import('@/components/community/DiscussionCommentForm.vue')
  return {
    default: {
      setup: () => () =>
        h('main', { id: 'comments' }, [
          h(DiscussionCommentForm, { discussionId: 'bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb' }),
        ]),
    },
  }
})

const user = {
  id: 'fixture',
  username: 'fixture',
  email: 'fixture@example.com',
  created_at: '',
}
const summary = { authenticated: true, user, permission_version: 1 }
const businessTarget = '/profile/favorites?from=login&returnTo=%2Fprofile#saved'
const commentTargets = [
  {
    kind: 'post',
    target: '/post/aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa?from=comment&filter=two%20words#comments',
    composer: '[data-testid="comment-composer"]',
  },
  {
    kind: 'discussion',
    target:
      '/community/discussions/bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb?from=comment&filter=two%20words#comments',
    composer: '[data-testid="discussion-comment-composer"]',
  },
]
const missingHandoffKey = 'auth.error.callbackMissingHandoffCode'
let pinia: Pinia
let router: Router
let authStore: AuthStore
let googleService: GoogleService
let wrapper: VueWrapper | undefined
let cleanupTasks: (() => void)[] = []
let disposeAuthListener: (() => void) | undefined

async function enterLogin(target: string) {
  disposeAuthListener = authStore.setupAuthListener()
  expect(await router.replace({ path: '/login', query: { redirect: target } })).toBeUndefined()
  await flushPromises()
  expect(wrapper?.find('#login-identifier').exists()).toBe(true)
  const { ensureAuthStoreLoaded } = await import('@/services/authSurface')
  expect(await ensureAuthStoreLoaded({ initialize: false })).toBe(authStore)
}

async function submitPassword(target: string, serverRedirect?: string) {
  state.serverRedirect = serverRedirect
  await enterLogin(target)
  await completePasswordLogin()
}

async function completePasswordLogin() {
  const replace = vi.spyOn(router, 'replace')
  await wrapper!.get('#login-identifier').setValue('fixture')
  await wrapper!.get('#login-password').setValue('test-password')
  await wrapper!.get('form').trigger('submit')
  await flushPromises()
  expect(replace).toHaveBeenCalledTimes(1)
  await replace.mock.results[0]!.value
  await flushPromises()
  expect(state.post.mock.calls.filter(([path]) => path === '/auth/login')).toHaveLength(1)
  expect(authStore.isAuthenticated).toBe(true)
}

async function enterAuthFromComment(target: string, composer: string, entry: 'login' | 'register') {
  disposeAuthListener = authStore.setupAuthListener()
  expect(await router.push(target)).toBeUndefined()
  await flushPromises()
  const form = wrapper!.get(composer)
  expect(form.find('textarea').exists()).toBe(false)
  const button = form.findAll('button').find((candidate) => candidate.text() === `nav.${entry}`)
  expect(button).toBeDefined()
  const push = vi.spyOn(router, 'push')
  await button!.trigger('click')
  expect(push).toHaveBeenCalledTimes(1)
  expect(push).toHaveBeenCalledWith({
    path: `/${entry}`,
    query: { redirect: router.resolve(target).fullPath },
  })
  await expect(push.mock.results[0]?.value).resolves.toBeUndefined()
  expect(router.currentRoute.value.path).toBe(`/${entry}`)
  await flushPromises()
}

function expectCommentReturn(target: string, composer: string) {
  const source = router.resolve(target)
  expect(router.currentRoute.value.fullPath).toBe(
    router.resolve({ path: source.path, query: source.query, hash: source.hash }).fullPath
  )
  expect(router.currentRoute.value.query).toEqual(source.query)
  expect(router.currentRoute.value.hash).toBe(source.hash)
  expect(authStore.isAuthenticated).toBe(true)
  expect(wrapper!.get(`${composer} textarea`).attributes('disabled')).toBeUndefined()
}

function outcome() {
  return {
    authenticated: authStore.isAuthenticated,
    fullPath: router.currentRoute.value.fullPath,
    missingHandoff: wrapper!.text().includes(missingHandoffKey),
  }
}

function businessFullPath() {
  return router.resolve({
    name: 'profile-favorites',
    query: { from: 'login', returnTo: '/profile' },
    hash: '#saved',
  }).fullPath
}

describe('post-auth return journey with the production router and real auth store', () => {
  beforeEach(async () => {
    cleanupTasks = []
    disposeAuthListener = undefined
    vi.resetModules()
    state.serverRedirect = undefined
    state.unexpectedRequests = []
    state.fetch.mockClear()
    vi.stubGlobal('fetch', state.fetch)
    for (const name of ['XMLHttpRequest', 'WebSocket', 'EventSource']) {
      vi.stubGlobal(
        name,
        class {
          constructor() {
            state.unexpectedRequests.push(name)
            throw new Error(`Unexpected network transport ${name}`)
          }
        }
      )
    }
    localStorage.clear()
    sessionStorage.clear()
    const previousUrl = window.location.href
    const previousName = window.name
    const previousOpener = Object.getOwnPropertyDescriptor(window, 'opener')
    const previousHead = document.head.innerHTML
    const previousLanguage = document.documentElement.lang
    cleanupTasks.push(() => {
      window.history.replaceState({}, '', previousUrl)
      window.name = previousName
      if (previousOpener) Object.defineProperty(window, 'opener', previousOpener)
      else Reflect.deleteProperty(window, 'opener')
      document.head.innerHTML = previousHead
      document.documentElement.lang = previousLanguage
    })
    window.history.replaceState({}, '', '/')
    window.name = ''
    Object.defineProperty(window, 'opener', { configurable: true, value: null })
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query === '(pointer: coarse)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: () => true,
      }))
    )
    vi.stubGlobal(
      'PublicKeyCredential',
      class {
        static isConditionalMediationAvailable() {
          return Promise.resolve(false)
        }
      }
    )
    state.post.mockReset().mockImplementation(async (path: string) => {
      if (path === '/client/init') {
        return {
          client_token: 'fixture-token',
          client_secret: 'fixture-secret',
          trust_level: 'basic',
          challenge_required: false,
        }
      }
      if (path === '/client/verify') return { success: true, trust_level: 'verified' }
      if (path === '/email/send-registration-code') {
        return { message: 'Code sent', register_token: 'fixture-registration', expires_in: 300 }
      }
      if (path === '/auth/register') return { user: { ...user, email: 'fixture@gmail.com' } }
      if (path === '/auth/login' || path === '/auth/google/exchange') {
        return {
          ...summary,
          ...(state.serverRedirect === undefined ? {} : { return_to: state.serverRedirect }),
        }
      }
      state.unexpectedRequests.push(`POST ${path}`)
      throw new Error(`Unexpected transport POST ${path}`)
    })
    state.get.mockReset().mockImplementation(async (path: string) => {
      if (path === '/auth/me') {
        return {
          ...user,
          permission_version: 1,
          auth_source: 'session',
          identity_provider: 'local',
          linked_providers: ['local'],
        }
      }
      if (path === '/2fa/status') return { webauthn_credentials: [{}] }
      state.unexpectedRequests.push(`GET ${path}`)
      throw new Error(`Unexpected transport GET ${path}`)
    })

    const { createPinia, setActivePinia, disposePinia } = await import('pinia')
    const { defineComponent, h } = await import('vue')
    const { RouterView } = await import('vue-router')
    pinia = createPinia()
    cleanupTasks.push(() => disposePinia(pinia))
    setActivePinia(pinia)
    router = (await import('@/router')).default
    cleanupTasks.push(() => router.options.history.destroy())
    const { useAuthStore } = await import('@/stores')
    const { clearAuthRuntimeSession } = await import('@/api/client/auth-runtime')
    cleanupTasks.push(clearAuthRuntimeSession)
    const { clientSecurityManager } = await import('@/api/clientSecurityService')
    cleanupTasks.push(() => clientSecurityManager.clear())
    const i18n = (await import('@/i18n')).default
    googleService = await import('@/services/googleAuthService')
    cleanupTasks.push(() => {
      googleService.clearPendingGoogleAuthRequest()
      googleService.setGoogleAuthRedirectHandlerForTesting(null)
    })
    clientSecurityManager.clear()
    let createdAuthStore: AuthStore | undefined
    cleanupTasks.push(() => createdAuthStore?.cleanup())
    cleanupTasks.push(() => disposeAuthListener?.())
    const root = defineComponent({
      setup() {
        createdAuthStore = authStore = useAuthStore(pinia)
        authStore.clearLocalSession()
        return () => h(RouterView)
      },
    })
    const mountedWrapper = mount(root, {
      global: {
        plugins: [pinia, i18n, router],
        mocks: { $t: (key: string) => key },
        stubs: {
          TurnstileWidget: defineComponent({
            name: 'TurnstileWidget',
            emits: ['verify', 'expire', 'error'],
            setup(_, { expose }) {
              expose({ reset: vi.fn(), execute: vi.fn().mockResolvedValue('challenge-token') })
            },
            template: '<div />',
          }),
        },
      },
    })
    wrapper = mountedWrapper
    cleanupTasks.push(() => {
      try {
        mountedWrapper.unmount()
      } finally {
        if (wrapper === mountedWrapper) wrapper = undefined
      }
    })
    await router.isReady()
    await flushPromises()
  })

  afterEach(async () => {
    const cleanupErrors: unknown[] = []
    try {
      for (const cleanup of cleanupTasks.reverse()) {
        try {
          cleanup()
        } catch (error) {
          cleanupErrors.push(error)
        }
      }
      cleanupTasks = []
      await flushPromises()
      assert.deepEqual(state.unexpectedRequests, [])
      assert.equal(state.fetch.mock.calls.length, 0)
      assert.deepEqual(cleanupErrors, [])
    } finally {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  })

  it.each(commentTargets)(
    'returns from the $kind comment login entry with query and hash',
    async ({ target, composer }) => {
      await enterAuthFromComment(target, composer, 'login')
      expect(router.currentRoute.value.query['redirect']).toBe(target)
      await completePasswordLogin()
      expectCommentReturn(target, composer)
    }
  )

  it.each(commentTargets)(
    'returns after ordinary registration and login from the $kind comment entry',
    async ({ target, composer }) => {
      await enterAuthFromComment(target, composer, 'register')
      await wrapper!.get('#reg-email').setValue('fixture@gmail.com')
      await wrapper!.get('form').trigger('submit')
      await flushPromises()
      expect(wrapper!.find('#reg-username').exists()).toBe(true)
      await wrapper!.get('#reg-username').setValue('fixture')
      await wrapper!.get('#reg-password').setValue('ReturnJourney42!')
      await wrapper!.get('#reg-confirm-password').setValue('ReturnJourney42!')
      const codeInputs = wrapper!.findAll('.code-digit')
      expect(codeInputs).toHaveLength(6)
      for (const input of codeInputs) await input.setValue('1')
      await wrapper!.get('form').trigger('submit')
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
      await flushPromises()
      expect(state.post.mock.calls.filter(([path]) => path === '/auth/register')).toHaveLength(1)
      expect(authStore.isAuthenticated).toBe(false)
      expect(router.currentRoute.value.query['redirect']).toBe(target)
      await completePasswordLogin()
      expectCommentReturn(target, composer)
    }
  )

  it.each(commentTargets)(
    'keeps the $kind source through both authentication footer links',
    async ({ target, composer }) => {
      await enterAuthFromComment(target, composer, 'login')
      await wrapper!.get('.auth-footer a[href^="/register"]').trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/register'))
      await flushPromises()
      expect(router.currentRoute.value.query['redirect']).toBe(target)
      await wrapper!.get('.auth-footer a[href^="/login"]').trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
      await flushPromises()
      await completePasswordLogin()
      expectCommentReturn(target, composer)
    }
  )

  it.each(commentTargets)(
    'keeps history back to the $kind guest comment source',
    async ({ target, composer }) => {
      await enterAuthFromComment(target, composer, 'login')
      router.back()
      await vi.waitFor(() =>
        expect(router.currentRoute.value.fullPath).toBe(router.resolve(target).fullPath)
      )
      await flushPromises()
      expect(authStore.isAuthenticated).toBe(false)
      expect(wrapper!.get(composer).text()).toContain('comment.loginRequiredTitle')
      expect(wrapper!.get(composer).find('textarea').exists()).toBe(false)
    }
  )

  it('returns to the protected business page with its complete query and hash', async () => {
    await submitPassword(businessTarget)
    expect(outcome()).toEqual({
      authenticated: true,
      fullPath: businessFullPath(),
      missingHandoff: false,
    })
    expect(router.currentRoute.value.query).toEqual({ from: 'login', returnTo: '/profile' })
    expect(router.currentRoute.value.hash).toBe('#saved')
    expect(router.currentRoute.value.name).toBe('profile-favorites')
    expect(wrapper!.find('[data-testid="business-target"]').exists()).toBe(true)
  })

  it('lets the real guest-only guard send an ordinary login return target home', async () => {
    await submitPassword('/login?source=return#resume')
    expect(outcome()).toEqual({ authenticated: true, fullPath: '/', missingHandoff: false })
    expect(router.currentRoute.value.name).toBe('home')
  })

  it('keeps the explicit sensitive-reauth login route available after authentication', async () => {
    const target = '/login?reauth=sensitive&redirect=%2Fprofile%2Fsecurity#verify'
    await submitPassword(target)
    expect(outcome()).toEqual({
      authenticated: true,
      fullPath: router.resolve({
        name: 'login',
        query: { reauth: 'sensitive', redirect: '/profile/security' },
        hash: '#verify',
      }).fullPath,
      missingHandoff: false,
    })
    expect(router.currentRoute.value.query).toEqual({
      reauth: 'sensitive',
      redirect: '/profile/security',
    })
    expect(router.currentRoute.value.hash).toBe('#verify')
    expect(router.currentRoute.value.name).toBe('login')
    expect(wrapper!.find('#login-identifier').exists()).toBe(true)
  })

  it('does not enter a missing-handoff error page after successful password authentication', async () => {
    await submitPassword('/auth/callback#resume')
    expect(outcome()).toEqual({ authenticated: true, fullPath: '/', missingHandoff: false })
  })

  it('ignores a callback server return target in favor of the original business target', async () => {
    await submitPassword(businessTarget, '/auth/callback?source=return#resume')
    expect(outcome()).toEqual({
      authenticated: true,
      fullPath: businessFullPath(),
      missingHandoff: false,
    })
    expect(router.currentRoute.value.query).toEqual({ from: 'login', returnTo: '/profile' })
    expect(router.currentRoute.value.hash).toBe('#saved')
  })

  it('preserves the callback error for a direct visit with no handoff', async () => {
    window.history.replaceState({}, '', '/auth/callback#resume')
    expect(await router.replace('/auth/callback#resume')).toBeUndefined()
    await flushPromises()
    expect(outcome()).toEqual({
      authenticated: false,
      fullPath: '/auth/callback#resume',
      missingHandoff: true,
    })
    expect(state.post).not.toHaveBeenCalled()
  })

  it('completes the same-page Google handoff and rejects a callback result target', async () => {
    await enterLogin(businessTarget)
    const startRedirect = vi.fn()
    googleService.setGoogleAuthRedirectHandlerForTesting(startRedirect)
    const googleButton = wrapper!
      .findAll('button')
      .find((button) => button.text() === 'auth.googleLoginButton')
    expect(googleButton).toBeDefined()
    await googleButton!.trigger('click')
    await flushPromises()
    expect(startRedirect).toHaveBeenCalledTimes(1)
    expect(googleService.getPendingGoogleAuthRequest()).toMatchObject({
      mode: 'redirect',
      intent: 'login',
      redirectTo: businessTarget,
    })
    const startUrl = new URL(startRedirect.mock.calls[0]![0] as string)
    expect(startUrl.pathname).toBe('/api/v1/auth/google/start')
    expect(startUrl.searchParams.get('return_to')).toBe(businessTarget)

    state.serverRedirect = '/auth/callback#resume'
    const callbackPath = '/auth/callback?handoff_code=fixture-handoff'
    window.history.replaceState({}, '', callbackPath)
    const replace = vi.spyOn(router, 'replace')
    expect(await router.push(callbackPath)).toBeUndefined()
    await flushPromises()
    expect(replace).toHaveBeenCalledTimes(1)
    await replace.mock.results[0]!.value
    await flushPromises()
    expect(state.post.mock.calls.filter(([path]) => path === '/auth/google/exchange')).toHaveLength(
      1
    )
    expect(outcome()).toEqual({
      authenticated: true,
      fullPath: businessFullPath(),
      missingHandoff: false,
    })
    expect(router.currentRoute.value.query).toEqual({ from: 'login', returnTo: '/profile' })
    expect(router.currentRoute.value.hash).toBe('#saved')
    expect(googleService.getPendingGoogleAuthRequest()).toBeNull()
    expect(new URL(window.location.href).searchParams.has('handoff_code')).toBe(false)
    expect(wrapper!.find('[data-testid="business-target"]').exists()).toBe(true)
  })
})
