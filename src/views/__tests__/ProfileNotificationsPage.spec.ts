import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

const testState = vi.hoisted(() => ({
  store: {
    items: [],
    status: 'all' as 'all' | 'unread' | 'archived',
    category: 'all' as 'all' | 'interaction' | 'security' | 'system',
    unreadCount: 99,
    unreadDisplayCount: '99+',
    isLoading: false,
    isSummaryLoading: false,
    isPreferencesLoading: false,
    error: null as string | null,
    summaryError: null as string | null,
    preferencesError: null as string | null,
    streamError: null as string | null,
    streamState: 'live' as 'idle' | 'connecting' | 'live' | 'reconnecting' | 'degraded',
    summary: {
      total: { count: 99, is_capped: true },
      categories: {
        interaction: { count: 12, is_capped: false },
        security: { count: 2, is_capped: false },
        system: { count: 0, is_capped: false },
      },
    },
    preferencesLoaded: false,
    hasMore: false,
    savingPreferences: {
      interaction: false,
      security: false,
      system: false,
    },
    preferencesByCategory: {
      interaction: { category: 'interaction', inbox_enabled: true, email_enabled: false },
      security: { category: 'security', inbox_enabled: true, email_enabled: true },
      system: { category: 'system', inbox_enabled: true, email_enabled: true },
    },
    initialize: vi.fn().mockResolvedValue(true),
    stopStream: vi.fn(),
    retryStream: vi.fn().mockResolvedValue(true),
    fetchPreferences: vi.fn().mockResolvedValue(true),
    markAllAsRead: vi.fn().mockResolvedValue(true),
    archiveRead: vi.fn().mockResolvedValue(true),
    savePreferences: vi.fn().mockResolvedValue(true),
    setStatus: vi.fn(),
    setCategory: vi.fn(),
  },
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => key,
    }),
  }
})

vi.mock('@/stores', async () => {
  const { reactive } = await vi.importActual<typeof import('vue')>('vue')
  testState.store = reactive(testState.store)
  return {
    useNotificationsStore: () => testState.store,
    useToastStore: () => testState.toastStore,
  }
})

vi.mock('@/components/profile/ProfileSubPageHeader.vue', () => ({
  default: {
    props: ['title', 'subtitle', 'hint'],
    template: `
      <header class="profile-sub-page-header-stub">
        <h1>{{ title }}</h1>
        <p>{{ subtitle }}</p>
        <small>{{ hint }}</small>
        <slot name="actions" />
      </header>
    `,
  },
}))

vi.mock('@/components/profile/ProfileNotificationsTab.vue', () => ({
  default: {
    template:
      '<div class="profile-notifications-tab-stub" data-testid="profile-notifications-tab" />',
  },
}))

vi.mock('@/components/ui/Button.vue', () => ({
  default: {
    emits: ['click'],
    template: `<button type="button" @click="$emit('click')"><slot /></button>`,
  },
}))

import ProfileNotificationsPage from '../ProfileNotificationsPage.vue'

const globalConfig = {
  mocks: {
    $t: (key: string) => key,
  },
  stubs: {
    Transition: {
      template: '<div><slot /></div>',
    },
  },
}

enableAutoUnmount(afterEach)

describe('ProfileNotificationsPage', () => {
  beforeEach(() => {
    transitionAuthSessionScope('viewer')
    testState.store.status = 'all'
    testState.store.category = 'all'
    testState.store.unreadCount = 99
    testState.store.unreadDisplayCount = '99+'
    testState.store.summary = {
      total: { count: 99, is_capped: true },
      categories: {
        interaction: { count: 12, is_capped: false },
        security: { count: 2, is_capped: false },
        system: { count: 0, is_capped: false },
      },
    }
    testState.store.preferencesLoaded = false
    testState.store.isPreferencesLoading = false
    testState.store.savingPreferences = { interaction: false, security: false, system: false }
    testState.store.preferencesError = null
    testState.store.streamError = null
    testState.store.streamState = 'live'

    testState.store.initialize.mockClear()
    testState.store.stopStream.mockClear()
    testState.store.retryStream.mockClear()
    testState.store.fetchPreferences.mockReset().mockImplementation(async () => {
      testState.store.preferencesLoaded = true
      testState.store.preferencesError = null
      return true
    })
    testState.store.markAllAsRead.mockClear()
    testState.store.archiveRead.mockClear()
    testState.store.savePreferences.mockReset().mockResolvedValue(true)
    testState.store.setStatus.mockClear()
    testState.store.setCategory.mockClear()
    testState.toastStore.success.mockClear()
    testState.toastStore.error.mockClear()
  })

  afterEach(() => {
    transitionAuthSessionScope(null)
    vi.restoreAllMocks()
  })

  it('initializes the inbox view and renders status/category filters with summary badges', () => {
    const wrapper = mount(ProfileNotificationsPage, {
      global: globalConfig,
    })

    expect(testState.store.initialize).toHaveBeenCalledTimes(1)
    expect(wrapper.attributes('data-testid')).toBe('profile-notifications-page')
    expect(wrapper.find('[data-testid="profile-notifications-tab"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('99+')
    expect(wrapper.text()).toContain('profile.notificationStatus.all')
    expect(wrapper.text()).toContain('profile.notificationStatus.unread')
    expect(wrapper.text()).toContain('profile.notificationCategories.interaction')
    expect(wrapper.text()).toContain('profile.notificationCategories.security')
  })

  it('loads preferences lazily when the preferences panel opens', async () => {
    const wrapper = mount(ProfileNotificationsPage, {
      global: globalConfig,
    })

    expect(wrapper.attributes('data-testid')).toBe('profile-notifications-page')

    const preferencesButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.notificationPreferences'))

    expect(preferencesButton).toBeDefined()

    await preferencesButton!.trigger('click')
    await flushPromises()

    expect(testState.store.fetchPreferences).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('profile.notificationInApp')
    expect(wrapper.text()).toContain('profile.notificationEmail')
  })

  it.each(['unmount', 'newer retry'] as const)(
    'does not show an obsolete reconnect error after %s',
    async (action) => {
      const pending = Promise.withResolvers<boolean>()
      testState.store.retryStream.mockResolvedValue(true).mockReturnValueOnce(pending.promise)
      testState.store.streamState = 'degraded'
      const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })

      try {
        await wrapper.get('.notifications-live-pill__retry').trigger('click')
        if (action === 'unmount') wrapper.unmount()
        else await wrapper.get('.notifications-live-pill__retry').trigger('click')
        await flushPromises()

        pending.resolve(false)
        await flushPromises()

        expect(testState.toastStore.error).not.toHaveBeenCalled()
        expect(testState.store.retryStream).toHaveBeenCalledTimes(action === 'unmount' ? 1 : 2)
      } finally {
        pending.resolve(false)
        if (action !== 'unmount') wrapper.unmount()
      }
    }
  )

  it('shows the error when the current reconnect fails', async () => {
    testState.store.retryStream.mockResolvedValueOnce(false)
    testState.store.streamState = 'degraded'
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })

    try {
      await wrapper.get('.notifications-live-pill__retry').trigger('click')
      await flushPromises()

      expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith(
        'notification.error.streamFailed'
      )
    } finally {
      wrapper.unmount()
    }
  })

  it('hides unconfirmed defaults and requires a successful refresh before editing failed preferences', async () => {
    const first = Promise.withResolvers<boolean>()
    const store = testState.store
    store.fetchPreferences.mockImplementationOnce(async () => {
      store.isPreferencesLoading = true
      await first.promise
      store.preferencesError = 'common.loadingFailed'
      store.isPreferencesLoading = false
      return false
    })
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    await wrapper.get('.notifications-header-actions button').trigger('click')
    expect(wrapper.find('[role="switch"]').exists()).toBe(false)
    first.resolve(false)
    await flushPromises()
    expect(wrapper.find('[role="switch"]').exists()).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toContain('common.loadingFailed')
    await wrapper.get('.notifications-preferences__header button').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[role="switch"]')).toHaveLength(6)
    expect(store.fetchPreferences).toHaveBeenLastCalledWith(true)
    store.preferencesError = 'notification.error.preferencesFailed'
    await flushPromises()
    expect(wrapper.get('[role="switch"]').attributes('disabled')).toBe('')
    await wrapper.get('[role="switch"]').trigger('click')
    expect(store.savePreferences).not.toHaveBeenCalled()
    await wrapper.get('.notifications-preferences__header button').trigger('click')
    await flushPromises()
    await wrapper.get('[role="switch"]').trigger('click')
    expect(store.savePreferences).toHaveBeenCalledExactlyOnceWith('interaction', {
      inbox_enabled: false,
    })
  })

  it('allows independent categories while saving but not a simultaneous manual refresh', async () => {
    const store = testState.store
    store.preferencesLoaded = true
    store.savingPreferences.interaction = true
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    await wrapper.get('.notifications-header-actions button').trigger('click')
    expect(wrapper.get('.notifications-preferences__header button').attributes('disabled')).toBe('')
    const switches = wrapper.findAll('[role="switch"]')
    expect(switches[0]?.attributes('disabled')).toBe('')
    await wrapper
      .get('[aria-label="profile.notificationCategories.security profile.notificationEmail"]')
      .trigger('click')
    expect(store.savePreferences).toHaveBeenCalledExactlyOnceWith('security', {
      email_enabled: false,
    })
    store.savingPreferences.interaction = false
    store.isPreferencesLoading = true
    await flushPromises()
    expect(switches.every((toggle) => toggle.attributes('disabled') === '')).toBe(true)
  })

  it.each(['unmount', 'session change'])(
    'suppresses stale preference feedback after %s',
    async (change) => {
      const pending = Promise.withResolvers<boolean>()
      testState.store.preferencesLoaded = true
      testState.store.savePreferences.mockReturnValueOnce(pending.promise)
      const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
      await wrapper.get('.notifications-header-actions button').trigger('click')
      await wrapper.get('[role="switch"]').trigger('click')
      expect(testState.store.savePreferences).toHaveBeenCalledTimes(1)
      if (change === 'unmount') wrapper.unmount()
      else transitionAuthSessionScope('viewer')
      pending.resolve(false)
      await flushPromises()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('runs mark-all-read, archive-read, and retry actions from the page header', async () => {
    testState.store.streamState = 'degraded'
    testState.store.streamError = 'notification.error.streamDegraded'

    const wrapper = mount(ProfileNotificationsPage, {
      global: globalConfig,
    })

    expect(wrapper.find('[data-testid="profile-notifications-tab"]').exists()).toBe(true)

    const buttons = wrapper.findAll('button')
    const markAllReadButton = buttons.find((button) =>
      button.text().includes('profile.markAllRead')
    )
    const archiveReadButton = buttons.find((button) =>
      button.text().includes('profile.archiveRead')
    )
    const retryButton = buttons.find((button) => button.text().includes('profile.retryRealtime'))

    expect(markAllReadButton).toBeDefined()
    expect(archiveReadButton).toBeDefined()
    expect(retryButton).toBeDefined()

    await markAllReadButton!.trigger('click')
    await archiveReadButton!.trigger('click')
    await retryButton!.trigger('click')
    await flushPromises()

    expect(testState.store.markAllAsRead).toHaveBeenCalledTimes(1)
    expect(testState.store.archiveRead).toHaveBeenCalledTimes(1)
    expect(testState.store.retryStream).toHaveBeenCalledTimes(1)
    expect(testState.toastStore.success).toHaveBeenCalledWith('profile.allMarkedRead')
    expect(testState.toastStore.success).toHaveBeenCalledWith('profile.archiveReadSuccess')
  })
})
