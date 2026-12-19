import { flushPromises, mount } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Device } from '@/api/deviceService'
import { assertUuidV7String } from '@/types/publicId'

const currentDeviceId = assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a001')
const otherDeviceId = assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a002')

const deviceMocks = vi.hoisted(() => ({
  fetchSessions: vi.fn(),
  resetSessionState: vi.fn(),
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
  fetchFailed: ref(false),
  fetchSessions: deviceMocks.fetchSessions,
  resetSessionState: deviceMocks.resetSessionState,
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
    deviceMocks.resetSessionState.mockReset()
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

  it('uses its own loading state and offers a retry after the list fails', async () => {
    ownSessionState.isLoading.value = true
    const wrapper = mount(DeviceManagement)
    expect(wrapper.findAll('.skeleton-card')).toHaveLength(3)

    ownSessionState.isLoading.value = false
    ownSessionState.fetchFailed.value = true
    await flushPromises()
    expect(wrapper.text()).toContain('devices.error.fetchFailed')
    await wrapper.get('.state-indicator button').trigger('click')
    expect(deviceMocks.fetchSessions).toHaveBeenCalledTimes(2)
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

    await wrapper.get('.device-name-input').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(deviceMocks.updateDeviceName).toHaveBeenCalledWith(currentDeviceId, 'Renamed device')
    expect(deviceMocks.cancelEditing).toHaveBeenCalled()
  })

  it.each([
    { action: 'trust', isCurrent: true, isTrusted: false },
    { action: 'untrust', isCurrent: true, isTrusted: true },
    { action: 'revoke', isCurrent: false, isTrusted: false },
  ])('blocks repeated $action clicks while keeping other devices available', async (testCase) => {
    const pending = Promise.withResolvers<void>()
    const request = testCase.isCurrent ? deviceMocks.toggleTrust : deviceMocks.revokeSession
    const otherRequest = testCase.isCurrent ? deviceMocks.revokeSession : deviceMocks.toggleTrust
    request.mockReturnValueOnce(pending.promise)
    const wrapper = mount(DeviceManagement, {
      props: {
        sessions: [
          {
            id: currentDeviceId,
            is_current: true,
            is_trusted: testCase.isTrusted,
            device_type: 'desktop',
          },
          {
            id: otherDeviceId,
            is_current: false,
            is_trusted: false,
            device_type: 'mobile',
          },
        ],
      },
    })

    try {
      const control = wrapper.get<HTMLButtonElement>(
        testCase.isCurrent ? '.btn-trust' : '.btn-revoke'
      )
      await Promise.all([control.trigger('click'), control.trigger('click')])

      expect(request).toHaveBeenCalledOnce()
      expect(control.element.disabled).toBe(true)
      expect(control.attributes('aria-busy')).toBe('true')

      const otherControl = wrapper.get<HTMLButtonElement>(
        testCase.isCurrent ? '.btn-revoke' : '.btn-trust'
      )
      expect(otherControl.element.disabled).toBe(false)
      await otherControl.trigger('click')
      expect(otherRequest).toHaveBeenCalledOnce()

      pending.resolve()
      await flushPromises()

      expect(control.element.disabled).toBe(false)
      expect(control.attributes('aria-busy')).toBe('false')
      await control.trigger('click')
      await flushPromises()
      expect(request).toHaveBeenCalledTimes(2)
    } finally {
      pending.resolve()
      await flushPromises()
      wrapper.unmount()
    }
  })

  it.each([
    { key: 'Enter', isComposing: true, keyCode: 13 },
    { key: 'Enter', isComposing: false, keyCode: 229 },
    { key: 'Escape', isComposing: true, keyCode: 27 },
    { key: 'Escape', isComposing: false, keyCode: 229 },
  ])('keeps $key within the input method ($isComposing, $keyCode)', async (event) => {
    editingState.editingSessionId.value = currentDeviceId
    editingState.editingDeviceName.value = 'Old name'
    const wrapper = mount(DeviceManagement, {
      props: {
        sessions: [
          { id: currentDeviceId, is_current: true, is_trusted: false, device_type: 'desktop' },
        ],
      },
    })

    try {
      const input = wrapper.get<HTMLInputElement>('.device-name-input')
      await input.trigger('compositionstart')
      input.element.value = '工作电脑'
      await input.trigger('input')
      await input.trigger('keydown', event)
      await input.trigger('compositionend')
      await input.trigger('keyup', { key: event.key, isComposing: false })
      await flushPromises()

      expect(deviceMocks.updateDeviceName).not.toHaveBeenCalled()
      expect(deviceMocks.cancelEditing).not.toHaveBeenCalled()
      expect(editingState.editingDeviceName.value).toBe('工作电脑')
      expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe('工作电脑')
    } finally {
      wrapper.unmount()
    }
  })

  it('cancels editing on Escape after composition ends', async () => {
    editingState.editingSessionId.value = currentDeviceId
    editingState.editingDeviceName.value = 'Unsaved name'
    const wrapper = mount(DeviceManagement, {
      props: {
        sessions: [
          { id: currentDeviceId, is_current: true, is_trusted: false, device_type: 'desktop' },
        ],
      },
    })

    await wrapper.get('.device-name-input').trigger('keydown', { key: 'Escape' })

    expect(deviceMocks.updateDeviceName).not.toHaveBeenCalled()
    expect(deviceMocks.cancelEditing).toHaveBeenCalledOnce()
    expect(wrapper.find('.device-name-input').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps an unconfirmed device name open when an earlier rename succeeds', async () => {
    const rename = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(rename.promise)
    const wrapper = mount(DeviceManagement, {
      props: {
        sessions: [
          {
            id: currentDeviceId,
            is_current: true,
            is_trusted: false,
            device_name: 'Work Mac',
            device_type: 'desktop',
          },
        ],
      },
    })

    try {
      await wrapper.get('.btn-edit').trigger('click')
      const input = wrapper.get<HTMLInputElement>('.device-name-input')
      await input.setValue('Submitted name')
      await input.trigger('keydown', { key: 'Enter' })
      expect(deviceMocks.updateDeviceName).toHaveBeenCalledExactlyOnceWith(
        currentDeviceId,
        'Submitted name'
      )
      expect(input.element.disabled).toBe(false)
      expect(
        wrapper.get<HTMLButtonElement>('button[aria-label="common.save"]').element.disabled
      ).toBe(true)

      await input.trigger('compositionstart')
      input.element.value = 'Submitted name 新草稿'
      input.element.dispatchEvent(
        new InputEvent('input', {
          data: '新草稿',
          inputType: 'insertCompositionText',
          isComposing: true,
          bubbles: true,
        })
      )
      await flushPromises()
      expect(editingState.editingDeviceName.value).toBe('Submitted name')

      rename.resolve(true)
      await flushPromises()

      expect(wrapper.find('.device-name-input').exists()).toBe(true)
      expect(wrapper.get('.device-name-input').element).toBe(input.element)
      expect(input.element.value).toBe('Submitted name 新草稿')
      expect(editingState.editingSessionId.value).toBe(currentDeviceId)
      expect(deviceMocks.cancelEditing).not.toHaveBeenCalled()

      await input.trigger('compositionend')
      expect(editingState.editingDeviceName.value).toBe('Submitted name 新草稿')
      await input.trigger('keydown', { key: 'Enter' })
      await flushPromises()

      expect(deviceMocks.updateDeviceName).toHaveBeenCalledTimes(2)
      expect(deviceMocks.updateDeviceName.mock.calls[1]).toEqual([
        currentDeviceId,
        'Submitted name 新草稿',
      ])
      expect(deviceMocks.cancelEditing).toHaveBeenCalledOnce()
      expect(wrapper.find('.device-name-input').exists()).toBe(false)
    } finally {
      rename.resolve(true)
      await flushPromises()
      wrapper.unmount()
    }
  })

  it.each([
    { scenario: 'another device', cancelFirst: true, nextDeviceIndex: 1, draft: 'Phone draft' },
    {
      scenario: 'the same device after cancelling',
      cancelFirst: true,
      nextDeviceIndex: 0,
      draft: 'Submitted name',
    },
    {
      scenario: 'a changed draft in the current editor',
      cancelFirst: false,
      nextDeviceIndex: 0,
      draft: 'New unsaved name',
    },
  ])('preserves $scenario when an earlier rename finishes', async (testCase) => {
    const rename = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(rename.promise)
    const sessions: Device[] = [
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
    ]
    const wrapper = mount(DeviceManagement, { props: { sessions } })

    await wrapper.get('.device-card:first-child .btn-edit').trigger('click')
    await wrapper.get('.device-name-input').setValue('Submitted name')
    await wrapper.get('.device-name-input').trigger('keydown', { key: 'Enter' })
    expect(deviceMocks.updateDeviceName).toHaveBeenCalledWith(currentDeviceId, 'Submitted name')

    if (testCase.cancelFirst) {
      await wrapper.get('button[aria-label="common.cancel"]').trigger('click')
      await wrapper
        .get(`.device-card:nth-child(${testCase.nextDeviceIndex + 1}) .btn-edit`)
        .trigger('click')
    }
    await wrapper.get('.device-name-input').setValue(testCase.draft)

    rename.resolve(true)
    await flushPromises()

    expect(editingState.editingSessionId.value).toBe(sessions[testCase.nextDeviceIndex]?.id)
    expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe(testCase.draft)
    expect(deviceMocks.cancelEditing).toHaveBeenCalledTimes(testCase.cancelFirst ? 1 : 0)
    wrapper.unmount()
  })

  it.each([
    { scenario: 'the current editor', reopenEditor: false },
    { scenario: 'a reopened editor', reopenEditor: true },
  ])('blocks duplicate saves from $scenario while preserving a newer draft', async (testCase) => {
    const rename = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(rename.promise)
    const wrapper = mount(DeviceManagement, {
      props: {
        sessions: [
          {
            id: currentDeviceId,
            is_current: true,
            is_trusted: false,
            device_name: 'Work Mac',
            device_type: 'desktop',
          },
        ],
      },
    })

    try {
      await wrapper.get('.btn-edit').trigger('click')
      await wrapper.get('.device-name-input').setValue('Submitted name')
      await wrapper.get('.device-name-input').trigger('keydown', { key: 'Enter' })

      if (testCase.reopenEditor) {
        await wrapper.get('button[aria-label="common.cancel"]').trigger('click')
        await wrapper.get('.btn-edit').trigger('click')
      }
      await wrapper.get('.device-name-input').setValue('New draft')
      await wrapper.get('.device-name-input').trigger('keydown', { key: 'Enter' })
      expect(deviceMocks.updateDeviceName).toHaveBeenCalledTimes(1)
      await wrapper.get('button[aria-label="common.save"]').trigger('click')

      expect(deviceMocks.updateDeviceName).toHaveBeenCalledTimes(1)
      expect(
        wrapper.get<HTMLButtonElement>('button[aria-label="common.save"]').element.disabled
      ).toBe(true)
      expect(wrapper.get('button[aria-label="common.save"]').attributes('aria-busy')).toBe('true')

      rename.resolve(true)
      await flushPromises()

      expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe('New draft')
      expect(
        wrapper.get<HTMLButtonElement>('button[aria-label="common.save"]').element.disabled
      ).toBe(false)
      await wrapper.get('button[aria-label="common.save"]').trigger('click')
      await flushPromises()

      expect(deviceMocks.updateDeviceName).toHaveBeenCalledTimes(2)
      expect(deviceMocks.updateDeviceName).toHaveBeenLastCalledWith(currentDeviceId, 'New draft')
      expect(wrapper.find('.device-name-input').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('allows another device to be renamed while the first save is pending', async () => {
    const rename = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(rename.promise)
    const wrapper = mount(DeviceManagement, {
      props: {
        sessions: [
          { id: currentDeviceId, is_current: true, is_trusted: false, device_type: 'desktop' },
          { id: otherDeviceId, is_current: false, is_trusted: false, device_type: 'mobile' },
        ],
      },
    })

    try {
      await wrapper.get('.device-card:first-child .btn-edit').trigger('click')
      await wrapper.get('.device-name-input').setValue('Work Mac')
      await wrapper.get('.device-name-input').trigger('keydown', { key: 'Enter' })
      await wrapper.get('button[aria-label="common.cancel"]').trigger('click')
      await wrapper.get('.device-card:nth-child(2) .btn-edit').trigger('click')
      await wrapper.get('.device-name-input').setValue('Phone')
      await wrapper.get('button[aria-label="common.save"]').trigger('click')
      await flushPromises()

      expect(deviceMocks.updateDeviceName).toHaveBeenCalledTimes(2)
      expect(deviceMocks.updateDeviceName).toHaveBeenLastCalledWith(otherDeviceId, 'Phone')
    } finally {
      rename.resolve(true)
      await flushPromises()
      wrapper.unmount()
    }
  })

  it('keeps the current draft after an unsuccessful rename', async () => {
    deviceMocks.updateDeviceName.mockResolvedValueOnce(false)
    editingState.editingSessionId.value = currentDeviceId
    editingState.editingDeviceName.value = 'Unsaved name'
    const wrapper = mount(DeviceManagement, {
      props: {
        sessions: [
          { id: currentDeviceId, is_current: true, is_trusted: false, device_type: 'desktop' },
        ],
      },
    })

    await wrapper.get('.device-name-input').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe('Unsaved name')
    expect(deviceMocks.cancelEditing).not.toHaveBeenCalled()

    await wrapper.get('button[aria-label="common.save"]').trigger('click')
    await flushPromises()

    expect(deviceMocks.updateDeviceName).toHaveBeenCalledTimes(2)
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
      fetchFailed: ref(false),
      isRevoking: ref(false),
      otherSessionsCount: computed(() => sessions.value.filter((s) => !s.is_current).length),
      fetchSessions: vi.fn().mockResolvedValue(undefined),
      resetSessionState: vi.fn(),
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
    const currentCard = wrapper.get('.device-card').element

    sessionManagement.fetchFailed.value = true
    await flushPromises()
    expect(wrapper.findAll('.device-card')).toHaveLength(2)
    expect(wrapper.get('.device-card').element).toBe(currentCard)
    expect(wrapper.text()).toContain('devices.error.fetchFailed')
    await wrapper.get('.state-indicator button').trigger('click')
    expect(sessionManagement.fetchSessions).toHaveBeenCalledTimes(1)
    expect(deviceMocks.fetchSessions).not.toHaveBeenCalled()
    sessionManagement.fetchFailed.value = false
    await flushPromises()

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

  it('keeps a completed shared rename from changing an unmounted editor', async () => {
    const rename = Promise.withResolvers<boolean>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(rename.promise)
    editingState.editingSessionId.value = currentDeviceId
    editingState.editingDeviceName.value = 'Renamed device'
    const sessionManagement = {
      ...ownSessionState,
      isRevoking: ref(false),
      otherSessionsCount: computed(() => 0),
      revokeAllOthers: vi.fn().mockResolvedValue(undefined),
    }
    const wrapper = mount(DeviceManagement, {
      props: {
        sessionManagement,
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
    expect(deviceMocks.updateDeviceName).toHaveBeenCalledWith(currentDeviceId, 'Renamed device')
    wrapper.unmount()
    rename.resolve(true)
    await flushPromises()

    expect(deviceMocks.cancelEditing).not.toHaveBeenCalled()
  })
})
