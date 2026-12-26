import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
  transitionAuthSessionScope,
} from '@/services/authSessionScope'

const testState = vi.hoisted(() => ({
  store: {
    items: [],
    status: 'all' as 'all' | 'unread' | 'archived',
    category: 'all' as 'all' | 'interaction' | 'security' | 'system',
    unreadCount: 99,
    unreadDisplayCount: '99+',
    isLoading: false,
    isSummaryLoading: false,
    isMarkingAllRead: false,
    isArchivingRead: false,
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
        @click="$emit('click', $event)"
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
    busy: 'isMarkingAllRead',
    label: 'profile.markAllRead',
    success: 'profile.allMarkedRead',
  },
  {
    method: 'archiveRead',
    busy: 'isArchivingRead',
    label: 'profile.archiveRead',
    success: 'profile.archiveReadSuccess',
  },
] as const

function mockBulkRequest(
  { method, busy }: (typeof bulkActions)[number],
  run: () => Promise<boolean>
) {
  testState.store[method].mockImplementationOnce(async () => {
    const session = captureAuthSessionSnapshot()
    notifications[busy] = true
    const unsubscribe = subscribeAuthSessionScope(() => {
      notifications[busy] = false
    })
    try {
      return await run()
    } finally {
      unsubscribe()
      if (isAuthSessionSnapshotCurrent(session)) notifications[busy] = false
    }
  })
}

const headerActions = [
  ...bulkActions,
  { method: 'retryStream', label: 'profile.retryRealtime' },
] as const

async function mountPreferencesPage(useRealSwitch = false, attachTo?: HTMLElement) {
  const global = useRealSwitch
    ? { ...globalConfig, stubs: { ...globalConfig.stubs, Switch: false } }
    : globalConfig
  const wrapper = mount(ProfileNotificationsPage, { global, ...(attachTo ? { attachTo } : {}) })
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
  const button = wrapper
    .findAll<HTMLButtonElement>('button')
    .find((item) => item.text().includes(label))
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
    testState.store.isMarkingAllRead = false
    testState.store.isArchivingRead = false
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
      expect(control.element.disabled).toBe(false)
      expect(control.attributes('aria-disabled')).toBe('true')
      expect(control.attributes('aria-busy')).toBe('true')
      await control.trigger('click')
    }
    expect(testState.store.savePreferences).not.toHaveBeenCalled()

    notifications.isPreferencesLoading = false
    notifications.preferencesError = 'notification.error.preferencesFailed'
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain('notification.error.preferencesFailed')
    for (const control of controls) {
      expect(control.element.disabled).toBe(false)
      expect(control.attributes('aria-disabled')).toBe('true')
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
    expect(controls.every((control) => !control.element.disabled)).toBe(true)
    expect(controls.every((control) => control.attributes('aria-disabled') === 'true')).toBe(true)
    expect(controls.every((control) => control.attributes('aria-busy') === 'true')).toBe(true)

    refresh.resolve(true)
    await flushPromises()

    expect(controls.every((control) => !control.element.disabled)).toBe(true)
    expect(controls.map((control) => control.attributes('aria-disabled'))).toEqual([
      undefined,
      undefined,
      'true',
      'true',
      undefined,
      undefined,
    ])
    expect(controls.map((control) => control.attributes('aria-busy'))).toEqual([
      undefined,
      undefined,
      'true',
      'true',
      undefined,
      undefined,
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

  describe('preference request focus', () => {
    afterEach(() => {
      document.body.replaceChildren()
    })

    function realPreferenceControl(wrapper: VueWrapper, channel: string, category = 'interaction') {
      const label = 'profile.notificationCategories.' + category + ' ' + channel
      return wrapper.get<HTMLButtonElement>('button[role="switch"][aria-label="' + label + '"]')
    }

    it.each(preferenceControls)(
      'keeps the real $channel switch focused during its save, global refresh, and failure',
      async ({ label, update }) => {
        const patch = Promise.withResolvers<void>()
        const refresh = Promise.withResolvers<boolean>()
        testState.store.savePreferences.mockImplementation(
          async (category: 'interaction' | 'security' | 'system') => {
            const session = captureAuthSessionSnapshot()
            notifications.savingPreferences[category] = true
            await patch.promise
            if (!isAuthSessionSnapshotCurrent(session)) return false
            notifications.isPreferencesLoading = true
            const ok = await refresh.promise
            if (!isAuthSessionSnapshotCurrent(session)) return false
            notifications.isPreferencesLoading = false
            notifications.savingPreferences[category] = false
            notifications.preferencesError = ok ? null : 'notification.error.preferencesFailed'
            return ok
          }
        )
        const wrapper = await mountPreferencesPage(true, document.body)
        const source = realPreferenceControl(wrapper, label)
        const checked = source.attributes('aria-checked')
        source.element.focus()
        await Promise.all([source.trigger('click'), source.trigger('click')])

        expect
          .soft(testState.store.savePreferences)
          .toHaveBeenCalledExactlyOnceWith('interaction', update)
        expect.soft(document.activeElement === source.element).toBe(true)
        expect.soft(source.element.disabled).toBe(false)
        expect.soft(source.attributes('aria-disabled')).toBe('true')
        expect.soft(source.attributes('aria-busy')).toBe('true')
        patch.resolve()
        await flushPromises()
        const controls = wrapper.findAll<HTMLButtonElement>('button[role="switch"]')
        for (const control of controls) {
          expect.soft(control.element.disabled).toBe(false)
          expect.soft(control.attributes('aria-disabled')).toBe('true')
          expect.soft(control.attributes('aria-busy')).toBe('true')
          control.element.click()
        }
        await flushPromises()
        expect.soft(testState.store.savePreferences).toHaveBeenCalledTimes(1)
        expect.soft(document.activeElement === source.element).toBe(true)
        refresh.resolve(false)
        await flushPromises()

        expect.soft(document.activeElement === source.element).toBe(true)
        expect.soft(source.element.disabled).toBe(false)
        expect.soft(source.attributes('aria-disabled')).toBe('true')
        expect(source.attributes('aria-busy')).toBeUndefined()
        expect(source.attributes('aria-checked')).toBe(checked)
        source.element.click()
        await flushPromises()
        expect.soft(testState.store.savePreferences).toHaveBeenCalledTimes(1)
        expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith(
          'notification.error.preferencesFailed'
        )
      }
    )

    it('allows different categories to save concurrently without enabling their busy switches', async () => {
      const interaction = Promise.withResolvers<boolean>()
      const security = Promise.withResolvers<boolean>()
      const requests = { interaction, security }
      testState.store.savePreferences.mockImplementation(
        async (category: 'interaction' | 'security') => {
          notifications.savingPreferences[category] = true
          const ok = await requests[category].promise
          notifications.savingPreferences[category] = false
          return ok
        }
      )
      const wrapper = await mountPreferencesPage(true, document.body)
      const interactionSource = realPreferenceControl(wrapper, 'profile.notificationEmail')
      const securitySource = realPreferenceControl(wrapper, 'profile.notificationInApp', 'security')
      interactionSource.element.focus()
      await interactionSource.trigger('click')
      securitySource.element.focus()
      await securitySource.trigger('click')

      expect(testState.store.savePreferences).toHaveBeenNthCalledWith(1, 'interaction', {
        email_enabled: true,
      })
      expect(testState.store.savePreferences).toHaveBeenNthCalledWith(2, 'security', {
        inbox_enabled: false,
      })
      const controls = wrapper.findAll<HTMLButtonElement>('button[role="switch"]')
      expect.soft(controls.every((control) => !control.element.disabled)).toBe(true)
      expect
        .soft(controls.map((control) => control.attributes('aria-disabled')))
        .toEqual(['true', 'true', 'true', 'true', undefined, undefined])
      expect
        .soft(controls.map((control) => control.attributes('aria-busy')))
        .toEqual(['true', 'true', 'true', 'true', undefined, undefined])
      controls[0]!.element.click()
      controls[3]!.element.click()
      await flushPromises()
      expect(testState.store.savePreferences).toHaveBeenCalledTimes(2)
      expect.soft(document.activeElement === securitySource.element).toBe(true)
      interaction.resolve(true)
      await flushPromises()
      expect(interactionSource.attributes('aria-disabled')).toBeUndefined()
      expect.soft(securitySource.attributes('aria-disabled')).toBe('true')
      expect.soft(securitySource.attributes('aria-busy')).toBe('true')
      security.resolve(true)
      await flushPromises()
      expect(securitySource.attributes('aria-disabled')).toBeUndefined()
      expect(securitySource.attributes('aria-busy')).toBeUndefined()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
    })

    it.each(
      preferenceControls.flatMap((control) =>
        (['global loading', 'read error', 'category saving'] as const).map((reason) => ({
          ...control,
          reason,
        }))
      )
    )('rejects a $channel activation before the $reason DOM update', async ({ label, reason }) => {
      const wrapper = await mountPreferencesPage(true)
      const source = realPreferenceControl(wrapper, label)
      const checked = source.attributes('aria-checked')
      if (reason === 'global loading') notifications.isPreferencesLoading = true
      else if (reason === 'read error')
        notifications.preferencesError = 'notification.error.preferencesFailed'
      else notifications.savingPreferences.interaction = true
      source.element.click()
      await flushPromises()

      expect(testState.store.savePreferences).not.toHaveBeenCalled()
      expect.soft(source.element.disabled).toBe(false)
      expect.soft(source.attributes('aria-disabled')).toBe('true')
      expect.soft(source.attributes('aria-busy')).toBe(reason === 'read error' ? undefined : 'true')
      expect(source.attributes('aria-checked')).toBe(checked)
      expect(testState.toastStore.error).not.toHaveBeenCalled()
    })

    it('keeps the refresh button focusable and does not restart a pending refresh', async () => {
      const wrapper = await mountPreferencesPage(true, document.body)
      const first = Promise.withResolvers<boolean>()
      const second = Promise.withResolvers<boolean>()
      testState.store.fetchPreferences.mockClear()
      for (const pending of [first, second]) {
        testState.store.fetchPreferences.mockImplementationOnce(async () => {
          notifications.isPreferencesLoading = true
          notifications.preferencesError = null
          const ok = await pending.promise
          notifications.isPreferencesLoading = false
          notifications.preferencesError = ok ? null : 'notification.error.preferencesFailed'
          return ok
        })
      }
      const source = getPageAction(wrapper, 'common.refresh')
      source.element.focus()
      await Promise.all([source.trigger('click'), source.trigger('click')])

      expect.soft(testState.store.fetchPreferences).toHaveBeenCalledExactlyOnceWith(true)
      expect.soft(document.activeElement === source.element).toBe(true)
      expect.soft(source.element.disabled).toBe(false)
      expect.soft(source.attributes('aria-disabled')).toBe('true')
      expect(source.attributes('aria-busy')).toBe('true')
      source.element.click()
      await flushPromises()
      expect.soft(testState.store.fetchPreferences).toHaveBeenCalledTimes(1)
      first.resolve(false)
      await flushPromises()
      expect.soft(document.activeElement === source.element).toBe(true)
      expect(source.element.disabled).toBe(false)
      expect(source.attributes('aria-disabled')).toBeUndefined()
      expect(source.attributes('aria-busy')).toBeUndefined()
      expect(wrapper.get('[role="alert"]').text()).toContain('notification.error.preferencesFailed')
      await source.trigger('click')
      expect.soft(testState.store.fetchPreferences).toHaveBeenCalledTimes(2)
      expect.soft(document.activeElement === source.element).toBe(true)
      expect.soft(source.attributes('aria-disabled')).toBe('true')
      expect(source.attributes('aria-busy')).toBe('true')
      second.resolve(true)
      await flushPromises()

      expect.soft(document.activeElement === source.element).toBe(true)
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(source.element.disabled).toBe(false)
      expect(source.attributes('aria-disabled')).toBeUndefined()
      expect(source.attributes('aria-busy')).toBeUndefined()
      expect(testState.store.savePreferences).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
    })
  })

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
    'keeps $method pending on a new page while the previous request is active',
    async ({ method, label, busy }) => {
      notifications[busy] = true
      const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
      const button = getPageAction(wrapper, label)
      expect(button.attributes('aria-disabled')).toBe('true')
      expect(button.attributes('aria-busy')).toBe('true')
      await button.trigger('click')
      expect(testState.store[method]).not.toHaveBeenCalled()

      notifications[busy] = false
      await flushPromises()
      expect(button.attributes('aria-busy')).toBeUndefined()
      await button.trigger('click')
      expect(testState.store[method]).toHaveBeenCalledOnce()
    }
  )

  it.each(bulkActions)(
    'keeps the current $method busy until its own request finishes',
    async (action) => {
      const { method, label, success } = action
      const previous = Promise.withResolvers<boolean>()
      const current = Promise.withResolvers<boolean>()
      mockBulkRequest(action, () => previous.promise)
      mockBulkRequest(action, () => current.promise)
      const wrapper = mount(ProfileNotificationsPage, { global: globalConfig })
      const button = getPageAction(wrapper, label)

      const firstClick = button.trigger('click')
      const repeatedClick = button.trigger('click')
      await Promise.all([firstClick, repeatedClick])
      expect(button.element.disabled).toBe(false)
      expect(button.attributes('aria-disabled')).toBe('true')
      expect(button.attributes('aria-busy')).toBe('true')
      expect(testState.store[method]).toHaveBeenCalledTimes(1)

      transitionAuthSessionScope('user-b')
      await flushPromises()
      expect(button.attributes('disabled')).toBeUndefined()
      expect(button.attributes('aria-disabled')).toBeUndefined()
      expect(button.attributes('aria-busy')).toBeUndefined()
      await button.trigger('click')
      expect(testState.store[method]).toHaveBeenCalledTimes(2)
      expect(button.attributes('aria-busy')).toBe('true')

      previous.resolve(false)
      await flushPromises()
      expect(button.element.disabled).toBe(false)
      expect(button.attributes('aria-disabled')).toBe('true')
      expect(button.attributes('aria-busy')).toBe('true')
      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()

      current.resolve(true)
      await flushPromises()
      expect(button.attributes('disabled')).toBeUndefined()
      expect(button.attributes('aria-disabled')).toBeUndefined()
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

  describe('bulk action focus', () => {
    const overviewSelector = '.notifications-overview__count'

    afterEach(() => {
      document.body.replaceChildren()
    })

    function mountBulkPage() {
      return mount(ProfileNotificationsPage, { attachTo: document.body, global: globalConfig })
    }

    it.each(['still focused', 'focus moved away', 'session changed'] as const)(
      'handles mark-all disappearing after the unread count changes externally (%s)',
      async (state) => {
        const wrapper = mountBulkPage()
        const source = getPageAction(wrapper, 'profile.markAllRead')
        source.element.focus()
        expect(document.activeElement === source.element).toBe(true)

        let expectedFocus = wrapper.get<HTMLElement>(overviewSelector).element
        if (state === 'focus moved away') {
          const preferences = getPageAction(wrapper, 'profile.notificationPreferences')
          preferences.element.focus()
          expectedFocus = preferences.element
        } else if (state === 'session changed') {
          transitionAuthSessionScope('user-b')
          expectedFocus = document.body
        }

        notifications.unreadCount = 0
        notifications.unreadDisplayCount = '0'
        await flushPromises()

        expect(source.element.isConnected).toBe(false)
        expect(document.activeElement === expectedFocus).toBe(true)
        expect(testState.store.markAllAsRead).not.toHaveBeenCalled()
        expect(testState.toastStore.success).not.toHaveBeenCalled()
        expect(testState.toastStore.error).not.toHaveBeenCalled()
      }
    )

    function mockMarkAllRefresh() {
      const acknowledgement = Promise.withResolvers<void>()
      const refresh = Promise.withResolvers<boolean>()
      mockBulkRequest(bulkActions[0], async () => {
        const session = captureAuthSessionSnapshot()
        await acknowledgement.promise
        if (!isAuthSessionSnapshotCurrent(session)) return false
        notifications.unreadCount = 0
        notifications.unreadDisplayCount = '0'
        const ok = await refresh.promise
        return isAuthSessionSnapshotCurrent(session) && ok
      })
      return { acknowledgement, refresh }
    }

    it.each(bulkActions)(
      'keeps $method focused through waiting and failure and allows retry without refocusing',
      async (action) => {
        const { method, label } = action
        const first = Promise.withResolvers<boolean>()
        const second = Promise.withResolvers<boolean>()
        mockBulkRequest(action, () => first.promise)
        mockBulkRequest(action, () => second.promise)
        const wrapper = mountBulkPage()
        const source = getPageAction(wrapper, label)
        source.element.focus()
        await Promise.all([source.trigger('click'), source.trigger('click')])

        expect(testState.store[method]).toHaveBeenCalledTimes(1)
        expect(source.element.isConnected).toBe(true)
        expect.soft(document.activeElement === source.element).toBe(true)
        expect.soft(source.element.disabled).toBe(false)
        expect.soft(source.attributes('aria-disabled')).toBe('true')
        expect(source.attributes('aria-busy')).toBe('true')
        first.resolve(false)
        await flushPromises()

        expect(getPageAction(wrapper, label).element === source.element).toBe(true)
        expect.soft(document.activeElement === source.element).toBe(true)
        expect(source.element.disabled).toBe(false)
        expect(source.attributes('aria-disabled')).toBeUndefined()
        expect(source.attributes('aria-busy')).toBeUndefined()
        expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith(
          'notification.error.fetchFailed'
        )
        await source.trigger('click')
        expect(testState.store[method]).toHaveBeenCalledTimes(2)
        expect.soft(document.activeElement === source.element).toBe(true)
        expect.soft(source.element.disabled).toBe(false)
        expect.soft(source.attributes('aria-disabled')).toBe('true')
        expect(source.attributes('aria-busy')).toBe('true')
        second.resolve(false)
        await flushPromises()

        expect.soft(document.activeElement === source.element).toBe(true)
        expect(testState.toastStore.error).toHaveBeenCalledTimes(2)
        expect(testState.toastStore.success).not.toHaveBeenCalled()
      }
    )

    it('keeps mark-all mounted after acknowledgement and hands focus to the unread count after refresh', async () => {
      const { acknowledgement, refresh } = mockMarkAllRefresh()
      const wrapper = mountBulkPage()
      const source = getPageAction(wrapper, 'profile.markAllRead')
      source.element.focus()
      await source.trigger('click')
      acknowledgement.resolve()
      await flushPromises()

      expect(wrapper.get(overviewSelector).text()).toBe('0')
      expect.soft(source.element.isConnected).toBe(true)
      expect.soft(document.activeElement === source.element).toBe(true)
      expect.soft(source.element.disabled).toBe(false)
      expect.soft(source.attributes('aria-disabled')).toBe('true')
      expect(source.attributes('aria-busy')).toBe('true')
      expect(testState.toastStore.success).not.toHaveBeenCalled()
      refresh.resolve(true)
      await flushPromises()

      const overview = wrapper.get<HTMLElement>(overviewSelector)
      expect(source.element.isConnected).toBe(false)
      expect.soft(overview.attributes('tabindex')).toBe('-1')
      expect.soft(overview.attributes('aria-label')).toContain('profile.unreadNotifications')
      expect.soft(overview.attributes('aria-label')).toContain('0')
      expect(document.activeElement === overview.element).toBe(true)
      expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith('profile.allMarkedRead')
      expect(testState.toastStore.error).not.toHaveBeenCalled()
    })

    it('does not move focus when an unfocused mark-all finishes after its acknowledgement', async () => {
      const { acknowledgement, refresh } = mockMarkAllRefresh()
      const wrapper = mountBulkPage()
      const source = getPageAction(wrapper, 'profile.markAllRead')
      await source.trigger('click')
      acknowledgement.resolve()
      await flushPromises()
      refresh.resolve(true)
      await flushPromises()

      expect(source.element.isConnected).toBe(false)
      expect(document.activeElement).toBe(document.body)
      expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith('profile.allMarkedRead')
      expect(testState.toastStore.error).not.toHaveBeenCalled()
    })

    it('keeps focus on mark-all when new unread notifications arrive before refresh finishes', async () => {
      const { acknowledgement, refresh } = mockMarkAllRefresh()
      const wrapper = mountBulkPage()
      const source = getPageAction(wrapper, 'profile.markAllRead')
      source.element.focus()
      await source.trigger('click')
      acknowledgement.resolve()
      await flushPromises()
      notifications.unreadCount = 1
      notifications.unreadDisplayCount = '1'
      refresh.resolve(true)
      await flushPromises()

      expect
        .soft(getPageAction(wrapper, 'profile.markAllRead').element === source.element)
        .toBe(true)
      expect.soft(document.activeElement === source.element).toBe(true)
      expect(source.element.disabled).toBe(false)
      expect(source.attributes('aria-disabled')).toBeUndefined()
      expect(source.attributes('aria-busy')).toBeUndefined()
      const overview = wrapper.get(overviewSelector)
      expect(overview.text()).toBe('1')
      expect.soft(overview.attributes('aria-label')).toContain('profile.unreadNotifications')
      expect.soft(overview.attributes('aria-label')).toContain('1')
      expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith('profile.allMarkedRead')
    })

    it.each([false, true])(
      'preserves focus moved away before mark-all refresh finishes (blurred %s)',
      async (blurred) => {
        const { acknowledgement, refresh } = mockMarkAllRefresh()
        const wrapper = mountBulkPage()
        const source = getPageAction(wrapper, 'profile.markAllRead')
        source.element.focus()
        await source.trigger('click')
        const target = document.createElement('button')
        document.body.append(target)
        target.focus()
        if (blurred) target.blur()
        acknowledgement.resolve()
        await flushPromises()
        refresh.resolve(true)
        await flushPromises()

        expect(source.element.isConnected).toBe(false)
        expect(document.activeElement).toBe(blurred ? document.body : target)
        expect(testState.toastStore.success).toHaveBeenCalledExactlyOnceWith(
          'profile.allMarkedRead'
        )
        expect(testState.toastStore.error).not.toHaveBeenCalled()
      }
    )

    it.each([
      { change: 'account switch', result: true },
      { change: 'same account return', result: false },
      { change: 'unmount', result: true },
    ] as const)(
      'does not move focus or notify after mark-all and $change',
      async ({ change, result }) => {
        const { acknowledgement, refresh } = mockMarkAllRefresh()
        const wrapper = mountBulkPage()
        const source = getPageAction(wrapper, 'profile.markAllRead')
        source.element.focus()
        await source.trigger('click')
        acknowledgement.resolve()
        await flushPromises()
        if (change === 'unmount') wrapper.unmount()
        else {
          transitionAuthSessionScope('user-b')
          if (change === 'same account return') transitionAuthSessionScope('user-a')
          notifications.unreadCount = 2
          notifications.unreadDisplayCount = '2'
          await flushPromises()
        }
        const target = document.createElement('button')
        document.body.append(target)
        target.focus()
        refresh.resolve(result)
        await flushPromises()

        expect(document.activeElement).toBe(target)
        expect(testState.toastStore.success).not.toHaveBeenCalled()
        expect(testState.toastStore.error).not.toHaveBeenCalled()
      }
    )
  })

  describe('realtime retry focus', () => {
    const retrySelector = '.notifications-live-pill__retry'
    const statusSelector = '.notifications-live-pill > span'

    afterEach(() => {
      document.body.replaceChildren()
    })

    function mockPendingRetry() {
      const pending = Promise.withResolvers<boolean>()
      testState.store.retryStream.mockImplementationOnce(async () => {
        const session = captureAuthSessionSnapshot()
        notifications.streamState = 'connecting'
        notifications.streamError = null
        const ok = await pending.promise
        if (!isAuthSessionSnapshotCurrent(session)) return false
        notifications.streamState = ok ? 'live' : 'degraded'
        notifications.streamError = ok ? null : 'notification.error.streamDegraded'
        return ok
      })
      return pending
    }

    function mountRetryPage() {
      notifications.streamState = 'degraded'
      notifications.streamError = 'notification.error.streamDegraded'
      return mount(ProfileNotificationsPage, { attachTo: document.body, global: globalConfig })
    }

    it('keeps the same focused retry control while waiting and after failure without duplicate requests', async () => {
      const first = mockPendingRetry()
      const second = mockPendingRetry()
      const wrapper = mountRetryPage()
      const source = wrapper.get<HTMLButtonElement>(retrySelector)
      source.element.focus()
      await Promise.all([source.trigger('click'), source.trigger('click')])

      expect.soft(testState.store.retryStream).toHaveBeenCalledTimes(1)
      expect.soft(source.element.isConnected).toBe(true)
      expect.soft(document.activeElement === source.element).toBe(true)
      expect.soft(source.element.disabled).toBe(false)
      expect.soft(source.attributes('aria-disabled')).toBe('true')
      expect.soft(source.attributes('aria-busy')).toBe('true')

      first.resolve(false)
      await flushPromises()
      const retry = wrapper.get<HTMLButtonElement>(retrySelector)
      expect.soft(retry.element === source.element).toBe(true)
      expect.soft(document.activeElement === retry.element).toBe(true)
      expect(retry.attributes('aria-disabled')).toBeUndefined()
      expect(retry.attributes('aria-busy')).toBeUndefined()
      expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith(
        'notification.error.streamDegraded'
      )

      await retry.trigger('click')
      expect.soft(testState.store.retryStream).toHaveBeenCalledTimes(2)
      expect.soft(document.activeElement === retry.element).toBe(true)
      expect.soft(retry.attributes('aria-busy')).toBe('true')
      second.resolve(false)
      await flushPromises()
      expect.soft(document.activeElement === retry.element).toBe(true)
      expect(testState.toastStore.error).toHaveBeenCalledTimes(2)
      expect(testState.toastStore.success).not.toHaveBeenCalled()
    })

    it('hands focus to the stable realtime status when a focused retry succeeds', async () => {
      const pending = mockPendingRetry()
      const wrapper = mountRetryPage()
      const source = wrapper.get<HTMLButtonElement>(retrySelector)
      source.element.focus()
      await source.trigger('click')
      pending.resolve(true)
      await flushPromises()

      const status = wrapper.get<HTMLElement>(statusSelector)
      expect(wrapper.find(retrySelector).exists()).toBe(false)
      expect(status.text()).toBe('profile.notificationRealtimeLive')
      expect.soft(status.attributes('tabindex')).toBe('-1')
      expect(document.activeElement === status.element).toBe(true)
      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
    })

    it('does not move focus after an unfocused successful retry', async () => {
      const pending = mockPendingRetry()
      const wrapper = mountRetryPage()
      await wrapper.get(retrySelector).trigger('click')
      pending.resolve(true)
      await flushPromises()

      expect(wrapper.find(retrySelector).exists()).toBe(false)
      expect(document.activeElement).toBe(document.body)
      expect(testState.toastStore.error).not.toHaveBeenCalled()
    })

    it.each([false, true])(
      'preserves focus moved away during a successful retry (blurred %s)',
      async (blurred) => {
        const pending = mockPendingRetry()
        const wrapper = mountRetryPage()
        const source = wrapper.get<HTMLButtonElement>(retrySelector)
        source.element.focus()
        await source.trigger('click')
        const target = document.createElement('button')
        document.body.append(target)
        target.focus()
        if (blurred) target.blur()
        pending.resolve(true)
        await flushPromises()

        expect(wrapper.find(retrySelector).exists()).toBe(false)
        expect(document.activeElement).toBe(blurred ? document.body : target)
        expect(testState.toastStore.error).not.toHaveBeenCalled()
      }
    )

    it.each([
      { change: 'account switch', result: true },
      { change: 'same account return', result: false },
      { change: 'unmount', result: true },
    ] as const)('does not move focus or notify after $change', async ({ change, result }) => {
      const pending = mockPendingRetry()
      const wrapper = mountRetryPage()
      const source = wrapper.get<HTMLButtonElement>(retrySelector)
      source.element.focus()
      await source.trigger('click')
      if (change === 'unmount') wrapper.unmount()
      else {
        transitionAuthSessionScope('user-b')
        if (change === 'same account return') transitionAuthSessionScope('user-a')
        notifications.streamState = 'live'
        notifications.streamError = null
        await flushPromises()
      }
      const target = document.createElement('button')
      document.body.append(target)
      target.focus()
      pending.resolve(result)
      await flushPromises()

      expect(document.activeElement).toBe(target)
      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()
    })

    it('keeps a new session retry busy when an earlier retry finishes', async () => {
      const previous = mockPendingRetry()
      const current = mockPendingRetry()
      const wrapper = mountRetryPage()
      const previousSource = wrapper.get<HTMLButtonElement>(retrySelector)
      previousSource.element.focus()
      await previousSource.trigger('click')
      transitionAuthSessionScope('user-b')
      notifications.streamState = 'degraded'
      notifications.streamError = 'notification.error.streamDegraded'
      await flushPromises()
      const source = wrapper.get<HTMLButtonElement>(retrySelector)
      source.element.focus()
      await source.trigger('click')
      expect(testState.store.retryStream).toHaveBeenCalledTimes(2)

      previous.resolve(false)
      await flushPromises()
      expect.soft(source.element.isConnected).toBe(true)
      expect.soft(document.activeElement === source.element).toBe(true)
      expect.soft(source.attributes('aria-disabled')).toBe('true')
      expect.soft(source.attributes('aria-busy')).toBe('true')
      source.element.click()
      await flushPromises()
      expect.soft(testState.store.retryStream).toHaveBeenCalledTimes(2)
      expect(testState.toastStore.success).not.toHaveBeenCalled()
      expect(testState.toastStore.error).not.toHaveBeenCalled()

      current.resolve(false)
      await flushPromises()
      expect.soft(wrapper.get(retrySelector).element === source.element).toBe(true)
      expect.soft(document.activeElement === source.element).toBe(true)
      expect(source.attributes('aria-disabled')).toBeUndefined()
      expect(source.attributes('aria-busy')).toBeUndefined()
      expect(testState.toastStore.error).toHaveBeenCalledExactlyOnceWith(
        'notification.error.streamDegraded'
      )
    })
  })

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
