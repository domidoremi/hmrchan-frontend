import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { captureAuthSessionSnapshot, transitionAuthSessionScope } from '@/services/authSessionScope'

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
  const store = reactive(testState.store)
  return {
    useNotificationsStore: () => store,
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
    props: ['loading'],
    emits: ['click'],
    template: `
      <button
        type="button"
        :disabled="loading"
        :aria-busy="loading ? 'true' : undefined"
        @click="$emit('click')"
      ><slot /></button>
    `,
  },
}))

import ProfileNotificationsPage from '../ProfileNotificationsPage.vue'

const notifications = reactive(testState.store)

const globalConfig = {
  mocks: {
    $t: (key: string) => key,
  },
  stubs: {
    Switch: {
      props: ['modelValue', 'disabled'],
      emits: ['update:modelValue'],
      template: `
        <button
          type="button"
          class="switch-stub"
          :disabled="disabled"
          @click="$emit('update:modelValue', !modelValue)"
        >
          {{ modelValue }}
        </button>
      `,
    },
    Transition: {
      template: '<div><slot /></div>',
    },
  },
}

const preferenceControls = [
  {
    channel: 'inbox',
    label: 'profile.notificationInApp',
    update: { inbox_enabled: false },
  },
  {
    channel: 'email',
    label: 'profile.notificationEmail',
    update: { email_enabled: true },
  },
] as const

const bulkActions = [
  {
    method: 'markAllAsRead',
    label: 'profile.markAllRead',
    success: 'profile.allMarkedRead',
  },
  {
    method: 'archiveRead',
    label: 'profile.archiveRead',
    success: 'profile.archiveReadSuccess',
  },
] as const

const headerActions = [
  ...bulkActions,
  { method: 'retryStream', label: 'profile.retryRealtime' },
] as const

async function mountPreferencesPage(useRealSwitch = false) {
  const global = useRealSwitch
    ? { ...globalConfig, stubs: { ...globalConfig.stubs, Switch: false } }
    : globalConfig
  const wrapper = mount(ProfileNotificationsPage, { global })
  const preferencesButton = wrapper
    .findAll('button')
    .find((button) => button.text().includes('profile.notificationPreferences'))
  if (!preferencesButton) throw new Error('Notification preferences action was not rendered')
  await preferencesButton.trigger('click')
  await flushPromises()
  return wrapper
}

function getPreferenceSwitch(wrapper: VueWrapper, label: string) {
  const toggle = wrapper
    .get('.notification-preference-row')
    .findAll('.notification-preference-toggle')
    .find((item) => item.text().includes(label))
  if (!toggle) throw new Error(`Notification preference switch was not rendered: ${label}`)
  return toggle.get('.switch-stub')
}

function getPageAction(wrapper: VueWrapper, label: string) {
  const button = wrapper.findAll('button').find((item) => item.text().includes(label))
  if (!button) throw new Error(`Notification page action was not rendered: ${label}`)
  return button
}

enableAutoUnmount(afterEach)

describe('ProfileNotificationsPage', () => {
  let previousPrincipalId: string | null

  beforeEach(() => {
    previousPrincipalId = captureAuthSessionSnapshot().principalId
    transitionAuthSessionScope('user-a')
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
    testState.store.preferencesError = null
    testState.store.preferencesByCategory.interaction = {
      category: 'interaction',
      inbox_enabled: true,
      email_enabled: false,
    }
    testState.store.savingPreferences = { interaction: false, security: false, system: false }
    testState.store.streamError = null
    testState.store.streamState = 'live'

    testState.store.initialize.mockClear()
    testState.store.stopStream.mockClear()
    testState.store.retryStream.mockReset().mockResolvedValue(true)
    testState.store.fetchPreferences.mockReset().mockImplementation(async () => {
      notifications.preferencesLoaded = true
      notifications.preferencesError = null
      return true
    })
    testState.store.markAllAsRead.mockReset().mockResolvedValue(true)
    testState.store.archiveRead.mockReset().mockResolvedValue(true)
    testState.store.savePreferences.mockReset().mockResolvedValue(true)
    testState.store.setStatus.mockClear()
    testState.store.setCategory.mockClear()
    testState.toastStore.success.mockClear()
    testState.toastStore.error.mockClear()
  })

  afterEach(() => {
    transitionAuthSessionScope(previousPrincipalId)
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

  it('restarts the inbox after the session reset and discards pending row controls', async () => {
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    const tab = '[data-testid="profile-notifications-tab"]'
    const original = wrapper.get(tab).element
    transitionAuthSessionScope('user-b')
    // The session controller resets private stores after notifying its listeners.
    expect(testState.store.initialize).toHaveBeenCalledTimes(1)
    await flushPromises()
    expect(testState.store.initialize).toHaveBeenCalledTimes(2)
    expect(wrapper.get(tab).element).not.toBe(original)

    transitionAuthSessionScope(null)
    await flushPromises()
    expect(testState.store.initialize).toHaveBeenCalledTimes(2)
    transitionAuthSessionScope('user-b')
    await flushPromises()
    expect(testState.store.initialize).toHaveBeenCalledTimes(3)
  })

  it('initializes only the latest signed-in session while the page is mounted', async () => {
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
    transitionAuthSessionScope('user-b')
    transitionAuthSessionScope('user-a')
    await flushPromises()
    expect(testState.store.initialize).toHaveBeenCalledTimes(2)
    transitionAuthSessionScope('user-b')
    wrapper.unmount()
    await flushPromises()
    expect(testState.store.initialize).toHaveBeenCalledTimes(2)
    expect(testState.store.stopStream).toHaveBeenCalledTimes(1)
  })

  it('loads preferences lazily when the preferences panel opens', async () => {
    const wrapper = mount(ProfileNotificationsPage, {
      global: globalConfig,
    })

    expect(wrapper.attributes('data-testid')).toBe('profile-notifications-page')

    const preferencesButton = wrapper.get('.notifications-header-actions button')

    expect(preferencesButton.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('.notifications-preferences').exists()).toBe(false)

    await preferencesButton.trigger('click')
    await flushPromises()

    expect(preferencesButton.attributes('aria-expanded')).toBe('true')
    expect(testState.store.fetchPreferences).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('profile.notificationInApp')
    expect(wrapper.text()).toContain('profile.notificationEmail')

    await preferencesButton.trigger('click')

    expect(preferencesButton.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('.notifications-preferences').exists()).toBe(false)
    expect(testState.store.fetchPreferences).toHaveBeenCalledTimes(1)
  })

  it('names each real switch by category and channel and saves the selected setting', async () => {
    const wrapper = await mountPreferencesPage(true)
    const controls = wrapper.findAll('button[role="switch"]')
    const expectedControls = [
      { category: 'interaction', channel: 'InApp', update: { inbox_enabled: false } },
      { category: 'interaction', channel: 'Email', update: { email_enabled: true } },
      { category: 'security', channel: 'InApp', update: { inbox_enabled: false } },
      { category: 'security', channel: 'Email', update: { email_enabled: false } },
      { category: 'system', channel: 'InApp', update: { inbox_enabled: false } },
      { category: 'system', channel: 'Email', update: { email_enabled: false } },
    ]

    expect(controls.map((control) => control.attributes('aria-label'))).toEqual(
      expectedControls.map(
        ({ category, channel }) =>
          `profile.notificationCategories.${category} profile.notification${channel}`
      )
    )
    expect(wrapper.find('.switch-stub').exists()).toBe(false)

    for (const [index, { category, channel, update }] of expectedControls.entries()) {
      const label = `profile.notificationCategories.${category} profile.notification${channel}`
      await wrapper.get(`button[role="switch"][aria-label="${label}"]`).trigger('click')
      await flushPromises()
      expect(testState.store.savePreferences).toHaveBeenNthCalledWith(index + 1, category, update)
    }
    expect(testState.store.savePreferences).toHaveBeenCalledTimes(6)
    expect(testState.toastStore.error).not.toHaveBeenCalled()
  })

  it('keeps loaded preference switches disabled until a failed refresh is retried successfully', async () => {
    const wrapper = await mountPreferencesPage(true)
    const controls = wrapper.findAll<HTMLButtonElement>('button[role="switch"]')
    expect(controls).toHaveLength(6)

    notifications.isPreferencesLoading = true
    notifications.savingPreferences.security = true
    await flushPromises()

    for (const control of controls) {
      expect(control.element.disabled).toBe(true)
      await control.trigger('click')
    }
    expect(testState.store.savePreferences).not.toHaveBeenCalled()

    notifications.isPreferencesLoading = false
    notifications.preferencesError = 'notification.error.preferencesFailed'
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain('notification.error.preferencesFailed')
    for (const control of controls) {
      expect(control.element.disabled).toBe(true)
      await control.trigger('click')
    }
    expect(testState.store.savePreferences).not.toHaveBeenCalled()

    const refresh = Promise.withResolvers<boolean>()
    testState.store.fetchPreferences.mockImplementationOnce(async () => {
      notifications.isPreferencesLoading = true
      notifications.preferencesError = null
      const refreshed = await refresh.promise
      notifications.preferencesByCategory.interaction = {
        category: 'interaction',
        inbox_enabled: false,
        email_enabled: false,
      }
      notifications.isPreferencesLoading = false
      return refreshed
    })
    await getPageAction(wrapper, 'common.refresh').trigger('click')
    await flushPromises()

    expect(testState.store.fetchPreferences).toHaveBeenLastCalledWith(true)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(controls.every((control) => control.element.disabled)).toBe(true)

    refresh.resolve(true)
    await flushPromises()

    expect(controls.map((control) => control.element.disabled)).toEqual([
      false,
      false,
      true,
      true,
      false,
      false,
    ])
    expect(controls.slice(0, 2).map((control) => control.attributes('aria-checked'))).toEqual([
      'false',
      'false',
    ])
    await controls[0]!.trigger('click')
    expect(testState.store.savePreferences).toHaveBeenCalledExactlyOnceWith('interaction', {
      inbox_enabled: true,
    })
  })

  it('keeps default preferences hidden through the first load and a failed read until retry succeeds', async () => {
    const pending = Promise.withResolvers<boolean>()
    testState.store.fetchPreferences.mockImplementationOnce(async () => {
      notifications.isPreferencesLoading = true
      const ok = await pending.promise
      notifications.isPreferencesLoading = false
      notifications.preferencesError = 'notification.error.preferencesFailed'
      return ok
    })
    const wrapper = await mountPreferencesPage()
    expect(wrapper.find('.switch-stub').exists()).toBe(false)
    expect(wrapper.get('[role="status"]').text()).toContain('common.loading')

    pending.resolve(false)
    await flushPromises()
    expect(wrapper.find('.switch-stub').exists()).toBe(false)
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toContain('notification.error.preferencesFailed')
    expect(testState.store.savePreferences).not.toHaveBeenCalled()

    await getPageAction(wrapper, 'common.refresh').trigger('click')
    await flushPromises()
    expect(testState.store.fetchPreferences).toHaveBeenLastCalledWith(true)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.findAll('.switch-stub')).toHaveLength(6)
    await getPreferenceSwitch(wrapper, 'profile.notificationEmail').trigger('click')
    expect(testState.store.savePreferences).toHaveBeenCalledExactlyOnceWith('interaction', {
      email_enabled: true,
    })
  })

  it('reloads an open panel for a new account and closes it on logout', async () => {
    const wrapper = await mountPreferencesPage()
    const preferencesButton = wrapper.get('.notifications-header-actions button')
    expect(preferencesButton.attributes('aria-expanded')).toBe('true')
    expect(wrapper.findAll('.switch-stub')).toHaveLength(6)
    transitionAuthSessionScope('user-b')
    notifications.preferencesLoaded = false
    await flushPromises()
    expect(testState.store.fetchPreferences).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('.switch-stub')).toHaveLength(6)

    transitionAuthSessionScope(null)
    notifications.preferencesLoaded = false
    await flushPromises()
    expect(wrapper.find('.notifications-preferences').exists()).toBe(false)
    expect(preferencesButton.attributes('aria-expanded')).toBe('false')
    expect(testState.store.fetchPreferences).toHaveBeenCalledTimes(2)
  })

  it.each(preferenceControls)(
    'saves the current $channel preference without an error toast on success',
    async ({ label, update }) => {
      const wrapper = await mountPreferencesPage()

      await getPreferenceSwitch(wrapper, label).trigger('click')
      await flushPromises()

      expect(testState.store.savePreferences).toHaveBeenCalledExactlyOnceWith('interaction', update)
      expect(testState.toastStore.error).not.toHaveBeenCalled()
      expect(testState.toastStore.success).not.toHaveBeenCalled()
    }
  )

  it.each(preferenceControls)(
    'reports a current $channel preference save failure',
    async ({ label, update }) => {
      testState.store.savePreferences.mockResolvedValue(false)
      const wrapper = await mountPreferencesPage()

      await getPreferenceSwitch(wrapper, label).trigger('click')
      await flushPromises()

      expect(testState.store.savePreferences).toHaveBeenCalledExactlyOnceWith('interaction', update)
      expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith(
        'notification.error.preferencesFailed'
      )
      expect(testState.toastStore.success).not.toHaveBeenCalled()
    }
  )

  it.each(
    preferenceControls.flatMap((control) =>
      (['account switch', 'same account return', 'unmount'] as const).map((change) => ({
        ...control,
        change,
      }))
    )
  )(
    'ignores a stale $channel failure after $change and still reports a new failure',
    async ({ label, update, change }) => {
      const pendingSave = Promise.withResolvers<boolean>()
      testState.store.savePreferences
        .mockReturnValueOnce(pendingSave.promise)
        .mockResolvedValue(false)
      const wrapper = await mountPreferencesPage()
      await getPreferenceSwitch(wrapper, label).trigger('click')

      expect(testState.store.savePreferences).toHaveBeenCalledExactlyOnceWith('interaction', update)

      if (change === 'unmount') {
        wrapper.unmount()
      } else {
        transitionAuthSessionScope('user-b')
        if (change === 'same account return') transitionAuthSessionScope('user-a')
      }
      pendingSave.resolve(false)
      await flushPromises()

      expect(testState.toastStore.error).not.toHaveBeenCalled()
      expect(testState.toastStore.success).not.toHaveBeenCalled()

      const currentWrapper = change === 'unmount' ? await mountPreferencesPage() : wrapper
      await getPreferenceSwitch(currentWrapper, label).trigger('click')
      await flushPromises()

      expect(testState.store.savePreferences).toHaveBeenCalledTimes(2)
      expect(testState.store.savePreferences).toHaveBeenLastCalledWith('interaction', update)
      expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith(
        'notification.error.preferencesFailed'
      )
      expect(testState.toastStore.success).not.toHaveBeenCalled()
    }
  )

  it('ignores a mark-all success from an earlier account', async () => {
    const pending = Promise.withResolvers<boolean>()
    testState.store.markAllAsRead.mockReturnValueOnce(pending.promise)
    const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })

    await getPageAction(wrapper, 'profile.markAllRead').trigger('click')
    transitionAuthSessionScope('user-b')
    pending.resolve(true)
    await flushPromises()

    expect(testState.toastStore.success).not.toHaveBeenCalled()
    expect(testState.toastStore.error).not.toHaveBeenCalled()
  })

  it.each(
    headerActions.flatMap((action) =>
      (['account switch', 'same account return', 'unmount'] as const).map((change) => ({
        ...action,
        change,
        result: action.method !== 'retryStream' && change === 'same account return',
      }))
    )
  )(
    'ignores the previous $method result after $change',
    async ({ method, label, change, result }) => {
      const pending = Promise.withResolvers<boolean>()
      testState.store[method].mockReturnValueOnce(pending.promise)
      testState.store.streamState = 'degraded'
      const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })

      await getPageAction(wrapper, label).trigger('click')
      expect(testState.store[method]).toHaveBeenCalledTimes(1)
      if (change === 'unmount') wrapper.unmount()
      else {
        transitionAuthSessionScope('user-b')
        if (change === 'same account return') transitionAuthSessionScope('user-a')
      }
      testState.store.streamError = 'notification.error.streamDegraded'
      pending.resolve(result)
      await flushPromises()

      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it.each(bulkActions)(
    'keeps the current $method busy until its own request finishes',
    async ({ method, label, success }) => {
      const previous = Promise.withResolvers<boolean>()
      const current = Promise.withResolvers<boolean>()
      testState.store[method]
        .mockReturnValueOnce(previous.promise)
        .mockReturnValueOnce(current.promise)
      const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
      const button = getPageAction(wrapper, label)

      const firstClick = button.trigger('click')
      const repeatedClick = button.trigger('click')
      await Promise.all([firstClick, repeatedClick])
      expect(button.attributes('disabled')).toBeDefined()
      expect(button.attributes('aria-busy')).toBe('true')
      expect(testState.store[method]).toHaveBeenCalledTimes(1)

      transitionAuthSessionScope('user-b')
      await flushPromises()
      expect(button.attributes('disabled')).toBeUndefined()
      expect(button.attributes('aria-busy')).toBeUndefined()
      await button.trigger('click')
      expect(testState.store[method]).toHaveBeenCalledTimes(2)
      expect(button.attributes('aria-busy')).toBe('true')

      previous.resolve(false)
      await flushPromises()
      expect(button.attributes('disabled')).toBeDefined()
      expect(button.attributes('aria-busy')).toBe('true')
      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()

      current.resolve(true)
      await flushPromises()
      expect(button.attributes('disabled')).toBeUndefined()
      expect(button.attributes('aria-busy')).toBeUndefined()
      expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith(success)
      expect(testState.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it.each(headerActions)(
    'reports a current $method failure and allows another attempt',
    async ({ method, label }) => {
      testState.store[method].mockResolvedValue(false)
      testState.store.streamState = 'degraded'
      const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
      const button = getPageAction(wrapper, label)

      await button.trigger('click')
      await flushPromises()
      expect(testState.store[method]).toHaveBeenCalledTimes(1)
      expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith(
        method === 'retryStream'
          ? 'notification.error.streamFailed'
          : 'notification.error.fetchFailed'
      )
      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(button.attributes('disabled')).toBeUndefined()
      expect(button.attributes('aria-busy')).toBeUndefined()

      await button.trigger('click')
      await flushPromises()
      expect(testState.store[method]).toHaveBeenCalledTimes(2)
      expect(testState.toastStore.error).toHaveBeenCalledTimes(2)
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
    expect(testState.toastStore.error).not.toHaveBeenCalled()
  })
})
