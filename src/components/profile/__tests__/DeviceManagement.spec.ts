import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Device } from '@/api'
import type { useSessionManagement } from '@/composables/useSessionManagement'
import { assertUuidV7String } from '@/types/publicId'

enableAutoUnmount(afterEach)
const currentDeviceId = assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a001')
const otherDeviceId = assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a002')

const deviceMocks = vi.hoisted(() => ({
  fetchSessions: vi.fn(),
  revokeSession: vi.fn(),
  toggleTrust: vi.fn(),
  updateDeviceName: vi.fn(),
  startEditing: vi.fn(),
  cancelEditing: vi.fn(),
  getDeviceIcon: vi.fn(() => ({ name: 'DeviceIcon' })),
  formatRelativeTime: vi.fn((value: string | null | undefined) => `relative:${value ?? 'none'}`),
}))

const savingSessionIds = ref(new Set<Device['id']>())
const ownSessionState = {
  sessions: ref<Device[]>([]),
  isLoading: ref(false),
  fetchFailed: ref(false),
  resetSessionState: vi.fn(),
  isRevoking: ref(false),
  revokingSessionIds: ref(new Set<Device['id']>()),
  trustingSessionIds: ref(new Set<Device['id']>()),
  savingSessionIds,
  fetchSessions: deviceMocks.fetchSessions,
  revokeSession: deviceMocks.revokeSession,
  toggleTrust: deviceMocks.toggleTrust,
  updateDeviceName: async (id: Device['id'], name: string) => {
    savingSessionIds.value.add(id)
    try {
      return await deviceMocks.updateDeviceName(id, name)
    } finally {
      savingSessionIds.value.delete(id)
    }
  },
}

const editingState = {
  editingSessionId: ref<string | null>(null),
  editingDeviceName: ref(''),
  startEditing: deviceMocks.startEditing,
  cancelEditing: deviceMocks.cancelEditing,
}

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key,
  }),
}))

vi.mock('@/composables/useSessionManagement', () => ({
  useSessionManagement: () => ownSessionState,
}))

vi.mock('@/composables/useDeviceNameEditor', () => ({
  useDeviceNameEditor: () => editingState,
}))

vi.mock('@/utils/deviceHelpers', () => ({
  getDeviceIcon: deviceMocks.getDeviceIcon,
  formatRelativeTime: deviceMocks.formatRelativeTime,
}))

vi.mock('@/components/animation/AnimatedIcon.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'MockAnimatedIcon',
      props: ['fallbackIcon', 'size'],
      template: '<span data-testid="animated-icon" :data-size="size" />',
    }),
  }
})

import DeviceManagement from '../DeviceManagement.vue'

describe('DeviceManagement', () => {
  beforeEach(() => {
    deviceMocks.fetchSessions.mockReset()
    deviceMocks.revokeSession.mockReset()
    deviceMocks.toggleTrust.mockReset()
    deviceMocks.updateDeviceName.mockReset()
    deviceMocks.startEditing.mockReset().mockImplementation((session: Device) => {
      editingState.editingSessionId.value = session.id
      editingState.editingDeviceName.value = session.device_name ?? ''
    })
    deviceMocks.cancelEditing.mockReset().mockImplementation(() => {
      editingState.editingSessionId.value = null
      editingState.editingDeviceName.value = ''
    })
    deviceMocks.getDeviceIcon.mockClear()
    deviceMocks.formatRelativeTime.mockClear()
    ownSessionState.sessions.value = []
    ownSessionState.isLoading.value = false
    ownSessionState.fetchFailed.value = false
    ownSessionState.resetSessionState.mockClear()
    ownSessionState.isRevoking.value = false
    ownSessionState.revokingSessionIds.value.clear()
    ownSessionState.trustingSessionIds.value.clear()
    ownSessionState.savingSessionIds.value.clear()
    editingState.editingSessionId.value = null
    editingState.editingDeviceName.value = ''
    deviceMocks.startEditing.mockImplementation((session: Device) => {
      editingState.editingSessionId.value = session.id
      editingState.editingDeviceName.value = session.device_name ?? ''
    })
    deviceMocks.cancelEditing.mockImplementation(() => {
      editingState.editingSessionId.value = null
      editingState.editingDeviceName.value = ''
    })
    deviceMocks.updateDeviceName.mockResolvedValue(true)
  })

  it('fetches own sessions on mount and renders loading state when external props are absent', async () => {
    const wrapper = mount(DeviceManagement, {
      props: {
        isLoading: true,
      },
    })
    await flushPromises()

    expect(deviceMocks.fetchSessions).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('.skeleton-card')).toHaveLength(3)
    expect(wrapper.attributes('aria-busy')).toBe('true')
  })

  it('follows its own loading state when no loading prop is provided', async () => {
    ownSessionState.isLoading.value = true
    const wrapper = mount(DeviceManagement)
    expect(wrapper.findAll('.skeleton-card')).toHaveLength(3)

    ownSessionState.isLoading.value = false
    await flushPromises()
    expect(wrapper.findAll('.skeleton-card')).toHaveLength(0)
    expect(wrapper.find('.device-list').exists()).toBe(true)
    expect(wrapper.attributes('aria-busy')).toBe('false')
  })

  it('renders the supplied management state after rename, trust and revoke actions', async () => {
    const sharedSessions = ref<Device[]>([
      {
        id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a001'),
        device_type: 'desktop',
        is_current: true,
        is_trusted: false,
        device_name: 'Shared device',
      },
      {
        id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a002'),
        device_type: 'mobile',
        is_current: false,
        is_trusted: false,
        device_name: 'Other device',
      },
    ])
    const management: ReturnType<typeof useSessionManagement> = {
      sessions: sharedSessions,
      isLoading: ref(false),
      fetchFailed: ref(false),
      resetSessionState: vi.fn(),
      isRevoking: ref(false),
      revokingSessionIds: ref(new Set<Device['id']>()),
      trustingSessionIds: ref(new Set<Device['id']>()),
      savingSessionIds: ref(new Set<Device['id']>()),
      otherSessionsCount: computed(() => sharedSessions.value.filter((s) => !s.is_current).length),
      fetchSessions: vi.fn(async () => {}),
      revokeAllOthers: vi.fn(async () => {}),
      revokeSession: vi.fn(async (id) => {
        sharedSessions.value = sharedSessions.value.filter((session) => session.id !== id)
      }),
      toggleTrust: vi.fn(async (device) => {
        sharedSessions.value = sharedSessions.value.map((session) =>
          session.id === device.id ? { ...session, is_trusted: !device.is_trusted } : session
        )
      }),
      updateDeviceName: vi.fn(async (id, name) => {
        sharedSessions.value = sharedSessions.value.map((session) =>
          session.id === id ? { ...session, device_name: name } : session
        )
        return true
      }),
    }
    const wrapper = mount(DeviceManagement, { props: { management } })

    expect(wrapper.text()).toContain('Shared device')
    expect(management.fetchSessions).not.toHaveBeenCalled()
    expect(deviceMocks.fetchSessions).not.toHaveBeenCalled()
    management.isLoading.value = true
    await flushPromises()
    expect(wrapper.findAll('.skeleton-card')).toHaveLength(0)
    expect(wrapper.text()).toContain('Shared device')
    expect(wrapper.attributes('aria-busy')).toBe('true')
    management.isLoading.value = false
    await flushPromises()
    await wrapper.get('.btn-edit').trigger('click')
    await wrapper.get('.device-name-input').setValue('Renamed shared device')
    await wrapper.get('[aria-label="common.save"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('h3').text()).toContain('Renamed shared device')
    expect(deviceMocks.updateDeviceName).not.toHaveBeenCalled()

    const trust = wrapper.get<HTMLButtonElement>('.btn-trust')
    management.trustingSessionIds.value.add(sharedSessions.value[0]!.id)
    await flushPromises()
    expect(trust.element.disabled).toBe(true)
    expect(trust.attributes('aria-busy')).toBe('true')
    trust.element.click()
    expect(management.toggleTrust).not.toHaveBeenCalled()
    management.trustingSessionIds.value.clear()
    await flushPromises()
    expect(trust.element.disabled).toBe(false)
    await trust.trigger('click')
    await flushPromises()
    expect(wrapper.find('.badge-trusted').exists()).toBe(true)
    expect(deviceMocks.toggleTrust).not.toHaveBeenCalled()

    const revoke = wrapper.get<HTMLButtonElement>('.btn-revoke')
    management.revokingSessionIds.value.add(sharedSessions.value[1]!.id)
    await flushPromises()
    expect(revoke.element.disabled).toBe(true)
    expect(revoke.attributes('aria-busy')).toBe('true')
    revoke.element.click()
    expect(management.revokeSession).not.toHaveBeenCalled()
    management.revokingSessionIds.value.clear()
    await flushPromises()
    expect(revoke.element.disabled).toBe(false)
    await revoke.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.device-card')).toHaveLength(1)
    expect(management.otherSessionsCount.value).toBe(0)
    expect(deviceMocks.revokeSession).not.toHaveBeenCalled()
  })

  it('renders provided sessions and supports trust/revoke/edit actions', async () => {
    const sessions: Device[] = [
      {
        id: currentDeviceId,
        is_current: true,
        is_trusted: true,
        device_name: 'Work Mac',
        device_type: 'desktop',
        device_browser: 'Chrome',
        device_os: 'macOS',
        ip_address: '127.0.0.1',
        city: 'Tokyo',
        country: 'JP',
        last_active_at: '2026-04-11T00:00:00.000Z',
        last_login_at: '2026-04-10T00:00:00.000Z',
        first_seen_at: '2026-04-01T00:00:00.000Z',
        login_count: 5,
        device_info: 'Chrome on macOS',
        ip_change_count: 6,
      },
      {
        id: otherDeviceId,
        is_current: false,
        is_trusted: false,
        device_name: '',
        device_type: 'mobile',
        browser: 'Safari',
        os: 'iOS',
        last_ip: '192.168.0.2',
        country: 'US',
        last_used_at: '2026-04-12T00:00:00.000Z',
      },
    ]

    const wrapper = mount(DeviceManagement, {
      props: {
        sessions,
        isLoading: false,
      },
    })

    expect(deviceMocks.fetchSessions).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Work Mac')
    expect(wrapper.text()).toContain('devices.currentDevice')
    expect(wrapper.text()).toContain('devices.trusted')
    expect(wrapper.text()).toContain('127.0.0.1 · Tokyo, JP')
    expect(wrapper.text()).toContain('devices.ipChangeWarning:{"count":6}')
    expect(wrapper.text()).toContain('Safari on iOS')
    expect(wrapper.text()).toContain('192.168.0.2 · US')

    const trust = wrapper.get<HTMLButtonElement>('.btn-trust')
    ownSessionState.trustingSessionIds.value.add(currentDeviceId)
    await flushPromises()
    expect(trust.element.disabled).toBe(true)
    expect(trust.attributes('aria-busy')).toBe('true')
    trust.element.click()
    expect(deviceMocks.toggleTrust).not.toHaveBeenCalled()
    ownSessionState.trustingSessionIds.value.clear()
    await flushPromises()
    await trust.trigger('click')
    expect(deviceMocks.toggleTrust).toHaveBeenCalledWith(sessions[0])

    await wrapper.get('.btn-revoke').trigger('click')
    expect(deviceMocks.revokeSession).toHaveBeenCalledWith(otherDeviceId)

    await wrapper.get('.btn-edit').trigger('click')
    expect(deviceMocks.startEditing).toHaveBeenCalledWith(sessions[0])
  })

  it('prevents individual revocations during a bulk revocation', async () => {
    ownSessionState.isRevoking.value = true
    const wrapper = mount(DeviceManagement, {
      props: {
        sessions: [
          { id: otherDeviceId, device_type: 'desktop', is_current: false, is_trusted: false },
        ],
      },
    })
    const button = wrapper.get<HTMLButtonElement>('.btn-revoke')
    expect(button.element.disabled).toBe(true)
    expect(button.attributes('aria-busy')).toBe('true')
    button.element.click()
    expect(deviceMocks.revokeSession).not.toHaveBeenCalled()

    ownSessionState.isRevoking.value = false
    await flushPromises()
    expect(button.element.disabled).toBe(false)
    await button.trigger('click')
    expect(deviceMocks.revokeSession).toHaveBeenCalledExactlyOnceWith(otherDeviceId)
  })

  it('keeps only the device being revoked disabled and busy', async () => {
    const wrapper = mount(DeviceManagement, {
      props: {
        sessions: [
          {
            id: currentDeviceId,
            device_type: 'desktop',
            is_current: false,
            is_trusted: false,
            device_name: 'First',
          },
          {
            id: otherDeviceId,
            device_type: 'desktop',
            is_current: false,
            is_trusted: false,
            device_name: 'Second',
          },
        ],
      },
    })
    ownSessionState.revokingSessionIds.value.add(currentDeviceId)
    await flushPromises()
    const [first, second] = wrapper.findAll<HTMLButtonElement>('.btn-revoke')
    expect(first!.element.disabled).toBe(true)
    expect(first!.attributes('aria-busy')).toBe('true')
    expect(second!.element.disabled).toBe(false)

    first!.element.click()
    second!.element.click()
    expect(deviceMocks.revokeSession).toHaveBeenCalledExactlyOnceWith(otherDeviceId)
    ownSessionState.revokingSessionIds.value.clear()
    await flushPromises()
    expect(first!.element.disabled).toBe(false)
  })

  it('saves edited device names and clears editor state on success', async () => {
    editingState.editingSessionId.value = currentDeviceId
    editingState.editingDeviceName.value = 'Renamed device'

    const wrapper = mount(DeviceManagement, {
      props: {
        sessions: [
          {
            id: currentDeviceId,
            is_current: true,
            is_trusted: false,
            device_name: 'Old name',
            device_type: 'desktop',
          },
        ],
      },
    })

    await wrapper.get('.device-name-input').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(deviceMocks.updateDeviceName).toHaveBeenCalledWith(currentDeviceId, 'Renamed device')
    expect(deviceMocks.cancelEditing).toHaveBeenCalled()
  })

  it.each(['unchanged draft', 'another device', 'cancel and reopen'] as const)(
    'respects pending device-name editor ownership after %s',
    async (change) => {
      const pending = Promise.withResolvers<boolean>()
      deviceMocks.updateDeviceName.mockReturnValueOnce(pending.promise)
      const wrapper = mount(DeviceManagement, {
        props: {
          sessions: [
            {
              id: currentDeviceId,
              device_name: 'Laptop',
              device_type: 'desktop',
              is_current: true,
              is_trusted: false,
            },
            {
              id: otherDeviceId,
              device_name: 'Phone',
              device_type: 'mobile',
              is_current: false,
              is_trusted: false,
            },
          ],
        },
      })
      await wrapper.findAll('.btn-edit')[0]!.trigger('click')
      await wrapper.get('.device-name-input').setValue('Saved name')
      await wrapper.get('.device-name-input').trigger('keydown', { key: 'Enter' })
      expect(deviceMocks.updateDeviceName).toHaveBeenCalledWith(currentDeviceId, 'Saved name')
      const pendingInput = wrapper.get<HTMLInputElement>('.device-name-input')
      expect(pendingInput.element.disabled).toBe(false)
      expect(pendingInput.element.value).toBe('Saved name')
      expect(editingState.editingDeviceName.value).toBe('Saved name')

      let expected = 'Saved name'
      if (change === 'another device') {
        expected = 'Phone draft'
        await wrapper.get('.btn-edit').trigger('click')
        await wrapper.get('.device-name-input').setValue(expected)
      } else if (change === 'cancel and reopen') {
        await wrapper.get('button[aria-label="common.cancel"]').trigger('click')
        await wrapper.findAll('.btn-edit')[0]!.trigger('click')
        expected = 'Laptop'
      }
      const newerInput = wrapper.get<HTMLInputElement>('.device-name-input')
      expect(newerInput.element.value).toBe(expected)
      expect(newerInput.element.disabled).toBe(false)

      pending.resolve(true)
      await flushPromises()
      const input = (wrapper.element as Element).querySelector<HTMLInputElement>(
        '.device-name-input'
      )
      expect(input?.value ?? null).toBe(change === 'unchanged draft' ? null : expected)
      expect(input?.disabled ?? null).toBe(change === 'unchanged draft' ? null : false)
      wrapper.unmount()
    }
  )

  it('submits each device rename only once while pending and allows retry after failure', async () => {
    const pending = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockReturnValue(pending.promise)
    editingState.editingSessionId.value = currentDeviceId
    editingState.editingDeviceName.value = 'Renamed device'
    const wrapper = mount(DeviceManagement, {
      props: {
        sessions: [
          {
            id: currentDeviceId,
            device_name: 'Laptop',
            device_type: 'desktop',
            is_current: true,
            is_trusted: false,
          },
        ],
      },
    })
    const input = wrapper.get('.device-name-input')
    const save = wrapper.get('button[aria-label="common.save"]')
    await input.trigger('keydown', { key: 'Enter' })
    expect(save.attributes('disabled')).toBeDefined()
    expect(save.attributes('aria-busy')).toBe('true')
    await input.trigger('keydown', { key: 'Enter' })
    await save.trigger('click')
    const submitted = deviceMocks.updateDeviceName.mock.calls.length
    pending.resolve(false)
    await flushPromises()
    expect(submitted).toBe(1)
    expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe('Renamed device')
    expect(save.attributes('disabled')).toBeUndefined()
    expect(save.attributes('aria-busy')).toBe('false')

    deviceMocks.updateDeviceName.mockResolvedValueOnce(true)
    await save.trigger('click')
    await flushPromises()
    expect(deviceMocks.updateDeviceName).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.device-name-input').exists()).toBe(false)
    wrapper.unmount()
  })

  it('allows another device to save without the earlier completion closing its pending editor', async () => {
    const first = Promise.withResolvers<boolean>()
    const second = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockImplementation((id: Device['id']) =>
      id === currentDeviceId ? first.promise : second.promise
    )
    const wrapper = mount(DeviceManagement, {
      props: {
        sessions: [
          {
            id: currentDeviceId,
            device_name: 'Laptop',
            device_type: 'desktop',
            is_current: true,
            is_trusted: false,
          },
          {
            id: otherDeviceId,
            device_name: 'Phone',
            device_type: 'mobile',
            is_current: false,
            is_trusted: false,
          },
        ],
      },
    })
    await wrapper.findAll('.btn-edit')[0]!.trigger('click')
    await wrapper.get('.device-name-input').setValue('New laptop')
    await wrapper.get('.device-name-input').trigger('keydown', { key: 'Enter' })
    await wrapper.get('.btn-edit').trigger('click')
    await wrapper.get('.device-name-input').setValue('New phone')
    await wrapper.get('.device-name-input').trigger('keydown', { key: 'Enter' })
    expect(deviceMocks.updateDeviceName).toHaveBeenCalledTimes(2)

    first.resolve(true)
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe('New phone')
    expect(wrapper.get('button[aria-label="common.save"]').attributes('aria-busy')).toBe('true')
    second.resolve(true)
    await flushPromises()
    expect(wrapper.find('.device-name-input').exists()).toBe(false)
    wrapper.unmount()
  })

  it('updates the displayed devices through the shared session controller', async () => {
    const sessions = ref<Device[]>([
      {
        id: currentDeviceId,
        is_current: true,
        is_trusted: false,
        device_name: 'Work Mac',
        device_type: 'desktop',
      },
      {
        id: otherDeviceId,
        is_current: false,
        is_trusted: false,
        device_name: 'Phone',
        device_type: 'mobile',
      },
    ])
    const sessionManagement = {
      ...ownSessionState,
      sessions,
      isLoading: ref(false),
      isRevoking: ref(false),
      otherSessionsCount: computed(() => sessions.value.filter((s) => !s.is_current).length),
      fetchSessions: vi.fn().mockResolvedValue(undefined),
      revokeAllOthers: vi.fn().mockResolvedValue(undefined),
      revokeSession: vi.fn(async (id: Device['id']) => {
        sessions.value = sessions.value.filter((session) => session.id !== id)
      }),
      toggleTrust: vi.fn(async (session: Device) => {
        session.is_trusted = !session.is_trusted
      }),
      updateDeviceName: vi.fn(async (id: Device['id'], name: string) => {
        const device = sessions.value.find((session) => session.id === id)
        if (!device) return false
        device.device_name = name
        return true
      }),
    }
    const wrapper = mount(DeviceManagement, {
      props: { sessionManagement },
    })
    await flushPromises()

    expect(deviceMocks.fetchSessions).not.toHaveBeenCalled()
    expect(sessionManagement.fetchSessions).not.toHaveBeenCalled()
    expect(wrapper.findAll('.device-card')).toHaveLength(2)

    await wrapper.get('.btn-trust').trigger('click')
    await flushPromises()
    expect(sessionManagement.toggleTrust).toHaveBeenCalledWith(sessions.value[0])
    expect(wrapper.find('.badge-trusted').exists()).toBe(true)
    expect(deviceMocks.toggleTrust).not.toHaveBeenCalled()

    await wrapper.get('.btn-revoke').trigger('click')
    await flushPromises()
    expect(sessionManagement.revokeSession).toHaveBeenCalledWith(otherDeviceId)
    expect(wrapper.findAll('.device-card')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('Phone')
    expect(sessionManagement.otherSessionsCount.value).toBe(0)
    expect(deviceMocks.revokeSession).not.toHaveBeenCalled()

    editingState.editingSessionId.value = currentDeviceId
    editingState.editingDeviceName.value = 'Renamed Mac'
    deviceMocks.cancelEditing.mockImplementation(() => {
      editingState.editingSessionId.value = null
    })
    await wrapper.vm.$nextTick()
    await wrapper.get('.device-name-input').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(sessionManagement.updateDeviceName).toHaveBeenCalledWith(currentDeviceId, 'Renamed Mac')
    expect(wrapper.get('.device-name-display').text()).toContain('Renamed Mac')
    expect(deviceMocks.updateDeviceName).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  function renderNameEditor(attachToDocument = false) {
    return mount(DeviceManagement, {
      ...(attachToDocument ? { attachTo: document.body } : {}),
      props: {
        sessions: [
          {
            id: currentDeviceId,
            device_type: 'desktop',
            is_current: true,
            is_trusted: false,
            device_name: 'First',
          },
          {
            id: otherDeviceId,
            device_type: 'desktop',
            is_current: false,
            is_trusted: false,
            device_name: 'Second',
          },
        ],
      },
    })
  }

  it('moves keyboard focus into the device name editor and back after Escape', async () => {
    const wrapper = renderNameEditor(true)
    const edit = wrapper.get<HTMLButtonElement>('.btn-edit')
    edit.element.focus()
    await edit.trigger('click')
    const input = wrapper.get<HTMLInputElement>('.device-name-input')
    expect(document.activeElement).toBe(input.element)

    await input.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('.device-card .btn-edit').element)
  })

  it.each(['common.cancel', 'common.save'])(
    'restores keyboard focus to the device edit button after %s',
    async (label) => {
      const wrapper = renderNameEditor(true)
      await wrapper.get('.btn-edit').trigger('click')
      const action = wrapper.get<HTMLButtonElement>(`[aria-label="${label}"]`)
      action.element.focus()
      await action.trigger('click')
      await flushPromises()

      expect(wrapper.find('.device-name-input').exists()).toBe(false)
      expect(document.activeElement).toBe(wrapper.get('.device-card .btn-edit').element)
    }
  )

  it('does not move focus back when a save finishes after focus left the editor', async () => {
    const pending = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(pending.promise)
    const wrapper = renderNameEditor(true)
    await wrapper.get('.btn-edit').trigger('click')
    await wrapper.get('[aria-label="common.save"]').trigger('click')
    const otherEdit = wrapper.get<HTMLButtonElement>('.device-card:nth-child(2) .btn-edit')
    otherEdit.element.focus()

    pending.resolve(true)
    await flushPromises()
    expect(wrapper.find('.device-name-input').exists()).toBe(false)
    expect(document.activeElement).toBe(otherEdit.element)
  })

  it('restores focus after saving refreshes the device list through its loading state', async () => {
    const pending = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(pending.promise)
    const wrapper = renderNameEditor(true)
    await wrapper.get('.btn-edit').trigger('click')
    const save = wrapper.get<HTMLButtonElement>('[aria-label="common.save"]')
    save.element.focus()
    await save.trigger('click')
    await wrapper.setProps({ isLoading: true })
    expect(wrapper.get('[aria-label="common.save"]').element).toBe(save.element)
    await wrapper.setProps({ isLoading: false })

    pending.resolve(true)
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('.device-card .btn-edit').element)
  })

  it.each([
    { key: 'Enter', isComposing: true },
    { key: 'Escape', isComposing: true },
    { key: 'Enter', keyCode: 229 },
    { key: 'Escape', keyCode: 229 },
  ])('preserves the name draft while the input method handles $key (%j)', async (keyboard) => {
    const wrapper = renderNameEditor()
    await wrapper.get('.btn-edit').trigger('click')
    const input = wrapper.get<HTMLInputElement>('.device-name-input')
    await input.setValue('Draft')
    await input.trigger('keydown', keyboard)
    await input.trigger('keyup', keyboard)
    await flushPromises()

    expect(deviceMocks.updateDeviceName).not.toHaveBeenCalled()
    expect(deviceMocks.cancelEditing).not.toHaveBeenCalled()
    expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe('Draft')
  })

  it('keeps the confirmed text after composition until Enter is pressed again', async () => {
    const wrapper = renderNameEditor()
    await wrapper.get('.btn-edit').trigger('click')
    const input = wrapper.get<HTMLInputElement>('.device-name-input')
    await input.trigger('compositionstart')
    input.element.value = 'ming'
    await input.trigger('input', { isComposing: true })
    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    input.element.value = '名称'
    await input.trigger('compositionend')
    await input.trigger('keyup', { key: 'Enter' })
    await flushPromises()

    expect(deviceMocks.updateDeviceName).not.toHaveBeenCalled()
    expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe('名称')

    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(deviceMocks.updateDeviceName).toHaveBeenCalledExactlyOnceWith(currentDeviceId, '名称')
    expect(wrapper.find('.device-name-input').exists()).toBe(false)
  })

  it('cancels name editing when Escape is pressed outside composition', async () => {
    const wrapper = renderNameEditor()
    await wrapper.get('.btn-edit').trigger('click')
    await wrapper.get('.device-name-input').trigger('keydown', { key: 'Escape' })

    expect(deviceMocks.cancelEditing).toHaveBeenCalledOnce()
    expect(deviceMocks.updateDeviceName).not.toHaveBeenCalled()
    expect(wrapper.find('.device-name-input').exists()).toBe(false)
  })

  it('sends one name update at a time and allows retry after a failure', async () => {
    const pending = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockImplementationOnce(() => {
      ownSessionState.savingSessionIds.value.add(currentDeviceId)
      return pending.promise.finally(() =>
        ownSessionState.savingSessionIds.value.delete(currentDeviceId)
      )
    })
    const wrapper = renderNameEditor()
    await wrapper.get('.btn-edit').trigger('click')
    const input = wrapper.get<HTMLInputElement>('.device-name-input')
    await input.setValue('New name')
    const save = wrapper.get<HTMLButtonElement>('[aria-label="common.save"]')
    save.element.click()
    save.element.click()
    await input.trigger('keydown', { key: 'Enter' })

    expect(deviceMocks.updateDeviceName).toHaveBeenCalledExactlyOnceWith(
      currentDeviceId,
      'New name'
    )
    expect(input.element.disabled).toBe(false)
    expect(save.element.disabled).toBe(true)
    expect(save.attributes('aria-busy')).toBe('true')
    pending.resolve(false)
    await flushPromises()
    expect(input.element.disabled).toBe(false)
    expect(save.element.disabled).toBe(false)
    expect(deviceMocks.cancelEditing).not.toHaveBeenCalled()

    await save.trigger('click')
    await flushPromises()
    expect(deviceMocks.updateDeviceName).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.device-name-input').exists()).toBe(false)
  })

  it.each(['editor', 'other device', 'new editor'] as const)(
    'restores a failed rename only when focus still belongs to the %s',
    async (destination) => {
      const pending = Promise.withResolvers<boolean>()
      deviceMocks.updateDeviceName.mockReturnValueOnce(pending.promise)
      const wrapper = renderNameEditor(true)
      await wrapper.get('.btn-edit').trigger('click')
      const input = wrapper.get<HTMLInputElement>('.device-name-input')
      await input.setValue('Draft name')
      await input.trigger('keydown', { key: 'Enter' })
      // An intentional blur must remain owned by the reader after the request.
      input.element.blur()
      const otherEdit = wrapper.get<HTMLButtonElement>('.btn-edit')
      if (destination === 'other device') otherEdit.element.focus()
      if (destination === 'new editor') await otherEdit.trigger('click')
      const expectedFocus = document.activeElement

      pending.resolve(false)
      await flushPromises()
      expect(document.activeElement).toBe(expectedFocus)
      const currentInput = wrapper.get<HTMLInputElement>('.device-name-input')
      expect(currentInput.element.disabled).toBe(false)
      expect(currentInput.element.value).toBe(
        destination === 'new editor' ? 'Second' : 'Draft name'
      )
    }
  )

  it('preserves another device draft and focus while an earlier save refreshes the list', async () => {
    const pending = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(pending.promise)
    const wrapper = renderNameEditor(true)
    await wrapper.get('.btn-edit').trigger('click')
    await wrapper.get('.device-name-input').setValue('First draft')
    await wrapper.get('[aria-label="common.save"]').trigger('click')
    await wrapper.get('.btn-edit').trigger('click')
    const input = wrapper.get<HTMLInputElement>('.device-name-input')
    await input.setValue('Second draft')
    input.element.setSelectionRange(2, 6)

    ownSessionState.isLoading.value = true
    await flushPromises()
    expect(wrapper.find('.device-name-input').exists()).toBe(true)
    expect(wrapper.find('.device-name-input').element).toBe(input.element)
    expect(document.activeElement).toBe(input.element)
    expect([input.element.selectionStart, input.element.selectionEnd]).toEqual([2, 6])
    ownSessionState.isLoading.value = false

    pending.resolve(true)
    await flushPromises()
    expect(deviceMocks.updateDeviceName).toHaveBeenCalledExactlyOnceWith(
      currentDeviceId,
      'First draft'
    )
    expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe('Second draft')
    expect(document.activeElement).toBe(input.element)
    expect([input.element.selectionStart, input.element.selectionEnd]).toEqual([2, 6])
    expect(deviceMocks.cancelEditing).not.toHaveBeenCalled()
  })

  it('preserves a reopened editor for the same device after the earlier save completes', async () => {
    const pending = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(pending.promise)
    const wrapper = renderNameEditor()
    await wrapper.get('.btn-edit').trigger('click')
    await wrapper.get('[aria-label="common.save"]').trigger('click')
    await wrapper.get('[aria-label="common.cancel"]').trigger('click')
    await wrapper.get('.btn-edit').trigger('click')
    deviceMocks.cancelEditing.mockClear()

    pending.resolve(true)
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe('First')
    expect(deviceMocks.cancelEditing).not.toHaveBeenCalled()
  })

  it.each([
    { success: true, destination: 'editor' },
    { success: false, destination: 'editor' },
    { success: true, destination: 'other action' },
    { success: false, destination: 'other action' },
    { success: true, destination: 'other editor' },
    { success: false, destination: 'other editor' },
    { success: true, destination: 'closed editor' },
    { success: false, destination: 'closed editor' },
  ])(
    'recovers a reopened pending editor without taking focus from $destination (success=$success)',
    async ({ success, destination }) => {
      const pending = Promise.withResolvers<boolean>()
      deviceMocks.updateDeviceName.mockImplementationOnce(() => {
        ownSessionState.savingSessionIds.value.add(currentDeviceId)
        return pending.promise.finally(() =>
          ownSessionState.savingSessionIds.value.delete(currentDeviceId)
        )
      })
      const wrapper = renderNameEditor(true)
      await wrapper.get('.btn-edit').trigger('click')
      await wrapper.get('.device-name-input').trigger('keydown', { key: 'Enter' })
      await wrapper.get('[aria-label="common.cancel"]').trigger('click')
      const edit = wrapper.get<HTMLButtonElement>('.device-card .btn-edit')
      edit.element.focus()
      await edit.trigger('click')
      const input = wrapper.get<HTMLInputElement>('.device-name-input')
      expect(input.element.disabled).toBe(false)
      expect(document.activeElement).toBe(input.element)

      if (destination === 'other action' || destination === 'other editor') {
        const otherEdit = wrapper.get<HTMLButtonElement>('.device-card:nth-child(2) .btn-edit')
        otherEdit.element.focus()
        if (destination === 'other editor') await otherEdit.trigger('click')
      } else if (destination === 'closed editor') {
        const cancel = wrapper.get<HTMLButtonElement>('[aria-label="common.cancel"]')
        cancel.element.focus()
        await cancel.trigger('click')
      }
      const expectedFocus = destination === 'editor' ? input.element : document.activeElement
      deviceMocks.cancelEditing.mockClear()

      pending.resolve(success)
      await flushPromises()
      expect(document.activeElement).toBe(expectedFocus)
      expect(deviceMocks.cancelEditing).not.toHaveBeenCalled()
      const currentInput = (wrapper.element as Element).querySelector<HTMLInputElement>(
        '.device-name-input'
      )
      expect(
        currentInput && { disabled: currentInput.disabled, value: currentInput.value }
      ).toEqual(
        destination === 'closed editor'
          ? null
          : { disabled: false, value: destination === 'other editor' ? 'Second' : 'First' }
      )
    }
  )

  it('does not restore a reopened pending editor focus after unmount', async () => {
    const pending = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockImplementationOnce(() => {
      ownSessionState.savingSessionIds.value.add(currentDeviceId)
      return pending.promise.finally(() =>
        ownSessionState.savingSessionIds.value.delete(currentDeviceId)
      )
    })
    const wrapper = renderNameEditor(true)
    await wrapper.get('.btn-edit').trigger('click')
    await wrapper.get('.device-name-input').trigger('keydown', { key: 'Enter' })
    await wrapper.get('[aria-label="common.cancel"]').trigger('click')
    const edit = wrapper.get<HTMLButtonElement>('.device-card .btn-edit')
    edit.element.focus()
    await edit.trigger('click')
    const input = wrapper.get<HTMLInputElement>('.device-name-input')
    expect(input.element.disabled).toBe(false)
    const focus = vi.spyOn(input.element, 'focus')
    wrapper.unmount()

    pending.resolve(true)
    await flushPromises()
    expect(focus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.body)
    expect(deviceMocks.cancelEditing).toHaveBeenCalledOnce()
  })

  it('does not close an editor after the component is unmounted during saving', async () => {
    const pending = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(pending.promise)
    const wrapper = renderNameEditor()
    await wrapper.get('.btn-edit').trigger('click')
    await wrapper.get('[aria-label="common.save"]').trigger('click')
    wrapper.unmount()

    pending.resolve(true)
    await flushPromises()
    expect(deviceMocks.cancelEditing).not.toHaveBeenCalled()
  })
})
