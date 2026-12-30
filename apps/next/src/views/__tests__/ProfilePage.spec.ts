import { reactive, toRefs } from 'vue'
import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  authStore: {
    user: {
      id: 'user-1',
      username: 'alice',
      avatar_url: null,
      full_name: 'Alice',
    },
  },
  notificationsStore: {
    unreadDisplayCount: 12,
    fetchSummary: vi.fn().mockResolvedValue(undefined),
  },
  ensureProtectedPageReady: vi.fn().mockResolvedValue(true),
  getDataSummary: vi.fn().mockResolvedValue({
    data_counts: {
      favorites: 5,
      comments: 3,
      followers: 11,
      following: 7,
      comment_favorites: 2,
      browsing_history: 4,
      likes: 9,
      reports: 1,
      notifications: 12,
      blocked: 0,
    },
  }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  return {
    ...actual,
    useRoute: () => ({
      fullPath: '/profile',
    }),
    useRouter: () => ({
      push: state.routerPush,
    }),
  }
})

vi.mock('pinia', async () => {
  const actual = await vi.importActual<typeof import('pinia')>('pinia')
  return {
    ...actual,
    storeToRefs: <T extends object>(store: T) => toRefs(store),
  }
})

vi.mock('@/stores', () => {
  const authStore = reactive(state.authStore)
  const notificationsStore = reactive(state.notificationsStore)
  return {
    useAuthStore: () => authStore,
    useNotificationsStore: () => notificationsStore,
  }
})

vi.mock('@/composables/useUserAvatar', () => ({
  getUserAvatarUrl: vi.fn(() => '/avatar.png'),
}))

vi.mock('@/composables/useProtectedPageBootstrap', () => ({
  ensureProtectedPageReady: state.ensureProtectedPageReady,
}))

vi.mock('@/api/userService', () => ({
  userService: {
    getDataSummary: state.getDataSummary,
  },
}))

vi.mock('@/components/ui/Avatar.vue', () => ({
  default: {
    props: ['src', 'alt'],
    template: '<img class="avatar-stub" :src="src" :alt="alt" />',
  },
}))

vi.mock('@/components/appearance', () => ({
  ControlButton: {
    emits: ['click'],
    template:
      '<button type="button" class="control-button-stub" @click="$emit(\'click\')"><slot /></button>',
  },
}))

import ProfilePage from '../ProfilePage.vue'
import { profileSections } from '@/config/profileSections'

function renderProfile() {
  return mount(ProfilePage, {
    global: {
      stubs: { RouterLink: RouterLinkStub },
      mocks: { $t: (key: string) => key },
    },
  })
}

const groupedProfileSectionRoutes = ['content', 'activity', 'network', 'account'].flatMap((group) =>
  profileSections
    .filter((section) => section.group === group)
    .map((section) => ({
      path: section.route,
      query: {
        returnTo: '/profile',
      },
    }))
)

describe('ProfilePage', () => {
  beforeEach(() => {
    transitionAuthSessionScope('user-1')
    state.routerPush.mockReset()
    state.notificationsStore.fetchSummary.mockClear()
    state.ensureProtectedPageReady.mockClear()
    state.ensureProtectedPageReady.mockResolvedValue(true)
    state.getDataSummary.mockClear()
    state.getDataSummary.mockResolvedValue({
      data_counts: {
        favorites: 5,
        comments: 3,
        followers: 11,
        following: 7,
        comment_favorites: 2,
        browsing_history: 4,
        likes: 9,
        reports: 1,
        notifications: 12,
        blocked: 0,
      },
    })
  })

  function mountOverview() {
    return mount(ProfilePage, {
      global: {
        stubs: { RouterLink: RouterLinkStub },
        mocks: { $t: (key: string) => key },
      },
    })
  }

  it('cancels the previous overview synchronously when the same account starts a new session', async () => {
    let finish!: (value: unknown) => void
    state.getDataSummary.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const wrapper = mountOverview()
    await flushPromises()
    const previousSignal = state.getDataSummary.mock.calls[0]![0].signal as AbortSignal
    state.getDataSummary.mockResolvedValueOnce({ data_counts: { favorites: 23 } })
    transitionAuthSessionScope('user-1')
    expect(previousSignal.aborted).toBe(true)
    await flushPromises()
    expect(state.getDataSummary).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.summary-card').text()).toContain('23')
    finish({ data_counts: { favorites: 999 } })
    await flushPromises()
    expect(wrapper.get('.summary-card').text()).toContain('23')
    expect(wrapper.text()).not.toContain('999')
  })

  it('aborts the pending summary when the profile is unmounted', async () => {
    let finish!: (value: unknown) => void
    state.getDataSummary.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const wrapper = mountOverview()
    await flushPromises()
    const signal = state.getDataSummary.mock.calls[0]![0].signal as AbortSignal
    wrapper.unmount()
    expect(signal.aborted).toBe(true)
    finish({ data_counts: { favorites: 999 } })
    await flushPromises()
    expect(state.routerPush).not.toHaveBeenCalled()
  })

  it('ignores an old bootstrap failure after the session has been replaced', async () => {
    let finish!: (value: boolean) => void
    state.ensureProtectedPageReady.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const wrapper = mountOverview()
    transitionAuthSessionScope('user-1')
    await flushPromises()
    finish(false)
    await flushPromises()
    expect(state.routerPush).not.toHaveBeenCalled()
    expect(state.getDataSummary).toHaveBeenCalledTimes(1)
    expect(wrapper.get('.summary-card').text()).toContain('5')
  })

  it.each([true, false])('ignores a late bootstrap result of %s after unmount', async (ready) => {
    let finish!: (value: boolean) => void
    state.ensureProtectedPageReady.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const wrapper = mountOverview()
    wrapper.unmount()
    finish(ready)
    await flushPromises()
    expect(state.getDataSummary).not.toHaveBeenCalled()
    expect(state.notificationsStore.fetchSummary).not.toHaveBeenCalled()
    expect(state.routerPush).not.toHaveBeenCalled()
  })

  it('renders overview summary cards and section links for every profile child route', async () => {
    const wrapper = renderProfile()

    await flushPromises()

    expect(state.ensureProtectedPageReady).toHaveBeenCalledWith(expect.anything(), 'authenticated')
    expect(state.getDataSummary).toHaveBeenCalledTimes(1)
    expect(state.notificationsStore.fetchSummary).toHaveBeenCalledTimes(1)

    const summaryCards = wrapper.findAll('.summary-card')
    expect(summaryCards).toHaveLength(4)
    expect(wrapper.text()).toContain('5')
    expect(wrapper.text()).toContain('11')
    expect(wrapper.find('.profile-security-entry').text()).toContain('profile.securityHubTitle')

    const links = wrapper.findAllComponents(RouterLinkStub)
    const linkTargets = links.map((link) => link.props('to'))
    expect(linkTargets).toEqual(
      expect.arrayContaining([
        {
          path: '/profile/security',
          query: { returnTo: '/profile' },
        },
        ...groupedProfileSectionRoutes,
      ])
    )
    expect(linkTargets).toContainEqual({
      path: '/profile/settings',
      query: { returnTo: '/profile' },
    })
    expect(linkTargets).toContainEqual({
      path: '/profile/notifications',
      query: { returnTo: '/profile' },
    })
    expect(linkTargets).toContainEqual({
      path: '/profile/favorites',
      query: { returnTo: '/profile' },
    })
    expect(linkTargets).not.toContainEqual({
      path: '/profile/devices',
      query: { returnTo: '/profile' },
    })
    expect(linkTargets).not.toContainEqual({
      path: '/profile/security-activity',
      query: { returnTo: '/profile' },
    })
    expect(wrapper.text()).toContain('profile.securityHubTitle')
  })

  it('shows account counts while the notification summary is still loading', async () => {
    const notifications = Promise.withResolvers<boolean>()
    state.notificationsStore.fetchSummary.mockReturnValueOnce(notifications.promise)
    const wrapper = renderProfile()
    await flushPromises()
    expect(state.notificationsStore.fetchSummary).toHaveBeenCalledOnce()
    expect(wrapper.findAll('.summary-card__value').map((item) => item.text())).toEqual([
      '5',
      '3',
      '11',
      '7',
    ])
    notifications.resolve(false)
  })

  it.each([true, false])(
    'ignores a late page readiness result (%s) after leaving',
    async (ready) => {
      const bootstrap = Promise.withResolvers<boolean>()
      state.ensureProtectedPageReady.mockReturnValueOnce(bootstrap.promise)
      const wrapper = renderProfile()
      wrapper.unmount()
      bootstrap.resolve(ready)
      await flushPromises()
      expect(state.routerPush).not.toHaveBeenCalled()
      expect(state.getDataSummary).not.toHaveBeenCalled()
      expect(state.notificationsStore.fetchSummary).not.toHaveBeenCalled()
    }
  )

  it('cancels the pending account summary when leaving the page', async () => {
    const pending = Promise.withResolvers<Record<string, unknown>>()
    state.getDataSummary.mockReturnValueOnce(pending.promise)
    const wrapper = renderProfile()
    await flushPromises()
    const signal = state.getDataSummary.mock.lastCall?.[0]?.signal
    expect(signal?.aborted).toBe(false)
    wrapper.unmount()
    expect(signal.aborted).toBe(true)
    pending.reject(new Error('Cancelled'))
    await flushPromises()
  })

  it.each(['bootstrap', 'summary'])('allows one retry after a failed %s', async (failed) => {
    const request = failed === 'bootstrap' ? state.ensureProtectedPageReady : state.getDataSummary
    request.mockRejectedValueOnce(new Error('Offline'))
    const wrapper = renderProfile()
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toContain('profile.dataSummaryUnavailable')
    expect(state.routerPush).not.toHaveBeenCalled()
    const pending = Promise.withResolvers<Record<string, unknown>>()
    state.getDataSummary.mockReturnValueOnce(pending.promise)
    const retry = wrapper.get('.profile-overview__retry')
    await retry.trigger('click')
    await retry.trigger('click')
    await flushPromises()
    expect(state.getDataSummary).toHaveBeenCalledTimes(failed === 'bootstrap' ? 1 : 2)
    expect(wrapper.get('.profile-overview__summary').attributes('aria-busy')).toBe('true')
    pending.resolve({ data_counts: { favorites: 0 } })
    await flushPromises()
    expect(wrapper.get('.summary-card__value').text()).toBe('0')
    expect(wrapper.text()).not.toContain('profile.dataSummaryUnavailable')
    expect(wrapper.find('.profile-overview__retry').exists()).toBe(false)
  })

  it('redirects to login when protected bootstrap fails and routes edit button to profile settings', async () => {
    state.ensureProtectedPageReady.mockResolvedValueOnce(false)

    const wrapper = renderProfile()

    await flushPromises()

    expect(state.routerPush).toHaveBeenCalledWith('/login')

    await wrapper.find('.control-button-stub').trigger('click')
    expect(state.routerPush).toHaveBeenCalledWith({
      path: '/profile/settings',
      hash: '#basic-info',
      query: { returnTo: '/profile' },
    })
  })
})
