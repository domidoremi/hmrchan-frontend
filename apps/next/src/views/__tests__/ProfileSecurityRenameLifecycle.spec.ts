import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { Device, DeviceListResponse } from '@/api/deviceService'
import { assertUuidV7String } from '@/types/publicId'

enableAutoUnmount(afterEach)

type ProfileFixture = {
  username: string
  full_name: string
  email: string
  identity_provider: string
}

const mocks = vi.hoisted(() => ({
  getProfile: vi.fn<() => Promise<ProfileFixture>>(),
  getMySecuritySummary: vi.fn<() => Promise<{ failed_logins: number }>>(),
  getDevices: vi.fn<() => Promise<DeviceListResponse>>(),
  getCurrentDevice: vi.fn<() => Promise<Device>>(),
  updateDeviceName: vi.fn<(id: Device['id'], name: string) => Promise<{ success: boolean }>>(),
  trustDevice: vi.fn<(id: Device['id']) => Promise<{ success: boolean }>>(),
  untrustDevice: vi.fn<(id: Device['id']) => Promise<{ success: boolean }>>(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('@/api', () => ({
  ApiError: class MockApiError extends Error {},
  auditService: { getMySecuritySummary: mocks.getMySecuritySummary },
  userService: { getProfile: mocks.getProfile },
  deviceService: {
    getDevices: mocks.getDevices,
    getCurrentDevice: mocks.getCurrentDevice,
    updateDeviceName: mocks.updateDeviceName,
    revokeDevice: vi.fn(),
    revokeAllDevices: vi.fn(),
    trustDevice: mocks.trustDevice,
    untrustDevice: mocks.untrustDevice,
  },
}))

vi.mock('@/api/verificationBridge', () => ({
  isVerificationCancelledError: () => false,
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => ({
    user: {
      id: 'reader',
      username: 'reader',
      email: 'reader@example.com',
      identity_provider: 'local',
    },
  }),
}))

vi.mock('@/stores/toast', () => ({
  useToastStore: () => ({ error: mocks.toastError, success: mocks.toastSuccess }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: ref('en') }),
}))

vi.mock('@/components/profile/ProfileSubPageHeader.vue', () => ({
  default: {
    props: ['title', 'subtitle'],
    template: '<header><h1>{{ title }}</h1><slot name="actions" /></header>',
  },
}))

vi.mock('@/components/profile/ProfileSecurityCredentialsSection.vue', () => ({
  default: { props: ['profile', 'authUser'], template: '<section />' },
}))

vi.mock('@/components/profile/ProfileSecurityMfaSection.vue', () => ({
  default: { props: ['profile', 'authUser'], template: '<section />' },
}))

vi.mock('@/components/profile/ProfileSecurityTab.vue', () => ({
  default: { props: ['showHeader'], template: '<section />' },
}))

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { props: ['name', 'fallbackIcon', 'size'], template: '<span />' },
}))

vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: { props: ['variant', 'description'], emits: ['action'], template: '<div />' },
}))

import DeviceManagement from '@/components/profile/DeviceManagement.vue'
import ProfileSecurityPage from '../ProfileSecurityPage.vue'

const profile: ProfileFixture = {
  username: 'reader',
  full_name: 'Reader',
  email: 'reader@example.com',
  identity_provider: 'local',
}

const currentDevice: Device = {
  id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a002'),
  device_type: 'desktop',
  device_name: 'Original name',
  is_current: true,
  is_trusted: false,
}

describe('ProfileSecurityPage device management lifecycle', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.getProfile.mockResolvedValue(profile)
    mocks.getMySecuritySummary.mockResolvedValue({ failed_logins: 0 })
    mocks.getDevices.mockResolvedValue({ items: [currentDevice] })
  })

  async function mountDevicesPage() {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/profile/security', component: ProfileSecurityPage }],
    })
    await router.push('/profile/security#devices')
    await router.isReady()
    const wrapper = mount(ProfileSecurityPage, {
      global: { plugins: [router], mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    return wrapper
  }

  it('offers the reverse action after each confirmed trust change even if refresh fails', async () => {
    const wrapper = await mountDevicesPage()
    const devices = wrapper.getComponent(DeviceManagement)
    mocks.getDevices.mockRejectedValue(new Error('Devices unavailable'))
    mocks.trustDevice.mockResolvedValueOnce({ success: true })
    mocks.untrustDevice.mockResolvedValueOnce({ success: true })

    await devices.get('.btn-trust').trigger('click')
    await flushPromises()
    expect(mocks.trustDevice).toHaveBeenCalledExactlyOnceWith(currentDevice.id)
    expect(devices.find('.badge-trusted').exists()).toBe(true)
    expect(devices.get('.btn-trust').text()).toBe('devices.untrust')

    await devices.get('.btn-trust').trigger('click')
    await flushPromises()
    expect(mocks.untrustDevice).toHaveBeenCalledExactlyOnceWith(currentDevice.id)
    expect(mocks.trustDevice).toHaveBeenCalledOnce()
    expect(devices.find('.badge-trusted').exists()).toBe(false)
    expect(devices.get('.btn-trust').text()).toBe('devices.trust')
    expect(mocks.toastError.mock.calls).toEqual([
      ['devices.error.fetchFailed'],
      ['devices.error.fetchFailed'],
    ])
  })

  it('shows only the confirmed rename when the subsequent device refresh fails', async () => {
    const otherDevice = {
      ...currentDevice,
      id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a001'),
      is_current: false,
      device_name: 'Other device',
    }
    mocks.getDevices
      .mockResolvedValueOnce({ items: [currentDevice, otherDevice] })
      .mockRejectedValueOnce(new Error('Devices unavailable'))
    mocks.updateDeviceName.mockResolvedValueOnce({ success: true })
    const wrapper = await mountDevicesPage()
    const devices = wrapper.getComponent(DeviceManagement)

    await devices.get('.btn-edit').trigger('click')
    await devices.get('.device-name-input').setValue(' New name ')
    await devices.get('[aria-label="common.save"]').trigger('click')
    await flushPromises()

    expect(mocks.updateDeviceName).toHaveBeenCalledExactlyOnceWith(currentDevice.id, 'New name')
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('devices.error.fetchFailed')
    expect(devices.find('.device-name-input').exists()).toBe(false)
    expect(devices.get('.device-name-display h3').text()).toContain('New name')
    expect(devices.text()).toContain('Other device')
    await devices.get('.btn-edit').trigger('click')
    const input = devices.get<HTMLInputElement>('.device-name-input')
    expect(input.element.value).toBe('New name')
    expect(input.element.disabled).toBe(false)
  })

  it('keeps rename saving busy across remounts and preserves an editable draft for retry', async () => {
    const firstRename = Promise.withResolvers<{ success: boolean }>()
    mocks.updateDeviceName
      .mockReturnValueOnce(firstRename.promise)
      .mockResolvedValueOnce({ success: true })
    const wrapper = await mountDevicesPage()

    const initialDevices = wrapper.getComponent(DeviceManagement)
    const initialDeviceElement = initialDevices.element
    await initialDevices.get('.btn-edit').trigger('click')
    await initialDevices.get('.device-name-input').setValue('First name')
    await initialDevices.get('[aria-label="common.save"]').trigger('click')
    expect(mocks.updateDeviceName).toHaveBeenCalledExactlyOnceWith(currentDevice.id, 'First name')

    const refreshedProfile = Promise.withResolvers<ProfileFixture>()
    mocks.getProfile.mockReturnValueOnce(refreshedProfile.promise)
    await wrapper.get('header button').trigger('click')
    await flushPromises()

    expect(mocks.getProfile).toHaveBeenCalledTimes(2)
    expect(mocks.getDevices).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(DeviceManagement).exists()).toBe(false)

    refreshedProfile.resolve(profile)
    await flushPromises()
    const remountedDevices = wrapper.getComponent(DeviceManagement)
    expect(remountedDevices.element).not.toBe(initialDeviceElement)
    await remountedDevices.get('.btn-edit').trigger('click')
    const input = remountedDevices.get<HTMLInputElement>('.device-name-input')
    const save = remountedDevices.get<HTMLButtonElement>('[aria-label="common.save"]')

    expect(input.element.disabled).toBe(false)
    expect(save.element.disabled).toBe(true)
    expect(save.attributes('aria-busy')).toBe('true')
    await input.setValue('Second name')
    save.element.click()
    await flushPromises()
    expect(mocks.updateDeviceName).toHaveBeenCalledOnce()

    firstRename.reject(new Error('Rename unavailable'))
    await flushPromises()
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('devices.error.updateNameFailed')
    expect(input.element.disabled).toBe(false)
    expect(save.element.disabled).toBe(false)
    expect(save.attributes('aria-busy')).toBe('false')
    expect(input.element.value).toBe('Second name')

    const renamedDevices = Promise.withResolvers<DeviceListResponse>()
    mocks.getDevices.mockReturnValueOnce(renamedDevices.promise)
    await save.trigger('click')
    await flushPromises()

    expect(mocks.updateDeviceName).toHaveBeenCalledTimes(2)
    expect(mocks.updateDeviceName).toHaveBeenLastCalledWith(currentDevice.id, 'Second name')
    expect(mocks.getDevices).toHaveBeenCalledTimes(3)
    expect(input.element.disabled).toBe(false)
    expect(save.element.disabled).toBe(true)
    expect(save.attributes('aria-busy')).toBe('true')

    renamedDevices.resolve({ items: [{ ...currentDevice, device_name: 'Second name' }] })
    await flushPromises()
    expect(remountedDevices.find('.device-name-input').exists()).toBe(false)
    expect(remountedDevices.get('.device-name-display h3').text()).toContain('Second name')
    expect(mocks.toastSuccess).toHaveBeenCalledExactlyOnceWith('devices.success.nameUpdated')
  })
})
