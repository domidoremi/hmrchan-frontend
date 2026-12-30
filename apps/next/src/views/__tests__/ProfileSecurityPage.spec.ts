import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRouter, createMemoryHistory } from 'vue-router'
import { ApiError } from '@/api'

enableAutoUnmount(afterEach)

const securityPageState = vi.hoisted(() => ({
  sessions: [
    { id: 'current', is_trusted: true },
    { id: 'other', is_trusted: false },
  ],
  isLoading: false,
  finishVerification: vi.fn<() => Promise<string>>(),
  otherSessionsCount: 1,
  fetchSessions: vi.fn().mockResolvedValue(undefined),
  revokeAllOthers: vi.fn().mockResolvedValue(undefined),
  getProfile: vi.fn().mockResolvedValue({
    id: 'reader',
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
    id: 'reader',
    username: 'domi',
    email: 'domi@example.com',
    identity_provider: 'local',
  },
}))

const isRevoking = ref(false)
const revokingSessionIds = ref(new Set<string>())

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: ref('en'),
  }),
}))

vi.mock('@/composables/useSessionManagement', () => ({
  useSessionManagement: () => ({
    sessions: computed(() => securityPageState.sessions),
    isLoading: computed(() => securityPageState.isLoading),
    fetchFailed: ref(false),
    resetSessionState: vi.fn(),
    isRevoking,
    revokingSessionIds,
    otherSessionsCount: computed(() => securityPageState.otherSessionsCount),
    fetchSessions: securityPageState.fetchSessions,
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
    setup() {
      const result = ref('')
      async function submit() {
        result.value = await securityPageState.finishVerification()
      }
      return { result, submit }
    },
    template:
      '<section data-testid="profile-security-mfa"><button @click="submit">Verify</button><output>{{ result }}</output></section>',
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
      '<div data-testid="profile-security-devices" :data-count="sessionManagement.sessions.value.length" :data-loading="String(sessionManagement.isLoading.value)" />',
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

    constructor(message: string, status: number) {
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
  useAuthStore: () => ({
    user: securityPageState.authUser,
  }),
}))

import ProfileSecurityPage from '../ProfileSecurityPage.vue'

function createTestRouter(initialPath = '/profile/security') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/profile/security', component: ProfileSecurityPage }],
  })

  return router
    .push(initialPath)
    .then(() => router.isReady())
    .then(() => router)
}

describe('ProfileSecurityPage', () => {
  beforeEach(() => {
    isRevoking.value = false
    revokingSessionIds.value.clear()
    securityPageState.fetchSessions.mockClear()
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
  })

  describe('workspace anchor scrolling', () => {
    const scrollIntoView = vi.fn()
    let restoreEnvironment: (() => void)[] = []

    beforeEach(() => {
      scrollIntoView.mockClear()
      const originalScroll = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
      Object.defineProperty(Element.prototype, 'scrollIntoView', {
        configurable: true,
        value: scrollIntoView,
      })
      restoreEnvironment.push(() => {
        if (originalScroll)
          Object.defineProperty(Element.prototype, 'scrollIntoView', originalScroll)
        else Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
      })
      for (const [element, attribute] of [
        [document.documentElement, 'data-motion'],
        [document.documentElement, 'data-smooth-scroll'],
        [document.body, 'data-motion'],
      ] as const) {
        const original = element.getAttribute(attribute)
        element.removeAttribute(attribute)
        restoreEnvironment.push(() => {
          if (original === null) element.removeAttribute(attribute)
          else element.setAttribute(attribute, original)
        })
      }
      vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }))
    })

    afterEach(() => {
      vi.unstubAllGlobals()
      for (const restore of restoreEnvironment.reverse()) restore()
      restoreEnvironment = []
    })

    it.each(['none', 'reduced'])(
      'respects updated %s motion for hash navigation',
      async (motion) => {
        const router = await createTestRouter('/profile/security#credentials')
        const wrapper = mount(ProfileSecurityPage, {
          global: {
            plugins: [router],
            mocks: { $t: (key: string) => key },
            stubs: { Shield: true, ShieldAlert: true, Monitor: true, History: true },
          },
        })
        await flushPromises()
        expect(scrollIntoView).not.toHaveBeenCalled()

        await router.push('/profile/security#devices')
        await flushPromises()
        expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'smooth', block: 'start' })
        expect(scrollIntoView.mock.contexts.at(-1)).toBe(
          wrapper.get('[data-testid="profile-security-devices-section"]').element
        )

        document.documentElement.dataset['motion'] = motion
        await router.push('/profile/security#activity')
        await flushPromises()

        expect(scrollIntoView).toHaveBeenCalledTimes(2)
        expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'instant', block: 'start' })
        expect(scrollIntoView.mock.contexts.at(-1)).toBe(
          wrapper.get('[data-testid="profile-security-activity-section"]').element
        )
      }
    )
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

    const revokeButton = wrapper.get<HTMLButtonElement>('.security-section-actions button')
    revokingSessionIds.value.add('other')
    await flushPromises()
    expect(revokeButton.element.disabled).toBe(true)
    revokeButton.element.click()
    expect(securityPageState.revokeAllOthers).not.toHaveBeenCalled()

    revokingSessionIds.value.clear()
    await flushPromises()
    expect(revokeButton.element.disabled).toBe(false)
    await revokeButton.trigger('click')

    expect(securityPageState.revokeAllOthers).toHaveBeenCalledTimes(1)

    isRevoking.value = true
    await flushPromises()
    expect(revokeButton.element.disabled).toBe(true)
    expect(revokeButton.attributes('aria-busy')).toBe('true')
    revokeButton.element.click()
    expect(securityPageState.revokeAllOthers).toHaveBeenCalledTimes(1)

    isRevoking.value = false
    await flushPromises()
    expect(revokeButton.element.disabled).toBe(false)
    expect(revokeButton.attributes('aria-busy')).toBeUndefined()
  })

  async function mountMfa() {
    const router = await createTestRouter('/profile/security#mfa')
    const wrapper = mount(ProfileSecurityPage, {
      global: {
        plugins: [router],
        mocks: { $t: (key: string) => key },
        stubs: { Shield: true, ShieldAlert: true, Monitor: true, History: true },
      },
    })
    await flushPromises()
    return wrapper
  }

  it('shows only the error until the first successful profile load', async () => {
    securityPageState.getProfile.mockRejectedValueOnce(new Error('Offline'))
    const wrapper = await mountMfa()
    expect(wrapper.get('[data-testid="state-indicator"]').attributes('data-variant')).toBe('error')
    expect(wrapper.find('[data-testid="profile-security-workspace"]').exists()).toBe(false)
    await wrapper.get('header button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="profile-security-mfa"]').isVisible()).toBe(true)
    expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)
  })

  it.each([401, 403])('clears the workspace if refresh returns %i', async (status) => {
    const wrapper = await mountMfa()
    expect(wrapper.find('[data-testid="profile-security-workspace"]').exists()).toBe(true)
    securityPageState.getProfile.mockRejectedValueOnce(new ApiError('Access denied', status))
    await wrapper.get('header button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="profile-security-workspace"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="state-indicator"]').attributes('data-description')).toBe(
      'Access denied'
    )
  })

  it('drops one-time results when the refreshed profile belongs to someone else', async () => {
    const wrapper = await mountMfa()
    securityPageState.finishVerification.mockResolvedValueOnce('One-time result')
    await wrapper.get('[data-testid="profile-security-mfa"] button').trigger('click')
    await flushPromises()
    expect(wrapper.get('output').text()).toBe('One-time result')
    securityPageState.getProfile.mockResolvedValueOnce({
      id: 'another-reader',
      full_name: 'New profile',
    })
    await wrapper.get('header button').trigger('click')
    await flushPromises()
    expect(wrapper.get('.security-command__headline h2').text()).toBe('New profile')
    expect(wrapper.get('output').text()).toBe('')
  })

  it('keeps a pending one-time result through a failed profile refresh and retry', async () => {
    const result = Promise.withResolvers<string>()
    securityPageState.finishVerification.mockReturnValueOnce(result.promise)
    const wrapper = await mountMfa()
    const mfa = '[data-testid="profile-security-mfa"]'
    const refresh = Promise.withResolvers<never>()
    securityPageState.getProfile.mockReturnValueOnce(refresh.promise)
    await wrapper.get(mfa + ' button').trigger('click')
    await wrapper.get('header button').trigger('click')
    result.resolve('One-time result')
    await flushPromises()
    expect(wrapper.find(mfa).exists()).toBe(true)
    expect(wrapper.get(mfa).isVisible()).toBe(true)
    expect(wrapper.get('header button').attributes('aria-busy')).toBe('true')
    expect(wrapper.get(mfa + ' output').text()).toBe('One-time result')

    refresh.reject(new Error('Offline'))
    await flushPromises()
    expect(wrapper.get<HTMLButtonElement>('header button').element.disabled).toBe(false)
    expect(wrapper.get('[data-testid="state-indicator"]').attributes('data-variant')).toBe('error')
    expect(wrapper.get(mfa + ' output').text()).toBe('One-time result')

    securityPageState.getProfile.mockResolvedValueOnce({
      id: 'reader',
      full_name: 'Updated profile',
    })
    await wrapper.get('header button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="state-indicator"]').exists()).toBe(false)
    expect(wrapper.get('.security-command__headline h2').text()).toBe('Updated profile')
    expect(wrapper.get(mfa + ' output').text()).toBe('One-time result')
  })

  it('aborts stale profile and security summary reads when refreshing', async () => {
    const staleProfile = Promise.withResolvers<{
      username: string
      full_name: string
      email: string
    }>()
    const staleSummary = Promise.withResolvers<{
      total_logins: number
      failed_logins: number
      password_changes: number
      new_devices: number
      security_events: number
    }>()
    securityPageState.getProfile.mockReturnValueOnce(staleProfile.promise).mockResolvedValueOnce({
      username: 'new-reader',
      full_name: 'Updated account',
      email: 'new@example.com',
    })
    securityPageState.getMySecuritySummary
      .mockReturnValueOnce(staleSummary.promise)
      .mockResolvedValueOnce({
        total_logins: 20,
        failed_logins: 8,
        password_changes: 2,
        new_devices: 1,
        security_events: 4,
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
    const profileSignal = securityPageState.getProfile.mock.calls[0]![0].signal as AbortSignal
    const summarySignal = securityPageState.getMySecuritySummary.mock.calls[0]![1]
      .signal as AbortSignal

    await wrapper.find('header button').trigger('click')
    await flushPromises()

    expect(profileSignal.aborted).toBe(true)
    expect(summarySignal.aborted).toBe(true)
    expect(wrapper.get('.security-command__headline h2').text()).toBe('Updated account')
    expect(wrapper.findAll('.security-stat__value').at(2)?.text()).toBe('8')

    staleProfile.resolve({
      username: 'old-reader',
      full_name: 'Stale account',
      email: 'old@example.com',
    })
    staleSummary.resolve({
      total_logins: 1,
      failed_logins: 1,
      password_changes: 0,
      new_devices: 0,
      security_events: 0,
    })
    await flushPromises()

    expect(wrapper.get('.security-command__headline h2').text()).toBe('Updated account')
    expect(wrapper.findAll('.security-stat__value').at(2)?.text()).toBe('8')
  })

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
  })
})
