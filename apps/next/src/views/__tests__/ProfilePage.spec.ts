import { reactive, toRefs } from 'vue'
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

type Summary = { data_counts: Record<string, number> }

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
  getDataSummary: vi.fn<(options?: { signal?: AbortSignal }) => Promise<Summary>>(),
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

function mountOverview() {
  return mount(ProfilePage, {
    global: {
      stubs: { RouterLink: RouterLinkStub },
      mocks: { $t: (key: string) => key },
    },
  })
}

describe('ProfilePage', () => {
  beforeEach(() => {
    transitionAuthSessionScope(null)
    state.routerPush.mockReset()
    state.notificationsStore.fetchSummary.mockClear()
    state.ensureProtectedPageReady.mockReset()
    state.ensureProtectedPageReady.mockResolvedValue(true)
    state.getDataSummary.mockReset()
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

  it('renders overview summary cards and section links for every profile child route', async () => {
    const wrapper = mountOverview()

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
    wrapper.unmount()
  })

  it('renders account statistics without waiting for the notification summary', async () => {
    const pendingNotificationSummary = Promise.withResolvers<boolean>()
    state.notificationsStore.fetchSummary.mockReturnValueOnce(pendingNotificationSummary.promise)

    const wrapper = mountOverview()

    try {
      await flushPromises()

      const summaryValues = () =>
        wrapper.findAll('.summary-card__value').map((value) => value.text())
      expect(summaryValues()).toEqual(['5', '3', '11', '7'])

      pendingNotificationSummary.resolve(false)
      await flushPromises()
      expect(summaryValues()).toEqual(['5', '3', '11', '7'])
    } finally {
      pendingNotificationSummary.resolve(false)
      wrapper.unmount()
    }
  })

  it('aborts the old read before the next bootstrap and the replacement read on unmount', async () => {
    const initial = Promise.withResolvers<Summary>()
    const replacement = Promise.withResolvers<Summary>()
    const ready = Promise.withResolvers<boolean>()
    state.getDataSummary
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(replacement.promise)
    const wrapper = mountOverview()

    try {
      await flushPromises()
      const firstSignal = state.getDataSummary.mock.calls[0]?.[0]?.signal
      expect(firstSignal?.aborted).toBe(false)
      state.ensureProtectedPageReady.mockReturnValueOnce(ready.promise)
      transitionAuthSessionScope('user-2')
      expect(firstSignal?.aborted).toBe(true)
      await flushPromises()
      expect(state.getDataSummary).toHaveBeenCalledTimes(1)

      ready.resolve(true)
      await flushPromises()
      const secondSignal = state.getDataSummary.mock.calls[1]?.[0]?.signal
      initial.reject(new DOMException('Cancelled', 'AbortError'))
      await flushPromises()
      expect(secondSignal?.aborted).toBe(false)
    } finally {
      wrapper.unmount()
      ready.resolve(false)
      initial.resolve({ data_counts: {} })
      replacement.resolve({ data_counts: {} })
    }
    expect(state.getDataSummary.mock.calls[1]?.[0]?.signal?.aborted).toBe(true)
  })

  it.each([true, false])('ignores bootstrap resolving to %s after leaving', async (result) => {
    const ready = Promise.withResolvers<boolean>()
    state.ensureProtectedPageReady.mockReturnValueOnce(ready.promise)
    const wrapper = mountOverview()
    await flushPromises()
    wrapper.unmount()
    ready.resolve(result)
    await flushPromises()

    expect(state.routerPush).not.toHaveBeenCalled()
    expect(state.getDataSummary).not.toHaveBeenCalled()
    expect(state.notificationsStore.fetchSummary).not.toHaveBeenCalled()
  })

  it('redirects to login when protected bootstrap fails and routes edit button to profile settings', async () => {
    state.ensureProtectedPageReady.mockResolvedValueOnce(false)

    const wrapper = mountOverview()

    await flushPromises()

    expect(state.routerPush).toHaveBeenCalledWith('/login')

    await wrapper.find('.control-button-stub').trigger('click')
    expect(state.routerPush).toHaveBeenCalledWith({
      path: '/profile/settings',
      hash: '#basic-info',
      query: { returnTo: '/profile' },
    })
    wrapper.unmount()
  })

  it('reloads the overview after an auth session change and ignores the previous response', async () => {
    const oldSummary = Promise.withResolvers<Summary>()
    const newSummary = Promise.withResolvers<Summary>()
    state.getDataSummary
      .mockReturnValueOnce(oldSummary.promise)
      .mockReturnValueOnce(newSummary.promise)

    const wrapper = mountOverview()

    await flushPromises()
    transitionAuthSessionScope('user-2')
    await flushPromises()

    expect(state.getDataSummary).toHaveBeenCalledTimes(2)
    const summaryValues = () => wrapper.findAll('.summary-card__value').map((value) => value.text())
    expect(summaryValues()).toEqual(['—', '—', '—', '—'])

    oldSummary.resolve({
      data_counts: {
        favorites: 99,
        comments: 98,
        followers: 97,
        following: 96,
      },
    })
    await flushPromises()

    expect(summaryValues()).toEqual(['—', '—', '—', '—'])
    expect(wrapper.text()).not.toContain('99')

    newSummary.resolve({
      data_counts: {
        favorites: 42,
        comments: 41,
        followers: 40,
        following: 39,
      },
    })
    await flushPromises()

    expect(summaryValues()).toEqual(['42', '41', '40', '39'])
    wrapper.unmount()
  })
})
