import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { userService } from '@/api/userService'
import type { auditService } from '@/api/auditService'
import type { Device, deviceService } from '@/api/deviceService'
import { assertUuidV7String } from '@/types/publicId'
import DeviceManagement from '@/components/profile/DeviceManagement.vue'
import ProfileSecurityPage from '@/views/ProfileSecurityPage.vue'

const mocks = vi.hoisted(() => ({
  profile: vi.fn<typeof userService.getProfile>(),
  summary: vi.fn<typeof auditService.getMySecuritySummary>(),
  devices: vi.fn<typeof deviceService.getDevices>(),
  currentDevice: vi.fn<typeof deviceService.getCurrentDevice>(),
  rename: vi.fn<typeof deviceService.updateDeviceName>(),
  trust: vi.fn<typeof deviceService.trustDevice>(),
  untrust: vi.fn<typeof deviceService.untrustDevice>(),
  revoke: vi.fn<typeof deviceService.revokeDevice>(),
  revokeAll: vi.fn<typeof deviceService.revokeAllDevices>(),
  toast: { error: vi.fn(), success: vi.fn() },
  router: { push: vi.fn(), replace: vi.fn() },
}))
const auth = reactive({
  user: { id: 'device-concurrency-user', identity_provider: 'local' },
  isLoggingOut: false,
})
const locale = ref('en')

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale }),
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ hash: '#devices', meta: {} }),
  useRouter: () => mocks.router,
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => auth,
  useToastStore: () => mocks.toast,
}))
vi.mock('@/stores/toast', () => ({ useToastStore: () => mocks.toast }))
vi.mock('@/api', () => ({
  ApiError: class MockApiError extends Error {},
  userService: { getProfile: mocks.profile },
  auditService: { getMySecuritySummary: mocks.summary },
  deviceService: {
    getDevices: mocks.devices,
    getCurrentDevice: mocks.currentDevice,
    updateDeviceName: mocks.rename,
    trustDevice: mocks.trust,
    untrustDevice: mocks.untrust,
    revokeDevice: mocks.revoke,
    revokeAllDevices: mocks.revokeAll,
  },
}))
vi.mock('@/api/verificationBridge', () => ({
  isVerificationCancelledError: () => false,
}))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span aria-hidden="true" />' },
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
  default: { template: '<section />' },
}))
vi.mock('@/components/profile/ProfileSecurityTab.vue', () => ({
  default: { props: ['showHeader'], template: '<section />' },
}))

const profile: Awaited<ReturnType<typeof userService.getProfile>> = {
  id: auth.user.id,
  username: 'concurrency-reader',
  email: 'reader@example.invalid',
  bio: '',
  avatar_url: '',
  created_at: '2026-04-01T00:00:00Z',
  updated_at: '2026-04-01T00:00:00Z',
  identity_provider: 'local',
}
const currentDevice: Device = {
  id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a001'),
  device_name: 'Current browser',
  device_type: 'desktop',
  is_current: true,
  is_trusted: false,
}
const otherDevice: Device = {
  id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a002'),
  device_name: 'Other browser',
  device_type: 'desktop',
  is_current: false,
  is_trusted: false,
}
const operations = [
  { kind: 'rename', device: otherDevice, request: mocks.rename, success: 'nameUpdated' },
  { kind: 'trust', device: currentDevice, request: mocks.trust, success: 'trusted' },
  { kind: 'revoke', device: otherDevice, request: mocks.revoke, success: 'revoked' },
] as const
type Operation = (typeof operations)[number]

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mocks.profile.mockResolvedValue({ ...profile })
  mocks.summary.mockResolvedValue({
    total_logins: 1,
    failed_logins: 0,
    password_changes: 0,
    new_devices: 0,
    security_events: 0,
  })
  mocks.devices.mockImplementation(async () => ({
    items: [{ ...currentDevice }, { ...otherDevice }],
  }))
  mocks.rename.mockResolvedValue({ success: true })
  mocks.trust.mockResolvedValue({ success: true })
  mocks.untrust.mockResolvedValue({ success: true })
  mocks.revoke.mockResolvedValue(undefined)
})
afterEach(() => {
  vi.restoreAllMocks()
})

function mountPage() {
  return mount(ProfileSecurityPage, {
    global: { mocks: { $t: (key: string) => key } },
  })
}

async function submitDeviceAction(
  wrapper: ReturnType<typeof mountPage>,
  operation: Operation,
  name = 'First name'
) {
  const card = wrapper.get(`[data-session-id="${operation.device.id}" i]`)
  if (operation.kind === 'rename') {
    if (card.find('.btn-edit').exists()) await card.get('.btn-edit').trigger('click')
    await card.get('.device-name-input').setValue(name)
    await card.get('button[aria-label="common.save"]').trigger('click')
  } else {
    await card.get(`.btn-${operation.kind}`).trigger('click')
  }
  await flushPromises()
}

describe('Security-page device writes across profile refresh', () => {
  const current = { ...currentDevice, id: assertUuidV7String(currentDevice.id.toUpperCase()) }
  const alias = { ...otherDevice, id: currentDevice.id }

  it.each([
    { source: 'current lookup', items: [alias] },
    { source: 'current first', items: [current, alias] },
    { source: 'current last', items: [alias, current] },
  ])('never offers to revoke a UUID alias of this device ($source)', async ({ items, source }) => {
    mocks.devices.mockResolvedValue({ items })
    mocks.currentDevice.mockResolvedValue(current)
    const wrapper = mountPage()
    await flushPromises()

    expect(mocks.currentDevice).toHaveBeenCalledTimes(source === 'current lookup' ? 1 : 0)
    expect(wrapper.findAll('.device-card')).toHaveLength(1)
    expect(wrapper.get('.device-card.is-current').text()).toContain(current.device_name)
    expect(wrapper.find('.btn-revoke').exists()).toBe(false)
    expect(
      wrapper.get<HTMLButtonElement>('#devices .security-section-actions button').element.disabled
    ).toBe(true)
    await wrapper.get('.btn-trust').trigger('click')
    expect(mocks.trust).toHaveBeenCalledExactlyOnceWith(current.id)
    await flushPromises()
  })

  const refreshes = operations.flatMap((operation) => [
    { ...operation, spelling: 'same' },
    { ...operation, spelling: 'uppercase' },
  ])

  it.each(refreshes)(
    'keeps a pending $kind exclusive across child remounts ($spelling ID)',
    async (operation) => {
      const pendingWrite = Promise.withResolvers<{ success: boolean }>()
      if (operation.kind === 'rename') mocks.rename.mockReturnValueOnce(pendingWrite.promise)
      else if (operation.kind === 'trust') mocks.trust.mockReturnValueOnce(pendingWrite.promise)
      else
        mocks.revoke.mockImplementationOnce(async () => {
          await pendingWrite.promise
        })

      const wrapper = mountPage()
      await flushPromises()
      expect(mocks.profile).toHaveBeenCalledTimes(1)
      expect(mocks.devices).toHaveBeenCalledTimes(1)
      const firstEditor = wrapper.getComponent(DeviceManagement).element
      await submitDeviceAction(wrapper, operation)
      expect(operation.request).toHaveBeenCalledTimes(1)

      const pendingProfile = Promise.withResolvers<typeof profile>()
      mocks.profile.mockReturnValueOnce(pendingProfile.promise)
      if (operation.spelling === 'uppercase') {
        mocks.devices.mockResolvedValue({
          items: [
            current,
            {
              ...otherDevice,
              id: assertUuidV7String(otherDevice.id.toUpperCase()),
            },
          ],
        })
      }
      await wrapper.get('header button').trigger('click')
      await flushPromises()
      expect(wrapper.findComponent(DeviceManagement).exists()).toBe(false)
      expect(wrapper.find('.security-command--loading').exists()).toBe(true)
      expect(mocks.profile).toHaveBeenCalledTimes(2)
      expect(mocks.devices).toHaveBeenCalledTimes(2)
      expect(mocks.toast.success).not.toHaveBeenCalled()

      pendingProfile.resolve({ ...profile })
      await flushPromises()
      expect(wrapper.getComponent(DeviceManagement).element).not.toBe(firstEditor)
      await submitDeviceAction(wrapper, operation, 'Newer name')
      expect(operation.request).toHaveBeenCalledTimes(1)
      expect(mocks.devices).toHaveBeenCalledTimes(2)
      expect(mocks.toast.success).not.toHaveBeenCalled()
      expect(mocks.toast.error).not.toHaveBeenCalled()
      expect(window.confirm).toHaveBeenCalledTimes(operation.kind === 'revoke' ? 1 : 0)

      pendingWrite.resolve({ success: true })
      await flushPromises()
      expect(mocks.devices).toHaveBeenCalledTimes(3)
      expect(mocks.toast.success).toHaveBeenCalledExactlyOnceWith(
        `devices.success.${operation.success}`
      )
      await submitDeviceAction(wrapper, operation, 'Newer name')
      expect(operation.request).toHaveBeenCalledTimes(2)
      expect(operation.request.mock.calls[1]?.[0]).toBe(
        operation.spelling === 'uppercase' ? operation.device.id.toUpperCase() : operation.device.id
      )
      expect(mocks.devices).toHaveBeenCalledTimes(4)
      expect(mocks.toast.success).toHaveBeenCalledTimes(2)
      expect(mocks.toast.error).not.toHaveBeenCalled()
      expect(mocks.router.push).not.toHaveBeenCalled()
      expect(mocks.router.replace).not.toHaveBeenCalled()
    }
  )
})
