import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { reactive } from 'vue'
import { resetPrivateSessionState } from '@/services/privateSessionState'

const testState = vi.hoisted(() => ({
  store: {
    items: [],
    status: 'all' as 'all' | 'unread' | 'archived',
    category: 'all' as 'all' | 'interaction' | 'security' | 'system',
    unreadCount: 99,
    activeBulkAction: null as 'markAllAsRead' | 'archiveRead' | null,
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
    unconfirmedPreferences: [] as ('interaction' | 'security' | 'system')[],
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
    fetchSummary: vi.fn().mockResolvedValue(true),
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
    props: ['disabled', 'loading'],
    emits: ['click'],
    template: `<button
      type="button"
      :disabled="disabled || loading"
      @click="!disabled && !loading && $emit('click')"
    ><slot /></button>`,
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
function deferBulkAction(action: NonNullable<typeof testState.store.activeBulkAction>) {
  const pending = Promise.withResolvers<boolean>()
  const store = reactive(testState.store)
  store[action].mockImplementationOnce(() => {
    store.activeBulkAction = action
    return pending.promise.finally(() => {
      store.activeBulkAction = null
    })
  })
  return pending
}

describe('ProfileNotificationsPage', () => {
  beforeEach(() => {
    transitionAuthSessionScope('viewer')
    testState.store.status = 'all'
    testState.store.category = 'all'
    testState.store.unreadCount = 99
    testState.store.activeBulkAction = null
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
    testState.store.unconfirmedPreferences = []
    testState.store.preferencesError = null
    testState.store.summaryError = null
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
    testState.store.fetchSummary.mockClear()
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

  it('reinitializes and restores controls for a replacement authenticated session', async () => {
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    await wrapper.get('.notifications-header-actions button').trigger('click')
    expect(testState.store.fetchPreferences).toHaveBeenCalledOnce()

    transitionAuthSessionScope('viewer')
    await flushPromises()

    expect(testState.store.initialize).toHaveBeenCalledTimes(2)
    await wrapper.get('.notifications-header-actions button').trigger('click')
    expect(wrapper.find('[role="switch"]').exists()).toBe(true)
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
    store.unconfirmedPreferences = ['interaction']
    store.preferencesError = 'notification.error.preferencesFailed'
    await flushPromises()
    expect(wrapper.get('[role="switch"]').attributes('disabled')).toBe('')
    await wrapper.get('[role="switch"]').trigger('click')
    expect(store.savePreferences).not.toHaveBeenCalled()
    store.unconfirmedPreferences = []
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
      .get('[aria-label="profile.notificationCategories.security · profile.notificationEmail"]')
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
  it('keeps switches disabled until a successful read and during a refresh', async () => {
    const store = reactive(testState.store)
    const loading = Promise.withResolvers<boolean>()
    store.fetchPreferences.mockImplementationOnce(() => {
      store.isPreferencesLoading = true
      return loading.promise
    })
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    await wrapper.get('.notifications-header-actions button').trigger('click')
    const switches = wrapper.findAll<HTMLButtonElement>('[role="switch"]')
    expect(switches).toHaveLength(0)
    expect(wrapper.find('.notification-preference-row').exists()).toBe(false)
    expect(switches.every((control) => control.element.disabled)).toBe(true)

    store.isPreferencesLoading = false
    store.preferencesError = 'common.loadingFailed'
    loading.resolve(false)
    await flushPromises()
    expect(wrapper.text()).toContain('common.loadingFailed')
    expect(switches.every((control) => control.element.disabled)).toBe(true)
    expect(store.savePreferences).not.toHaveBeenCalled()

    store.preferencesError = null
    store.preferencesLoaded = true
    await flushPromises()
    const loadedSwitches = wrapper.findAll<HTMLButtonElement>('[role="switch"]')
    expect(loadedSwitches).toHaveLength(6)
    expect(loadedSwitches.every((control) => !control.element.disabled)).toBe(true)
    store.isPreferencesLoading = true
    await flushPromises()
    expect(loadedSwitches.every((control) => control.element.disabled)).toBe(true)
    expect(store.savePreferences).not.toHaveBeenCalled()
  })

  it('leaves other settings editable and lets the user refresh an unconfirmed setting', async () => {
    const store = reactive(testState.store)
    store.preferencesLoaded = true
    store.unconfirmedPreferences = ['security']
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    await wrapper.get('.notifications-header-actions button').trigger('click')
    await flushPromises()
    const controls = wrapper.findAll<HTMLButtonElement>('[role="switch"]')
    expect(controls.map((control) => control.element.disabled)).toEqual([
      false,
      false,
      true,
      true,
      false,
      false,
    ])
    expect(wrapper.get('.notifications-preferences [role="status"]').text()).toBe(
      'notification.error.preferencesUnconfirmed'
    )
    store.fetchPreferences.mockClear()
    const refresh = wrapper.get('.notifications-preferences__header button')
    await refresh.trigger('click')
    expect(store.fetchPreferences).toHaveBeenCalledExactlyOnceWith(true)
    store.unconfirmedPreferences = []
    await flushPromises()
    expect(controls.every((control) => !control.element.disabled)).toBe(true)
    wrapper.unmount()
  })

  it('allows email only after in-app notifications are enabled for the same category', async () => {
    const store = reactive(testState.store)
    store.preferencesLoaded = true
    const interaction = store.preferencesByCategory.interaction
    interaction.inbox_enabled = false
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    try {
      await wrapper.get('.notifications-header-actions button').trigger('click')
      const row = wrapper.get('.notification-preference-row')
      const inbox = row.get<HTMLButtonElement>('label:first-child button')
      const email = row.get<HTMLButtonElement>('label:last-child button')
      expect(inbox.element.disabled).toBe(false)
      expect(email.element.disabled).toBe(true)
      expect(wrapper.findAll('[role="switch"]:disabled')).toHaveLength(1)
      await email.trigger('click')
      expect(store.savePreferences).not.toHaveBeenCalled()

      await inbox.trigger('click')
      expect(store.savePreferences).toHaveBeenCalledExactlyOnceWith('interaction', {
        inbox_enabled: true,
      })
      expect(email.element.disabled).toBe(true)
      interaction.inbox_enabled = true
      await flushPromises()
      expect(email.element.disabled).toBe(false)
      await email.trigger('click')
      expect(store.savePreferences).toHaveBeenLastCalledWith('interaction', { email_enabled: true })
    } finally {
      wrapper.unmount()
      interaction.inbox_enabled = true
    }
  })

  it('names preference switches by notification category and delivery channel', async () => {
    testState.store.preferencesLoaded = true
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    try {
      await wrapper.get('.notifications-header-actions button').trigger('click')
      const switches = wrapper.findAll('[role="switch"]')
      const names = switches.map((control) => control.attributes('aria-label'))
      expect(switches).toHaveLength(6)
      expect(new Set(names).size).toBe(6)

      for (const row of wrapper.findAll('.notification-preference-row')) {
        const category = row.get('.notification-preference-row__title').text()
        for (const label of row.findAll('label')) {
          const name = label.get('[role="switch"]').attributes('aria-label')
          expect(name).toContain(category)
          expect(name).toContain(label.get('span').text())
        }
      }

      await switches[3]!.trigger('click')
      expect(testState.store.savePreferences).toHaveBeenCalledExactlyOnceWith('security', {
        email_enabled: false,
      })
    } finally {
      wrapper.unmount()
    }
  })

  it('retries a failed summary without reconnecting a live stream', async () => {
    testState.store.summaryError = 'notification.error.summaryFailed'
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    try {
      const feedback = wrapper.get('.notifications-feedback')
      expect(feedback.text()).toContain('notification.error.summaryFailed')
      const retry = feedback.get('button')
      expect(retry.text()).toBe('common.retry')
      await retry.trigger('click')
      expect(testState.store.fetchSummary).toHaveBeenCalledExactlyOnceWith()
      expect(testState.store.retryStream).not.toHaveBeenCalled()
      expect(testState.store.initialize).toHaveBeenCalledOnce()

      reactive(testState.store).summaryError = null
      await flushPromises()
      expect(wrapper.find('.notifications-feedback').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('hides the summary retry when the private session resets', async () => {
    testState.store.summaryError = 'notification.error.summaryFailed'
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    try {
      expect(wrapper.find('.notifications-feedback button').exists()).toBe(true)
      resetPrivateSessionState()
      await flushPromises()
      expect(wrapper.find('.notifications-feedback button').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('runs mark-all-read, archive-read, and retry actions from the page header', async () => {
    testState.store.streamState = 'degraded'
    testState.store.streamError = 'notification.error.streamDegraded'
    testState.store.summaryError = 'notification.error.summaryFailed'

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
    expect(wrapper.find('.notifications-feedback button').exists()).toBe(false)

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

  it.each(['markAllAsRead', 'archiveRead'] as const)(
    'keeps both actions disabled after reopening during %s',
    async (action) => {
      const store = reactive(testState.store)
      store.activeBulkAction = action
      const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
      const buttons = wrapper
        .findAll<HTMLButtonElement>('.notifications-header-actions button')
        .slice(1)
      expect(buttons).toHaveLength(2)
      for (const button of buttons) {
        expect(button.element.disabled).toBe(true)
        await button.trigger('click')
      }
      expect(store.markAllAsRead).not.toHaveBeenCalled()
      expect(store.archiveRead).not.toHaveBeenCalled()
      store.activeBulkAction = null
      await flushPromises()
      expect(buttons.every((button) => !button.element.disabled)).toBe(true)
      wrapper.unmount()
    }
  )

  it('only offers actions whose full scope matches the selected inbox filters', async () => {
    const store = reactive(testState.store)
    store.status = 'unread'
    store.category = 'interaction'
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    const actions = () => wrapper.get('.notifications-header-actions').text()
    expect(actions()).not.toContain('profile.markAllRead')
    expect(actions()).not.toContain('profile.archiveRead')
    store.category = 'all'
    await flushPromises()
    expect(actions()).toContain('profile.markAllRead')
    expect(actions()).not.toContain('profile.archiveRead')
    store.status = 'archived'
    await flushPromises()
    expect(actions()).not.toContain('profile.markAllRead')
    expect(actions()).not.toContain('profile.archiveRead')
    store.status = 'all'
    store.category = 'security'
    await flushPromises()
    expect(actions()).not.toContain('profile.markAllRead')
    expect(actions()).not.toContain('profile.archiveRead')
    store.category = 'all'
    await flushPromises()
    expect(actions()).toContain('profile.markAllRead')
    expect(actions()).toContain('profile.archiveRead')
    wrapper.unmount()
  })

  it('prevents archive-read from racing with mark-all-read', async () => {
    const markAllRead = deferBulkAction('markAllAsRead')

    const wrapper = mount(ProfileNotificationsPage, {
      global: globalConfig,
    })
    const markAllReadButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.markAllRead'))
    const archiveReadButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.archiveRead'))

    expect(markAllReadButton).toBeDefined()
    expect(archiveReadButton).toBeDefined()

    await markAllReadButton!.trigger('click')

    expect(markAllReadButton!.attributes('disabled')).toBeDefined()
    expect(archiveReadButton!.attributes('disabled')).toBeDefined()
    await archiveReadButton!.trigger('click')
    expect(testState.store.archiveRead).not.toHaveBeenCalled()

    markAllRead.resolve(true)
    await flushPromises()

    expect(markAllReadButton!.attributes('disabled')).toBeUndefined()
    expect(archiveReadButton!.attributes('disabled')).toBeUndefined()
    await archiveReadButton!.trigger('click')
    await flushPromises()
    expect(testState.store.archiveRead).toHaveBeenCalledTimes(1)
  })

  it.each(['degraded', 'connecting', 'live', 'unmounted'] as const)(
    'only reports a failed stream retry if the page still needs a retry (%s)',
    async (state) => {
      testState.store.streamState = 'degraded'
      const pending = Promise.withResolvers<boolean>()
      testState.store.retryStream.mockReturnValueOnce(pending.promise)
      const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
      await wrapper.get('.notifications-live-pill__retry').trigger('click')
      expect(testState.store.retryStream).toHaveBeenCalledOnce()
      if (state === 'unmounted') wrapper.unmount()
      else testState.store.streamState = state
      pending.resolve(false)
      await flushPromises()
      expect(testState.toastStore.error.mock.calls).toEqual(
        state === 'degraded' ? [['notification.error.streamFailed']] : []
      )
    }
  )

  it.each([
    { channel: 'inbox', patch: { inbox_enabled: false }, unmount: true },
    { channel: 'email', patch: { email_enabled: true }, unmount: true },
    { channel: 'email', patch: { email_enabled: true }, unmount: false },
  ])(
    'only reports a failed $channel preference change on the current page (unmount $unmount)',
    async ({ channel, patch, unmount }) => {
      testState.store.preferencesLoaded = true
      const pending = Promise.withResolvers<boolean>()
      testState.store.savePreferences.mockReturnValueOnce(pending.promise)
      const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
      await wrapper.get('.notifications-header-actions button').trigger('click')
      await flushPromises()
      const selector = channel === 'inbox' ? 'label:first-child' : 'label:last-child'
      await wrapper
        .get(`.notification-preference-row__controls ${selector} button`)
        .trigger('click')
      expect(testState.store.savePreferences).toHaveBeenCalledExactlyOnceWith('interaction', patch)
      if (unmount) wrapper.unmount()
      pending.resolve(false)
      await flushPromises()
      expect(testState.toastStore.error.mock.calls).toEqual(
        unmount ? [] : [['notification.error.preferencesFailed']]
      )
    }
  )

  it('does not toast a failed preference update after a private session reset', async () => {
    testState.store.preferencesLoaded = true
    const pending = Promise.withResolvers<boolean>()
    testState.store.savePreferences.mockReturnValueOnce(pending.promise)
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    await wrapper.get('.notifications-header-actions button').trigger('click')
    await flushPromises()
    await wrapper
      .get('.notification-preference-row__controls label:first-child button')
      .trigger('click')
    expect(testState.store.savePreferences).toHaveBeenCalledOnce()

    resetPrivateSessionState()
    pending.resolve(false)
    await flushPromises()

    expect(testState.toastStore.error).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('does not toast a failed stream retry after a private session reset', async () => {
    testState.store.streamState = 'degraded'
    const pending = Promise.withResolvers<boolean>()
    testState.store.retryStream.mockReturnValueOnce(pending.promise)
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    await wrapper.get('.notifications-live-pill__retry').trigger('click')
    expect(testState.store.retryStream).toHaveBeenCalledOnce()

    resetPrivateSessionState()
    pending.resolve(false)
    await flushPromises()

    expect(testState.toastStore.error).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it.each([
    { label: 'profile.markAllRead', storeAction: 'markAllAsRead' as const },
    { label: 'profile.archiveRead', storeAction: 'archiveRead' as const },
  ])(
    'does not toast a stale $label result after leaving the page',
    async ({ label, storeAction }) => {
      const pendingAction = deferBulkAction(storeAction)

      const wrapper = mount(ProfileNotificationsPage, {
        global: globalConfig,
      })
      const actionButton = wrapper.findAll('button').find((button) => button.text().includes(label))

      expect(actionButton).toBeDefined()
      await actionButton!.trigger('click')
      wrapper.unmount()

      pendingAction.resolve(false)
      await flushPromises()

      expect(testState.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it.each([
    { label: 'profile.markAllRead', storeAction: 'markAllAsRead' as const },
    { label: 'profile.archiveRead', storeAction: 'archiveRead' as const },
  ])(
    'invalidates a pending $label action immediately on session reset',
    async ({ label, storeAction }) => {
      const pendingAction = deferBulkAction(storeAction)

      const wrapper = mount(ProfileNotificationsPage, {
        global: globalConfig,
      })
      const actionButton = wrapper.findAll('button').find((button) => button.text().includes(label))

      expect(actionButton).toBeDefined()
      await actionButton!.trigger('click')
      expect(testState.store[storeAction]).toHaveBeenCalledTimes(1)

      resetPrivateSessionState()

      expect(actionButton!.attributes('disabled')).toBeDefined()
      await actionButton!.trigger('click')
      expect(testState.store[storeAction]).toHaveBeenCalledTimes(1)

      pendingAction.resolve(false)
      await flushPromises()

      expect(actionButton!.attributes('disabled')).toBeDefined()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
      wrapper.unmount()
    }
  )
})
