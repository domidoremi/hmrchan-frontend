import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Device, DeviceListResponse, deviceService } from '@/api/deviceService'
import { useFocusTrap } from '@/composables/useFocusTrap'
import { assertUuidV7String } from '@/types/publicId'
import DeviceManagement from '../DeviceManagement.vue'

const deviceMocks = vi.hoisted(() => ({
  getDevices: vi.fn<typeof deviceService.getDevices>(),
  getCurrentDevice: vi.fn<typeof deviceService.getCurrentDevice>(),
  updateDeviceName: vi.fn<typeof deviceService.updateDeviceName>(),
  error: vi.fn(),
  success: vi.fn(),
}))

vi.mock('@/api', () => ({
  deviceService: {
    getDevices: deviceMocks.getDevices,
    getCurrentDevice: deviceMocks.getCurrentDevice,
    updateDeviceName: deviceMocks.updateDeviceName,
  },
}))

vi.mock('@/stores/toast', () => ({
  useToastStore: () => ({ error: deviceMocks.error, success: deviceMocks.success }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('@/api/verificationBridge', () => ({
  isVerificationCancelledError: () => false,
}))

vi.mock('@/utils/deviceHelpers', () => ({
  getDeviceIcon: () => null,
  formatRelativeTime: () => '',
}))

const currentDevice: Device = {
  id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a001'),
  device_name: 'Work Mac',
  device_type: 'desktop',
  is_current: true,
  is_trusted: false,
}
const otherDevice: Device = {
  id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a002'),
  device_name: 'Phone',
  device_type: 'mobile',
  is_current: false,
  is_trusted: false,
}
const devices = [currentDevice, otherDevice]

describe('DeviceManagement keyboard focus', () => {
  let wrapper: VueWrapper<InstanceType<typeof DeviceManagement>>
  let outsideButton: HTMLButtonElement
  let mountTarget: HTMLDivElement
  let trapWrapper: VueWrapper | undefined

  beforeEach(async () => {
    vi.resetAllMocks()
    deviceMocks.getDevices.mockResolvedValue({ items: devices })
    deviceMocks.updateDeviceName.mockResolvedValue({ success: true })
    outsideButton = document.createElement('button')
    outsideButton.textContent = 'Outside the device list'
    mountTarget = document.createElement('div')
    document.body.append(outsideButton, mountTarget)
    wrapper = mount(DeviceManagement, {
      attachTo: mountTarget,
      global: { stubs: { AnimatedIcon: true, StateIndicator: true } },
    })
    await flushPromises()
  })

  afterEach(() => {
    if (wrapper.exists()) wrapper.unmount()
    trapWrapper?.unmount()
    trapWrapper = undefined
    outsideButton.remove()
    mountTarget.remove()
    vi.restoreAllMocks()
  })

  function getCard(index: number) {
    const card = wrapper.findAll('.device-card')[index]
    if (!card) throw new Error(`Expected device card ${index}`)
    return card
  }

  async function openEditor(index = 0) {
    const editButton = getCard(index).get<HTMLButtonElement>('.btn-edit')
    editButton.element.focus()
    await editButton.trigger('click')
    return wrapper.get<HTMLInputElement>('.device-name-input')
  }

  it.each([0, 1])('focuses the name input when editing device %i', async (index) => {
    const input = await openEditor(index)

    expect(document.activeElement).toBe(input.element)
  })

  it('keeps the editor, focus and pending save through a UUID case change', async () => {
    const write = Promise.withResolvers<{ success: boolean }>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(write.promise)
    const input = await openEditor()
    await input.setValue('First edit')
    await input.trigger('keydown', { key: 'Enter' })
    await input.setValue('New draft')
    const refreshed = { ...currentDevice, id: assertUuidV7String(currentDevice.id.toUpperCase()) }
    await wrapper.setProps({ sessions: [refreshed, otherDevice] })

    expect(wrapper.get('.device-name-input').element).toBe(input.element)
    expect(document.activeElement).toBe(input.element)
    expect(wrapper.get('button[aria-label="common.save"]').attributes('aria-busy')).toBe('true')
    await input.trigger('keydown', { key: 'Enter' })
    expect(deviceMocks.updateDeviceName).toHaveBeenCalledExactlyOnceWith(
      currentDevice.id,
      'First edit'
    )
    write.resolve({ success: true })
    await flushPromises()

    expect(input.element.value).toBe('New draft')
    expect(document.activeElement).toBe(input.element)
    expect(wrapper.get('button[aria-label="common.save"]').attributes('aria-busy')).toBe('false')
    await input.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(document.activeElement).toBe(getCard(0).get('.btn-edit').element)
  })

  it.each([
    { action: 'cancel', index: 1 },
    { action: 'Escape', index: 0 },
  ])('returns focus to the same device after $action', async ({ action, index }) => {
    const input = await openEditor(index)
    input.element.focus()

    if (action === 'cancel') {
      const cancelButton = wrapper.get<HTMLButtonElement>('button[aria-label="common.cancel"]')
      cancelButton.element.focus()
      await cancelButton.trigger('click')
    } else {
      await input.trigger('keydown', { key: 'Escape' })
    }
    await flushPromises()

    expect(wrapper.find('.device-name-input').exists()).toBe(false)
    expect(document.activeElement).toBe(getCard(index).get('.btn-edit').element)
  })

  it('keeps focus outside the editor when cancelling without owning focus', async () => {
    await openEditor()
    outsideButton.focus()

    await wrapper.get('button[aria-label="common.cancel"]').trigger('click')
    await flushPromises()

    expect(document.activeElement).toBe(outsideButton)
  })

  it.each(['start', 'cancel'])(
    'does not override focus moved before the %s render',
    async (action) => {
      if (action === 'start') {
        getCard(0).get<HTMLButtonElement>('.btn-edit').element.click()
      } else {
        const input = await openEditor()
        input.element.focus()
        wrapper.get<HTMLButtonElement>('button[aria-label="common.cancel"]').element.click()
      }
      outsideButton.focus()
      await flushPromises()

      expect(document.activeElement).toBe(outsideButton)
    }
  )

  it.each(['Enter', 'save button', 'blurred save button'])(
    'returns focus after saving via %s refreshes and reorders the list',
    async (saveWith) => {
      const rename = Promise.withResolvers<{ success: boolean }>()
      const refresh = Promise.withResolvers<DeviceListResponse>()
      deviceMocks.updateDeviceName.mockReturnValueOnce(rename.promise)
      deviceMocks.getDevices.mockReturnValueOnce(refresh.promise)
      const input = await openEditor(1)
      await input.setValue('Renamed phone')
      input.element.focus()

      if (saveWith === 'Enter') {
        await input.trigger('keydown', { key: 'Enter' })
      } else {
        const saveButton = wrapper.get<HTMLButtonElement>('button[aria-label="common.save"]')
        saveButton.element.focus()
        await saveButton.trigger('click')
      }
      await flushPromises()

      const saveButton = wrapper.get<HTMLButtonElement>('button[aria-label="common.save"]')
      expect(saveButton.element.disabled).toBe(true)
      expect(saveButton.attributes('aria-busy')).toBe('true')
      if (saveWith === 'blurred save button') saveButton.element.blur()
      // Browsers may release focus when the save button becomes disabled.
      const pendingFocusTargets =
        saveWith === 'Enter'
          ? [input.element]
          : saveWith === 'blurred save button'
            ? [document.body]
            : [saveButton.element, document.body]
      expect(pendingFocusTargets).toContain(document.activeElement)

      rename.resolve({ success: true })
      await flushPromises()

      expect(deviceMocks.updateDeviceName).toHaveBeenCalledWith(otherDevice.id, 'Renamed phone')
      expect(deviceMocks.getDevices).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.device-name-input').element).toBe(input.element)
      expect(wrapper.find('.device-loading').exists()).toBe(false)
      expect(saveButton.element.disabled).toBe(true)
      expect(saveButton.attributes('aria-busy')).toBe('true')
      expect(pendingFocusTargets).toContain(document.activeElement)

      refresh.resolve({ items: [{ ...otherDevice, device_name: 'Renamed phone' }, currentDevice] })
      await flushPromises()

      expect(wrapper.find('.device-name-input').exists()).toBe(false)
      expect(getCard(0).text()).toContain('Renamed phone')
      expect(document.activeElement).toBe(getCard(0).get('.btn-edit').element)
    }
  )

  it.each(['outside control', 'body'])(
    'keeps focus on %s after it moves during refresh',
    async (target) => {
      const refresh = Promise.withResolvers<DeviceListResponse>()
      deviceMocks.getDevices.mockReturnValueOnce(refresh.promise)
      const input = await openEditor()
      await input.setValue('New name')
      input.element.focus()
      await input.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(wrapper.find('.device-loading').exists()).toBe(false)

      outsideButton.focus()
      if (target === 'body') outsideButton.blur()
      refresh.resolve({ items: devices })
      await flushPromises()

      expect(wrapper.find('.device-name-input').exists()).toBe(false)
      expect(document.activeElement).toBe(target === 'body' ? document.body : outsideButton)
    }
  )

  it('does not claim focus from a different device action during refresh', async () => {
    const rename = Promise.withResolvers<{ success: boolean }>()
    const refresh = Promise.withResolvers<DeviceListResponse>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(rename.promise)
    deviceMocks.getDevices.mockReturnValueOnce(refresh.promise)
    const input = await openEditor()
    input.element.focus()
    await input.trigger('keydown', { key: 'Enter' })
    const trustButton = wrapper.get<HTMLButtonElement>('.btn-trust')
    trustButton.element.focus()

    rename.resolve({ success: true })
    await flushPromises()
    expect(wrapper.find('.device-loading').exists()).toBe(false)
    expect(document.activeElement).toBe(trustButton.element)
    refresh.resolve({ items: devices })
    await flushPromises()

    expect(document.activeElement).toBe(trustButton.element)
  })

  it('does not reclaim focus after the input is explicitly blurred while saving', async () => {
    const rename = Promise.withResolvers<{ success: boolean }>()
    const refresh = Promise.withResolvers<DeviceListResponse>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(rename.promise)
    deviceMocks.getDevices.mockReturnValueOnce(refresh.promise)
    const input = await openEditor()
    input.element.focus()
    await input.trigger('keydown', { key: 'Enter' })
    input.element.blur()

    rename.resolve({ success: true })
    await flushPromises()
    refresh.resolve({ items: devices })
    await flushPromises()

    expect(document.activeElement).toBe(document.body)
  })

  it.each(['display', 'hidden', 'inert', 'visibility'])(
    'does not focus a saved device inside a panel hidden by %s',
    async (hiddenBy) => {
      const refresh = Promise.withResolvers<DeviceListResponse>()
      deviceMocks.getDevices.mockReturnValueOnce(refresh.promise)
      const input = await openEditor()
      input.element.focus()
      await input.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      const panel = wrapper.element.parentElement
      if (!panel) throw new Error('Expected a connected device panel')
      if (hiddenBy === 'display') panel.style.display = 'none'
      else if (hiddenBy === 'visibility') panel.style.visibility = 'hidden'
      else panel.setAttribute(hiddenBy, '')
      const focus = vi.spyOn(HTMLElement.prototype, 'focus')

      refresh.resolve({ items: devices })
      await flushPromises()

      expect(wrapper.find('.device-name-input').exists()).toBe(false)
      expect(focus).not.toHaveBeenCalled()
    }
  )

  it('does not move focus out of a trap opened during refresh', async () => {
    const refresh = Promise.withResolvers<DeviceListResponse>()
    deviceMocks.getDevices.mockReturnValueOnce(refresh.promise)
    const input = await openEditor()
    input.element.focus()
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    trapWrapper = mount(
      defineComponent({
        setup() {
          const container = ref<HTMLElement | null>(null)
          useFocusTrap(container, true, { autoFocus: false, restoreFocus: false })
          return { container }
        },
        template: '<div ref="container" tabindex="-1"><button>Modal action</button></div>',
      }),
      { attachTo: mountTarget }
    )
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')

    refresh.resolve({ items: devices })
    await flushPromises()

    expect(wrapper.find('.device-name-input').exists()).toBe(false)
    expect(focus).not.toHaveBeenCalled()
  })

  it.each(['validation', 'request'])(
    'keeps the draft and input focus after a %s failure',
    async (failure) => {
      if (failure === 'request') {
        deviceMocks.updateDeviceName.mockRejectedValueOnce(new Error('Rename unavailable'))
      }
      const input = await openEditor()
      const draft = failure === 'validation' ? ' ' : 'New name'
      await input.setValue(draft)
      input.element.focus()

      await input.trigger('keydown', { key: 'Enter' })
      await flushPromises()

      expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe(draft)
      expect(deviceMocks.getDevices).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(input.element)
    }
  )

  it.each([0, 1])(
    'does not move focus from a newer editor on device %i when an old save finishes',
    async (nextIndex) => {
      await wrapper.setProps({ sessions: devices })
      const rename = Promise.withResolvers<{ success: boolean }>()
      deviceMocks.updateDeviceName.mockReturnValueOnce(rename.promise)
      const input = await openEditor()
      input.element.focus()
      await input.trigger('keydown', { key: 'Enter' })
      await wrapper.get('button[aria-label="common.cancel"]').trigger('click')
      const nextInput = await openEditor(nextIndex)
      await nextInput.setValue('Newer draft')
      nextInput.element.focus()

      rename.resolve({ success: true })
      await flushPromises()

      expect(deviceMocks.getDevices).toHaveBeenCalledTimes(2)
      expect(wrapper.get<HTMLInputElement>('.device-name-input').element.value).toBe('Newer draft')
      expect(document.activeElement).toBe(nextInput.element)
    }
  )

  it.each(['success', 'failure'])(
    'preserves another device editor throughout an earlier rename refresh (%s)',
    async (outcome) => {
      const rename = Promise.withResolvers<{ success: boolean }>()
      const refresh = Promise.withResolvers<DeviceListResponse>()
      deviceMocks.updateDeviceName.mockReturnValueOnce(rename.promise)
      deviceMocks.getDevices.mockReturnValueOnce(refresh.promise)
      const input = await openEditor()
      await input.setValue('Renamed Mac')
      await input.trigger('keydown', { key: 'Enter' })
      await wrapper.get('button[aria-label="common.cancel"]').trigger('click')
      const nextInput = await openEditor(1)
      const draft = 'New phone draft'
      await nextInput.setValue(draft)
      nextInput.element.focus()
      expect(deviceMocks.getDevices).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(nextInput.element)

      rename.resolve({ success: true })
      await flushPromises()

      expect(deviceMocks.updateDeviceName).toHaveBeenCalledExactlyOnceWith(
        currentDevice.id,
        'Renamed Mac'
      )
      expect(deviceMocks.getDevices).toHaveBeenCalledTimes(2)
      const deviceRoot: Element = wrapper.element
      const pendingInput = deviceRoot.querySelector<HTMLInputElement>('.device-name-input')
      expect.soft(pendingInput).toBe(nextInput.element)
      expect.soft(pendingInput?.value).toBe(draft)
      expect.soft(document.activeElement).toBe(nextInput.element)

      if (outcome === 'success') {
        refresh.resolve({ items: [otherDevice, { ...currentDevice, device_name: 'Renamed Mac' }] })
      } else {
        refresh.reject(new Error('Device refresh unavailable'))
      }
      await flushPromises()

      expect(wrapper.find('state-indicator-stub').exists()).toBe(outcome === 'failure')
      const refreshedInput = deviceRoot.querySelector<HTMLInputElement>('.device-name-input')
      expect.soft(refreshedInput).toBe(nextInput.element)
      expect.soft(refreshedInput?.value).toBe(draft)
      expect.soft(document.activeElement).toBe(nextInput.element)
    }
  )

  it('does not focus an editor superseded before its input renders', async () => {
    getCard(0).get<HTMLButtonElement>('.btn-edit').element.click()
    getCard(1).get<HTMLButtonElement>('.btn-edit').element.click()
    await flushPromises()

    const input = wrapper.get<HTMLInputElement>('.device-name-input')
    expect(input.element.value).toBe(otherDevice.device_name)
    expect(document.activeElement).toBe(input.element)
  })

  it('does not focus a pending input after unmount', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    getCard(0).get<HTMLButtonElement>('.btn-edit').element.click()
    wrapper.unmount()
    await flushPromises()

    expect(focus).not.toHaveBeenCalled()
  })

  it('does not move focus after unmounting during a save', async () => {
    const rename = Promise.withResolvers<{ success: boolean }>()
    deviceMocks.updateDeviceName.mockReturnValueOnce(rename.promise)
    const input = await openEditor()
    input.element.focus()
    await input.trigger('keydown', { key: 'Enter' })
    wrapper.unmount()
    outsideButton.focus()

    rename.resolve({ success: true })
    await flushPromises()

    expect(deviceMocks.getDevices).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(outsideButton)
  })
})
