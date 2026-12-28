import { flushPromises, mount } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Device } from '@/api/deviceService'
import { assertUuidV7String } from '@/types/publicId'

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

const ownSessionState = {
  sessions: ref<Device[]>([]),
  isLoading: ref(false),
  fetchSessions: deviceMocks.fetchSessions,
  revokeSession: deviceMocks.revokeSession,
  toggleTrust: deviceMocks.toggleTrust,
  updateDeviceName: deviceMocks.updateDeviceName,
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
    editingState.editingSessionId.value = null
    editingState.editingDeviceName.value = ''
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

    await wrapper.get('.btn-trust').trigger('click')
    expect(deviceMocks.toggleTrust).toHaveBeenCalledWith(sessions[0])

    await wrapper.get('.btn-revoke').trigger('click')
    expect(deviceMocks.revokeSession).toHaveBeenCalledWith(otherDeviceId)

    await wrapper.get('.btn-edit').trigger('click')
    expect(deviceMocks.startEditing).toHaveBeenCalledWith(sessions[0])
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

    await wrapper.get('.device-name-input').trigger('keyup.enter')
    await flushPromises()

    expect(deviceMocks.updateDeviceName).toHaveBeenCalledWith(currentDeviceId, 'Renamed device')
    expect(deviceMocks.cancelEditing).toHaveBeenCalled()
  })

  it.each(['continued typing', 'another device', 'cancel and reopen'] as const)(
    'preserves newer device-name editing after a save completes: %s',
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
      await wrapper.get('.device-name-input').trigger('keyup.enter')
      expect(deviceMocks.updateDeviceName).toHaveBeenCalledWith(currentDeviceId, 'Saved name')

      let expected = 'Saved name'
      if (change === 'continued typing') {
        expected = 'Unsaved draft'
        await wrapper.get('.device-name-input').setValue(expected)
      } else if (change === 'another device') {
        expected = 'Phone draft'
        await wrapper.get('.btn-edit').trigger('click')
        await wrapper.get('.device-name-input').setValue(expected)
      } else {
        await wrapper.get('button[aria-label="common.cancel"]').trigger('click')
        await wrapper.findAll('.btn-edit')[0]!.trigger('click')
        await wrapper.get('.device-name-input').setValue(expected)
      }

      pending.resolve(true)
      await flushPromises()
      expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe(expected)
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
    await input.trigger('keyup.enter')
    expect(save.attributes('disabled')).toBeDefined()
    expect(save.attributes('aria-busy')).toBe('true')
    await input.trigger('keyup.enter')
    await save.trigger('click')
    const submitted = deviceMocks.updateDeviceName.mock.calls.length
    pending.resolve(false)
    await flushPromises()
    expect(submitted).toBe(1)
    expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe('Renamed device')
    expect(save.attributes('disabled')).toBeUndefined()
    expect(save.attributes('aria-busy')).toBeUndefined()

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
    await wrapper.get('.device-name-input').trigger('keyup.enter')
    await wrapper.get('.btn-edit').trigger('click')
    await wrapper.get('.device-name-input').setValue('New phone')
    await wrapper.get('.device-name-input').trigger('keyup.enter')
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
    await wrapper.get('.device-name-input').trigger('keyup.enter')
    await flushPromises()
    expect(sessionManagement.updateDeviceName).toHaveBeenCalledWith(currentDeviceId, 'Renamed Mac')
    expect(wrapper.get('.device-name-display').text()).toContain('Renamed Mac')
    expect(deviceMocks.updateDeviceName).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
