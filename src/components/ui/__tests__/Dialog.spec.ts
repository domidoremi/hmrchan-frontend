import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref, type Component } from 'vue'
import { createI18n } from 'vue-i18n'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'
import Dialog from '../Dialog.vue'
import ConfirmDialog from '../ConfirmDialog.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      common: {
        close: 'Close',
        confirm: 'Confirm',
        cancel: 'Cancel',
      },
    },
  },
})

function createWrapper(props: Record<string, unknown>) {
  return mount(Dialog, {
    attachTo: document.body,
    props,
    global: {
      plugins: [i18n],
      stubs: {
        teleport: true,
        transition: false,
        AnimatedIcon: {
          template: '<span aria-hidden="true" />',
        },
      },
    },
  })
}

async function flushAnimationFrame() {
  await vi.runAllTimersAsync()
}

async function startDismissGesture(wrapper: ReturnType<typeof createWrapper>) {
  const dialog = wrapper.get<HTMLElement>('.ui-dialog')
  await dialog.trigger('touchstart', { touches: [{ clientX: 50, clientY: 50 }] })
  await dialog.trigger('touchmove', { touches: [{ clientX: 50, clientY: 70 }] })
  await dialog.trigger('touchmove', { touches: [{ clientX: 50, clientY: 200 }] })
  return dialog
}

describe('Dialog', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      return window.setTimeout(() => cb(performance.now()), 16)
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      clearTimeout(id)
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('discards a cancelled dismiss gesture and accepts a new one', async () => {
    const wrapper = createWrapper({ isOpen: true, title: 'Dialog title' })

    try {
      const dialog = await startDismissGesture(wrapper)
      expect(dialog.element.style.transform).toBe('translateY(150px)')

      await dialog.trigger('touchcancel')

      expect(dialog.element.style.transform).toBe('')
      expect(wrapper.get<HTMLElement>('.ui-dialog-overlay').element.style.backgroundColor).toBe('')
      expect(wrapper.emitted('close')).toBeUndefined()

      await dialog.trigger('touchmove', { touches: [{ clientX: 50, clientY: 300 }] })
      await dialog.trigger('touchend')
      expect(dialog.element.style.transform).toBe('')
      expect(wrapper.emitted('close')).toBeUndefined()

      await startDismissGesture(wrapper)
      await dialog.trigger('touchend')
      expect(wrapper.emitted('close')).toHaveLength(1)
      expect(wrapper.emitted('update:isOpen')).toEqual([[false]])
      expect(dialog.element.style.transform).toBe('')
    } finally {
      wrapper.unmount()
    }
  })

  it('clears an interrupted dismiss gesture when closed and reopened', async () => {
    const wrapper = createWrapper({ isOpen: true, title: 'Dialog title' })

    try {
      const dialog = await startDismissGesture(wrapper)
      expect(dialog.element.style.transform).toBe('translateY(150px)')

      await wrapper.setProps({ isOpen: false })
      await wrapper.setProps({ isOpen: true })

      const reopened = wrapper.get<HTMLElement>('.ui-dialog')
      expect(reopened.element.style.transform).toBe('')
      expect(wrapper.get<HTMLElement>('.ui-dialog-overlay').element.style.backgroundColor).toBe('')
      await reopened.trigger('touchmove', { touches: [{ clientX: 50, clientY: 300 }] })
      await reopened.trigger('touchend')
      expect(reopened.element.style.transform).toBe('')
      expect(wrapper.emitted('close')).toBeUndefined()

      await startDismissGesture(wrapper)
      await reopened.trigger('touchend')
      expect(wrapper.emitted('close')).toHaveLength(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('renders description-only header when close button is hidden', async () => {
    const wrapper = createWrapper({
      isOpen: true,
      description: 'Dialog description',
      showClose: false,
    })

    await flushAnimationFrame()

    expect(wrapper.find('.ui-dialog__header').exists()).toBe(true)
    expect(wrapper.find('.ui-dialog__description').text()).toBe('Dialog description')
    expect(wrapper.find('.ui-dialog').attributes('aria-labelledby')).toBeUndefined()
    expect(wrapper.find('.ui-dialog').attributes('aria-describedby')).toContain('description')

    wrapper.unmount()
  })

  it('activates focus trap for initially open dialogs and closes on Escape', async () => {
    const wrapper = createWrapper({
      isOpen: true,
      title: 'Dialog title',
      closeOnEscape: true,
      showClose: false,
    })

    await flushAnimationFrame()

    const dialog = wrapper.find('.ui-dialog')
    expect(dialog.exists()).toBe(true)
    expect(document.activeElement).toBe(dialog.element)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    expect(wrapper.emitted('close')).toBeTruthy()
    expect(wrapper.emitted('update:isOpen')?.[0]).toEqual([false])

    wrapper.unmount()
  })

  it.each(['cancel', 'backdrop', 'escape'] as const)(
    'allows %s while confirmation is disabled and restores confirmation when enabled',
    async (method) => {
      const wrapper = mount(ConfirmDialog, {
        attachTo: document.body,
        props: { isOpen: true, message: 'Delete comment?', confirmDisabled: true },
        global: {
          plugins: [i18n],
          stubs: {
            teleport: true,
            transition: true,
            AnimatedIcon: { template: '<span aria-hidden="true" />' },
          },
        },
      })

      try {
        await flushAnimationFrame()
        const cancel = wrapper.get<HTMLButtonElement>('.confirm-dialog__btn:first-child')
        const confirm = wrapper.get<HTMLButtonElement>('.confirm-dialog__btn:last-child')
        expect(cancel.element.disabled).toBe(false)
        expect(confirm.element.disabled).toBe(true)
        await confirm.trigger('click')
        expect(wrapper.emitted('confirm')).toBeUndefined()
        expect(wrapper.emitted('update:isOpen')).toBeUndefined()

        if (method === 'cancel') await cancel.trigger('click')
        else if (method === 'backdrop')
          await wrapper.get('.confirm-dialog-overlay').trigger('click')
        else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        expect(wrapper.emitted('cancel')).toHaveLength(1)
        expect(wrapper.emitted('update:isOpen')).toEqual([[false]])

        await wrapper.setProps({ confirmDisabled: false })
        const enabledConfirm = wrapper.get<HTMLButtonElement>('.confirm-dialog__btn:last-child')
        expect(enabledConfirm.element.disabled).toBe(false)
        await enabledConfirm.trigger('click')
        expect(wrapper.emitted('confirm')).toHaveLength(1)
        expect(wrapper.emitted('update:isOpen')).toEqual([[false], [false]])
      } finally {
        wrapper.unmount()
        await flushAnimationFrame()
      }
    }
  )

  it.each<{
    name: string
    component: Component
    props: Record<string, unknown>
    selector: string
  }>([
    {
      name: 'Dialog',
      component: Dialog,
      props: { title: 'Report comment', showClose: false },
      selector: '.ui-dialog-overlay',
    },
    {
      name: 'ConfirmDialog while loading',
      component: ConfirmDialog,
      props: { message: 'Delete comment?', loading: true },
      selector: '.confirm-dialog-overlay',
    },
  ])(
    'closes $name on deactivation and preserves another scroll lock',
    async ({ component, props, selector }) => {
      const active = ref(true)
      const open = ref(true)
      const updateOpen = vi.fn((value: boolean) => {
        open.value = value
      })
      const cachedPage = defineComponent({
        setup: () => () =>
          h(component, { ...props, isOpen: open.value, 'onUpdate:isOpen': updateOpen }),
      })
      const host = defineComponent({
        setup: () => () =>
          h(KeepAlive, null, { default: () => (active.value ? h(cachedPage) : null) }),
      })
      const originalBodyPosition = document.body.style.position
      const originalHtmlOverflow = document.documentElement.style.overflow
      lockBodyScroll()
      let ownsExternalLock = true
      const wrapper = mount(host, {
        attachTo: document.body,
        global: {
          plugins: [i18n],
          stubs: {
            transition: true,
            AnimatedIcon: { template: '<span aria-hidden="true" />' },
          },
        },
      })

      try {
        await nextTick()
        await flushAnimationFrame()
        expect(document.body.querySelector(selector)).not.toBeNull()
        const tabWhileOpen = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true })
        document.dispatchEvent(tabWhileOpen)
        expect(tabWhileOpen.defaultPrevented).toBe(true)

        active.value = false
        await nextTick()
        await flushAnimationFrame()

        expect(open.value).toBe(false)
        expect(updateOpen).toHaveBeenCalledExactlyOnceWith(false)
        expect(document.body.querySelector(selector)).toBeNull()
        expect(document.body.style.position).toBe('fixed')
        expect(document.documentElement.style.overflow).toBe('hidden')
        const escapeWhileInactive = new KeyboardEvent('keydown', {
          key: 'Escape',
          cancelable: true,
        })
        document.dispatchEvent(escapeWhileInactive)
        expect(escapeWhileInactive.defaultPrevented).toBe(false)
        const tabWhileInactive = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true })
        document.dispatchEvent(tabWhileInactive)
        expect(tabWhileInactive.defaultPrevented).toBe(false)

        active.value = true
        await nextTick()
        await flushAnimationFrame()
        expect(document.body.querySelector(selector)).toBeNull()

        open.value = true
        await nextTick()
        await flushAnimationFrame()
        expect(document.body.querySelector(selector)).not.toBeNull()
      } finally {
        wrapper.unmount()
        await flushAnimationFrame()
        try {
          expect(document.body.style.position).toBe('fixed')
          unlockBodyScroll()
          ownsExternalLock = false
          expect(document.body.style.position).toBe(originalBodyPosition)
          expect(document.documentElement.style.overflow).toBe(originalHtmlOverflow)
        } finally {
          if (ownsExternalLock) unlockBodyScroll()
        }
      }
    }
  )
})
