import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { computed, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRouter, createMemoryHistory } from 'vue-router'

const securityPageState = vi.hoisted(() => ({
  otherSessionsCount: 1,
  fetchSessions: vi.fn().mockResolvedValue(undefined),
  resetSessionState: vi.fn(),
  revokeAllOthers: vi.fn().mockResolvedValue(undefined),
  getProfile: vi.fn().mockResolvedValue({
    username: 'domi',
    full_name: 'Domi',
    email: 'domi@example.com',
    bio: '',
    avatar_url: '',
    created_at: '2026-04-01T00:00:00.000Z',
    identity_provider: 'local',
  }),
  getMySecuritySummary: vi.fn().mockResolvedValue({
    total_logins: 12,
    failed_logins: 1,
    password_changes: 1,
    new_devices: 2,
    security_events: 4,
    last_login: '2026-04-28T00:00:00.000Z',
    last_password_change: '2026-04-21T00:00:00.000Z',
  }),
  authUser: {
    id: 'user-a',
    username: 'domi',
    email: 'domi@example.com',
    identity_provider: 'local',
  },
}))

const authSessionState = reactive({
  user: { ...securityPageState.authUser },
  isLoggingOut: false,
})

const deviceSessionState = reactive<{
  sessions: { id: string; is_trusted: boolean }[]
  isLoading: boolean
  fetchFailed: boolean
  isRevoking: boolean
}>({ sessions: [], isLoading: false, fetchFailed: false, isRevoking: false })

const locale = ref('en')

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({
    t: (key: string) => (key === 'common.error' ? '出错了' : key),
    locale,
  }),
}))

vi.mock('@/composables/useSessionManagement', () => ({
  useSessionManagement: () => ({
    sessions: computed(() => deviceSessionState.sessions),
    isLoading: computed(() => deviceSessionState.isLoading),
    fetchFailed: computed(() => deviceSessionState.fetchFailed),
    isRevoking: computed(() => deviceSessionState.isRevoking),
    revokingSessionIds: ref(new Set<string>()),
    otherSessionsCount: computed(() => securityPageState.otherSessionsCount),
    fetchSessions: securityPageState.fetchSessions,
    resetSessionState: securityPageState.resetSessionState,
    revokeAllOthers: securityPageState.revokeAllOthers,
  }),
}))

vi.mock('@/components/profile/ProfileSubPageHeader.vue', () => ({
  default: {
    props: ['title', 'subtitle', 'hint'],
    template:
      '<header><h1>{{ title }}</h1><p>{{ subtitle }}</p><p>{{ hint }}</p><slot name="actions" /></header>',
  },
}))

vi.mock('@/components/profile/ProfileSecurityCredentialsSection.vue', () => ({
  default: {
    props: ['profile', 'authUser'],
    template: '<section data-testid="profile-security-credentials" />',
  },
}))

vi.mock('@/components/profile/ProfileSecurityMfaSection.vue', () => ({
  default: {
    template: '<section data-testid="profile-security-mfa" />',
  },
}))

vi.mock('@/components/profile/ProfileSecurityTab.vue', () => ({
  default: {
    props: ['showHeader'],
    template:
      '<section data-testid="profile-security-activity" :data-header="String(showHeader)" />',
  },
}))

vi.mock('@/components/profile/DeviceManagement.vue', () => ({
  default: {
    name: 'DeviceManagement',
    props: ['sessionManagement'],
    template:
      '<div data-testid="profile-security-devices" :data-count="sessionManagement.sessions.value.length" :data-session-ids="sessionManagement.sessions.value.map((session) => session.id)" :data-loading="String(sessionManagement.isLoading.value)" />',
  },
}))

vi.mock('@/components/ui/Button.vue', () => ({
  default: {
    props: ['disabled', 'loading'],
    emits: ['click'],
    template:
      '<button type="button" :disabled="disabled || loading" :aria-busy="loading ? \'true\' : undefined" @click="$emit(\'click\')"><slot /></button>',
  },
}))

vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: {
    props: ['variant', 'description'],
    emits: ['action'],
    template:
      '<div data-testid="state-indicator" :data-variant="variant" :data-description="description" />',
  },
}))

vi.mock('@/api', () => {
  class MockApiError extends Error {
    status: number

    constructor(status: number, message: string) {
      super(message)
      this.status = status
    }
  }

  return {
    ApiError: MockApiError,
    auditService: {
      getMySecuritySummary: securityPageState.getMySecuritySummary,
    },
    userService: {
      getProfile: securityPageState.getProfile,
    },
  }
})

vi.mock('@/stores', () => ({
  useAuthStore: () => authSessionState,
}))

import appRouter, { createScrollBehavior } from '@/router'
import ProfileSecurityPage from '../ProfileSecurityPage.vue'

enableAutoUnmount(afterEach)

function createTestRouter(initialPath = '/profile/security', withScroll = false) {
  const router = createRouter({
    history: createMemoryHistory(),
    ...(withScroll ? { scrollBehavior: createScrollBehavior() } : {}),
    routes: [
      {
        path: '/profile/security',
        component: ProfileSecurityPage,
        meta: appRouter.resolve('/profile/security').meta,
      },
    ],
  })

  return router
    .push(initialPath)
    .then(() => router.isReady())
    .then(() => router)
}

describe('ProfileSecurityPage', () => {
  beforeEach(() => {
    locale.value = 'en'
    deviceSessionState.sessions = [
      { id: 'user-a-current', is_trusted: true },
      { id: 'user-a-other', is_trusted: false },
    ]
    deviceSessionState.isLoading = false
    deviceSessionState.fetchFailed = false
    deviceSessionState.isRevoking = false
    authSessionState.user = { ...securityPageState.authUser }
    authSessionState.isLoggingOut = false
    securityPageState.fetchSessions.mockClear()
    securityPageState.fetchSessions.mockImplementation(async () => {
      if (!authSessionState.isLoggingOut) {
        deviceSessionState.sessions = [
          { id: `${authSessionState.user.id}-current`, is_trusted: true },
          { id: `${authSessionState.user.id}-other`, is_trusted: false },
        ]
      }
    })
    securityPageState.resetSessionState.mockClear()
    securityPageState.resetSessionState.mockImplementation(() => {
      deviceSessionState.sessions = []
      deviceSessionState.isLoading = false
    })
    securityPageState.revokeAllOthers.mockClear()
    securityPageState.getProfile.mockClear()
    securityPageState.getMySecuritySummary.mockClear()
  })

  it('renders the security console with overview entries and a default credentials workspace', async () => {
    const router = await createTestRouter()
    const wrapper = mount(ProfileSecurityPage, {
      global: {
        plugins: [router],
        mocks: {
          $t: (key: string) => key,
        },
        stubs: {
          Shield: true,
          ShieldAlert: true,
          Monitor: true,
          History: true,
        },
      },
    })

    await flushPromises()

    expect(wrapper.find('[data-testid="profile-security-page"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('profile.securityHubTitle')
    expect(wrapper.findAll('[role="tab"]')).toHaveLength(4)
    expect(wrapper.find('[data-testid="profile-security-workspace"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="profile-security-credentials-panel"]').isVisible()).toBe(
      true
    )
    expect(wrapper.find('[data-testid="profile-security-credentials"]').exists()).toBe(true)
    expect(securityPageState.fetchSessions).toHaveBeenCalledTimes(1)
    expect(securityPageState.getProfile).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('reformats the loaded last-login overview when the application locale changes', async () => {
    const router = await createTestRouter()
    const wrapper = mount(ProfileSecurityPage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    await flushPromises()

    const date = new Date('2026-04-28T00:00:00.000Z')
    for (const language of ['en', 'zh-CN', 'zh-TW', 'ja', 'en']) {
      locale.value = language
      await flushPromises()

      expect(wrapper.get('.security-stat:nth-child(3) .security-stat__hint').text()).toBe(
        new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
      )
    }
    expect(securityPageState.getMySecuritySummary).toHaveBeenCalledTimes(1)
    expect(securityPageState.getProfile).toHaveBeenCalledTimes(1)
    expect(securityPageState.fetchSessions).toHaveBeenCalledTimes(1)
  })

  it('clears the previous account and ignores its late security responses after switching accounts', async () => {
    const staleProfile =
      Promise.withResolvers<Awaited<ReturnType<typeof securityPageState.getProfile>>>()
    const staleSummary =
      Promise.withResolvers<Awaited<ReturnType<typeof securityPageState.getMySecuritySummary>>>()
    const currentProfile =
      Promise.withResolvers<Awaited<ReturnType<typeof securityPageState.getProfile>>>()
    const currentSummary =
      Promise.withResolvers<Awaited<ReturnType<typeof securityPageState.getMySecuritySummary>>>()
    securityPageState.getProfile.mockResolvedValueOnce({
      username: 'account-a',
      full_name: 'Account A',
      email: 'account-a@example.com',
      bio: '',
      avatar_url: '',
      created_at: '2026-04-01T00:00:00.000Z',
      identity_provider: 'local',
    })

    const router = await createTestRouter()
    const wrapper = mount(ProfileSecurityPage, {
      global: {
        plugins: [router],
        mocks: { $t: (key: string) => key },
        stubs: { Shield: true, ShieldAlert: true, Monitor: true, History: true },
      },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Account A')
    const initialSummary = await securityPageState.getMySecuritySummary.mock.results[0]?.value

    securityPageState.getProfile
      .mockReturnValueOnce(staleProfile.promise)
      .mockReturnValueOnce(currentProfile.promise)
    securityPageState.getMySecuritySummary
      .mockReturnValueOnce(staleSummary.promise)
      .mockReturnValueOnce(currentSummary.promise)
    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('common.refresh'))!
      .trigger('click')
    await flushPromises()

    const staleProfileSignal = securityPageState.getProfile.mock.calls[1]?.[0]?.signal
    const staleSummarySignal = securityPageState.getMySecuritySummary.mock.calls[1]?.[1]?.signal
    authSessionState.user.id = 'user-b'
    await flushPromises()

    expect(staleProfileSignal?.aborted).toBe(true)
    expect(staleSummarySignal?.aborted).toBe(true)
    expect(securityPageState.resetSessionState).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).not.toContain('Account A')

    staleProfile.resolve({
      username: 'user-a',
      full_name: 'Stale account A',
      email: 'user-a@example.com',
      bio: '',
      avatar_url: '',
      created_at: '2026-04-01T00:00:00.000Z',
      identity_provider: 'local',
    })
    staleSummary.resolve({ ...initialSummary, failed_logins: 99 })
    await flushPromises()
    expect(wrapper.text()).not.toContain('Stale account A')
    expect(wrapper.text()).not.toContain('99')

    currentProfile.resolve({
      username: 'user-b',
      full_name: 'Current account B',
      email: 'user-b@example.com',
      bio: '',
      avatar_url: '',
      created_at: '2026-04-01T00:00:00.000Z',
      identity_provider: 'local',
    })
    currentSummary.resolve({ ...initialSummary, failed_logins: 2 })
    await flushPromises()

    expect(wrapper.text()).toContain('Current account B')
    expect(wrapper.text()).not.toContain('Stale account A')
    expect(
      wrapper.get('[data-testid="profile-security-devices"]').attributes('data-session-ids')
    ).toBe('user-b-current,user-b-other')
    wrapper.unmount()
  })

  it('clears account data and blocks refresh requests while logout is pending', async () => {
    const router = await createTestRouter()
    const wrapper = mount(ProfileSecurityPage, {
      global: {
        plugins: [router],
        mocks: { $t: (key: string) => key },
        stubs: { Shield: true, ShieldAlert: true, Monitor: true, History: true },
      },
    })
    await flushPromises()
    const profileRequestCount = securityPageState.getProfile.mock.calls.length
    const summaryRequestCount = securityPageState.getMySecuritySummary.mock.calls.length

    authSessionState.isLoggingOut = true
    expect(securityPageState.resetSessionState).toHaveBeenCalledTimes(2)
    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('common.refresh'))!
      .trigger('click')
    await flushPromises()

    expect(securityPageState.getProfile).toHaveBeenCalledTimes(profileRequestCount)
    expect(securityPageState.getMySecuritySummary).toHaveBeenCalledTimes(summaryRequestCount)
    expect(securityPageState.fetchSessions).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="profile-security-credentials"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the latest account state when switching back before the original reads reject', async () => {
    const originalProfile = Promise.withResolvers<never>()
    const originalSummary = Promise.withResolvers<never>()
    const currentProfile = {
      username: 'user-a',
      full_name: 'Current account A',
      email: 'user-a@example.com',
      identity_provider: 'local',
    }
    securityPageState.getProfile
      .mockReturnValueOnce(originalProfile.promise)
      .mockResolvedValueOnce({ ...currentProfile, full_name: 'Account B' })
      .mockResolvedValueOnce(currentProfile)
    securityPageState.getMySecuritySummary
      .mockReturnValueOnce(originalSummary.promise)
      .mockResolvedValueOnce({ failed_logins: 1 })
      .mockResolvedValueOnce({ failed_logins: 2 })

    const router = await createTestRouter()
    const wrapper = mount(ProfileSecurityPage, {
      global: {
        plugins: [router],
        mocks: { $t: (key: string) => key },
        stubs: { Shield: true, ShieldAlert: true, Monitor: true, History: true },
      },
    })
    await flushPromises()
    authSessionState.user.id = 'user-b'
    authSessionState.user.id = 'user-a'
    await flushPromises()
    expect(wrapper.text()).toContain('Current account A')

    originalProfile.reject(new Error('Old profile failed'))
    originalSummary.reject(new Error('Old summary failed'))
    await flushPromises()

    expect(wrapper.text()).toContain('Current account A')
    expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)
    expect(securityPageState.getProfile).toHaveBeenCalledTimes(3)
    expect(securityPageState.getMySecuritySummary).toHaveBeenCalledTimes(3)
  })

  it('shows a translated fallback on a non-API profile error', async () => {
    securityPageState.getProfile.mockRejectedValueOnce(new Error())
    const router = await createTestRouter()
    const wrapper = mount(ProfileSecurityPage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="state-indicator"]').attributes('data-description')).toBe(
      '出错了'
    )
  })

  it('distinguishes unavailable device counts from an empty list and blocks stale actions', async () => {
    const router = await createTestRouter('/profile/security#devices')
    const wrapper = mount(ProfileSecurityPage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    const count = wrapper.get('.security-stat:nth-child(2) .security-stat__value')
    const revoke = wrapper.get('[data-testid="profile-security-devices-section"] button')
    expect(count.text()).toBe('2')
    deviceSessionState.isLoading = true
    await flushPromises()
    expect(count.text()).toBe('—')
    expect(revoke.attributes('disabled')).toBeDefined()
    deviceSessionState.isLoading = false
    deviceSessionState.fetchFailed = true
    await flushPromises()
    expect(count.text()).toBe('—')
    expect(revoke.attributes('disabled')).toBeDefined()
    deviceSessionState.sessions = []
    deviceSessionState.fetchFailed = false
    await flushPromises()
    expect(count.text()).toBe('0')
  })

  it('keeps the original return address when switching panels by click and keyboard', async () => {
    const returnTo = '/search?q=music#results'
    const router = await createTestRouter(
      '/profile/security?returnTo=' + encodeURIComponent(returnTo)
    )
    const wrapper = mount(ProfileSecurityPage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    await flushPromises()

    const devices = wrapper.get('#security-workspace-tab-devices')
    await devices.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.hash).toBe('#devices')
    expect(router.currentRoute.value.query['returnTo']).toBe(returnTo)

    await devices.trigger('keydown', { key: 'End' })
    await flushPromises()
    expect(router.currentRoute.value.hash).toBe('#activity')
    expect(router.currentRoute.value.query['returnTo']).toBe(returnTo)
    expect(wrapper.get('#activity').isVisible()).toBe(true)
  })

  it('opens the devices workspace and keeps revoke-all wired', async () => {
    const router = await createTestRouter('/profile/security#devices')
    const wrapper = mount(ProfileSecurityPage, {
      global: {
        plugins: [router],
        mocks: {
          $t: (key: string) => key,
        },
        stubs: {
          Shield: true,
          ShieldAlert: true,
          Monitor: true,
          History: true,
        },
      },
    })

    await flushPromises()

    expect(wrapper.find('[data-testid="profile-security-devices-section"]').isVisible()).toBe(true)
    expect(wrapper.find('[data-testid="profile-security-devices"]').attributes('data-count')).toBe(
      '2'
    )
    expect(
      wrapper.getComponent({ name: 'DeviceManagement' }).props('sessionManagement')
    ).toMatchObject({
      fetchSessions: securityPageState.fetchSessions,
      revokeAllOthers: securityPageState.revokeAllOthers,
    })

    const revokeButton = wrapper
      .findAll('button')
      .find((node) => node.text().includes('devices.revokeAll'))

    await revokeButton?.trigger('click')

    expect(securityPageState.revokeAllOthers).toHaveBeenCalledTimes(1)
    deviceSessionState.isRevoking = true
    await flushPromises()
    expect(revokeButton?.attributes('disabled')).toBeDefined()
    expect(revokeButton?.attributes('aria-busy')).toBe('true')
    await revokeButton?.trigger('click')
    expect(securityPageState.revokeAllOthers).toHaveBeenCalledTimes(1)

    deviceSessionState.isRevoking = false
    await flushPromises()
    expect(revokeButton?.attributes('disabled')).toBeUndefined()
    expect(revokeButton?.attributes('aria-busy')).toBeUndefined()
    await revokeButton?.trigger('click')
    expect(securityPageState.revokeAllOthers).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('reports the current panel, not the original link, when loading finishes', async () => {
    const profile = Promise.withResolvers<typeof securityPageState.authUser>()
    securityPageState.getProfile.mockReturnValueOnce(profile.promise)
    const router = await createTestRouter('/profile/security#devices')
    const originalMount = vi.fn()
    router.currentRoute.value.meta.onAnchorMounted = originalMount
    const wrapper = mount(ProfileSecurityPage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    expect(wrapper.find('#devices').exists()).toBe(false)

    await router.push({ hash: '#activity' })
    const currentMount = vi.fn()
    router.currentRoute.value.meta.onAnchorMounted = currentMount
    profile.resolve(securityPageState.authUser)
    await flushPromises()

    expect(wrapper.get('#activity').isVisible()).toBe(true)
    expect(currentMount).toHaveBeenCalledExactlyOnceWith(wrapper.get('#activity').element)
    expect(originalMount).not.toHaveBeenCalled()
  })

  it.each([
    { reducedMotion: false, behavior: 'smooth' },
    { reducedMotion: true, behavior: 'instant' },
  ])(
    'respects the motion preference when navigating between panel hashes (reduced: $reducedMotion)',
    async ({ reducedMotion, behavior }) => {
      const router = await createTestRouter('/profile/security', true)
      const wrapper = mount(ProfileSecurityPage, {
        attachTo: document.body,
        global: { plugins: [router], mocks: { $t: (key: string) => key } },
      })
      await flushPromises()
      await router.push({ hash: '#credentials' })
      await flushPromises()
      vi.mocked(window.scrollTo).mockClear()
      const panel = wrapper.get<HTMLElement>('[data-testid="profile-security-devices-section"]')
      panel.element.getBoundingClientRect = () => new DOMRect(0, 700, 390, 500)
      const scrollIntoView = vi.fn()
      panel.element.scrollIntoView = scrollIntoView

      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)' && reducedMotion,
      }))
      try {
        await router.push({ hash: '#devices' })
        await flushPromises()
        expect(panel.isVisible()).toBe(true)
        expect(window.scrollTo).toHaveBeenCalledExactlyOnceWith({ behavior, left: 0, top: 700 })
        expect(scrollIntoView).not.toHaveBeenCalled()
      } finally {
        vi.unstubAllGlobals()
      }
    }
  )

  it('switches workspace when activity hash is requested', async () => {
    const router = await createTestRouter('/profile/security#activity')
    const wrapper = mount(ProfileSecurityPage, {
      global: {
        plugins: [router],
        mocks: {
          $t: (key: string) => key,
        },
        stubs: {
          Shield: true,
          ShieldAlert: true,
          Monitor: true,
          History: true,
          RefreshCw: true,
          Fingerprint: true,
          Mail: true,
          ChevronRight: true,
        },
      },
    })

    await flushPromises()

    expect(wrapper.find('[data-testid="profile-security-activity-section"]').isVisible()).toBe(true)
    expect(
      wrapper.find('[data-testid="profile-security-activity"]').attributes('data-header')
    ).toBe('false')
    wrapper.unmount()
  })

  it('cancels profile and summary requests when the page unmounts', async () => {
    const profileRequest =
      Promise.withResolvers<Awaited<ReturnType<typeof securityPageState.getProfile>>>()
    const summaryRequest =
      Promise.withResolvers<Awaited<ReturnType<typeof securityPageState.getMySecuritySummary>>>()
    securityPageState.getProfile.mockReturnValueOnce(profileRequest.promise)
    securityPageState.getMySecuritySummary.mockReturnValueOnce(summaryRequest.promise)

    const router = await createTestRouter()
    const wrapper = mount(ProfileSecurityPage, {
      global: {
        plugins: [router],
        mocks: { $t: (key: string) => key },
        stubs: { Shield: true, ShieldAlert: true, Monitor: true, History: true },
      },
    })
    await flushPromises()

    const profileSignal = securityPageState.getProfile.mock.calls[0]?.[0]?.signal
    const summarySignal = securityPageState.getMySecuritySummary.mock.calls[0]?.[1]?.signal
    wrapper.unmount()

    expect(profileSignal?.aborted).toBe(true)
    expect(summarySignal?.aborted).toBe(true)

    profileRequest.resolve({
      username: 'late-profile',
      full_name: 'Late profile',
      email: 'late@example.com',
      bio: '',
      avatar_url: '',
      created_at: '2026-04-01T00:00:00.000Z',
      identity_provider: 'local',
    })
    summaryRequest.resolve({
      total_logins: 99,
      failed_logins: 99,
      password_changes: 99,
      new_devices: 99,
      security_events: 99,
    })
    await flushPromises()
  })
})
