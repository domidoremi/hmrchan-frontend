import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { defineComponent, h, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useToastStore } from '@/stores/toast'

vi.mock('@/stores', async () => ({
  useToastStore: (await import('@/stores/toast')).useToastStore,
  useThemeStore: () => ({ resolvedTheme: ref('light') }),
  useSettingsStore: () => ({
    settings: ref({ appearancePreset: 'apple-native' }),
    motionMode: ref('full'),
  }),
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
import Dialog from '../Dialog.vue'
import ConfirmDialog from '../ConfirmDialog.vue'
import ToastContainer from '../ToastContainer.vue'

const frames = new Map<number, FrameRequestCallback>()
let frameId = 0
let wrapper: VueWrapper | undefined
let pinia: ReturnType<typeof createPinia>
let store: ReturnType<typeof useToastStore>

async function settle() {
  await nextTick()
  await nextTick()
  for (const [id, callback] of [...frames]) {
    if (frames.delete(id)) callback(0)
  }
  await nextTick()
}

function find<T extends HTMLElement = HTMLButtonElement>(selector: string): T {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error('Missing ' + selector)
  return element
}

function press(key: string, shiftKey = false) {
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })
  document.activeElement?.dispatchEvent(event)
  return event
}

async function setup({ initiallyOpen = true, withAction = false, withConfirmation = false } = {}) {
  const open = ref(initiallyOpen)
  const upperOpen = ref(false)
  const renderDialog = (name: string, active: typeof open) => {
    const props = {
      isOpen: active.value,
      title: name,
      'onUpdate:isOpen': (value: boolean) => {
        active.value = value
      },
    }
    if (withConfirmation && name === 'lower')
      return h(ConfirmDialog, { ...props, message: 'Delete this item?' })
    return h(Dialog, props, { default: () => h('button', { id: name + '-confirm' }, 'Confirm') })
  }
  wrapper = mount(
    defineComponent({
      setup: () => () => [
        renderDialog('lower', open),
        h('button', { id: 'background' }, 'Background action'),
        renderDialog('upper', upperOpen),
        h(ToastContainer),
      ],
    }),
    {
      attachTo: document.body,
      global: {
        plugins: [pinia],
        stubs: { transition: true, AnimatedIcon: { template: '<span />' } },
      },
    }
  )
  await settle()
  store.error(
    'Account deletion failed',
    0,
    withAction ? { action: { label: 'Retry', onClick: vi.fn() } } : undefined
  )
  await settle()
  return { open, upperOpen }
}

beforeEach(() => {
  pinia = createPinia()
  store = useToastStore(pinia)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback)
    return frameId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.isConnected ? this.parentElement : null
  })
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (
    this: HTMLElement
  ) {
    return (this.isConnected ? [new DOMRect(0, 0, 80, 44)] : []) as unknown as DOMRectList
  })
})

afterEach(async () => {
  wrapper?.unmount()
  wrapper = undefined
  await settle()
  disposePinia(pinia)
  frames.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe('toast keyboard access while a Dialog is open', () => {
  it.each([
    ['#lower-confirm', false, '.toast-card__collapse'],
    ['.toast-card__collapse', true, '#lower-confirm'],
    ['.toast-card__close', false, '.ui-dialog__close'],
    ['.ui-dialog__close', true, '.toast-card__close'],
  ] as const)('moves from %s with reverse=%s to %s', async (from, reverse, to) => {
    await setup()
    find(from).focus()
    const event = press('Tab', reverse)
    await settle()
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(find(to))
    expect(find('.toast-viewport').parentElement).toBe(document.body)
  })

  it('traverses both ranges in both directions without visiting the background', async () => {
    await setup({ withAction: true })
    const order = [
      '.ui-dialog__close',
      '#lower-confirm',
      '.toast-card__action',
      '.toast-card__collapse',
      '.toast-card__close',
    ]
    find(order[0]!).focus()
    for (const reverse of [false, true]) {
      let index = 0
      for (let step = 0; step < order.length; step++) {
        expect(press('Tab', reverse).defaultPrevented).toBe(true)
        index = (index + (reverse ? -1 : 1) + order.length) % order.length
        await settle()
        expect(document.activeElement).toBe(find(order[index]!))
      }
    }
    find('#background').focus()
    await settle()
    expect(document.activeElement).toBe(find('.ui-dialog__close'))
  })

  it('dismisses only the toast on Escape and restores the modal control', async () => {
    const state = await setup()
    find('#lower-confirm').focus()
    find('.toast-card__collapse').focus()
    press('Escape')
    await settle()
    expect(store.toasts).toHaveLength(0)
    expect(state.open.value).toBe(true)
    expect(document.activeElement).toBe(find('#lower-confirm'))

    store.error('Another failure')
    await settle()
    find('#lower-confirm').focus()
    press('Escape')
    await settle()
    expect(state.open.value).toBe(false)
    expect(store.toasts).toHaveLength(1)
  })

  it('includes an existing toast when a modal opens later', async () => {
    const state = await setup({ initiallyOpen: false })
    state.open.value = true
    await settle()
    find('#lower-confirm').focus()
    press('Tab')
    await settle()
    expect(document.activeElement).toBe(find('.toast-card__collapse'))
  })

  it('belongs to the upper modal and returns to the lower one after it closes', async () => {
    const state = await setup()
    find('#lower-confirm').focus()
    state.upperOpen.value = true
    await settle()
    find('#upper-confirm').focus()
    press('Tab')
    await settle()
    expect(document.activeElement).toBe(find('.toast-card__collapse'))
    press('Escape')
    await settle()
    expect(state.upperOpen.value).toBe(true)
    expect(document.activeElement).toBe(find('#upper-confirm'))

    store.error('Still available')
    await settle()
    find('#upper-confirm').focus()
    press('Escape')
    await settle()
    expect(state.upperOpen.value).toBe(false)
    expect(state.open.value).toBe(true)
    find('#lower-confirm').focus()
    press('Tab')
    await settle()
    expect(document.activeElement).toBe(find('.toast-card__collapse'))
  })

  it.each(['removed', 'disabled', 'another modal'] as const)(
    'falls back to the current modal when the return control is %s',
    async (change) => {
      const state = await setup()
      const previous = find('#lower-confirm')
      previous.focus()
      find('.toast-card__collapse').focus()
      if (change === 'removed') previous.remove()
      else if (change === 'disabled') previous.disabled = true
      else {
        state.upperOpen.value = true
        await nextTick()
        await nextTick()
      }
      const current =
        change === 'another modal'
          ? find('#upper-confirm').closest<HTMLElement>('.ui-dialog')!
          : find<HTMLElement>('.ui-dialog')
      press('Escape')
      expect(document.activeElement).toBe(current.querySelector('.ui-dialog__close'))
      await settle()
      expect(store.toasts).toHaveLength(0)
      expect(current.contains(document.activeElement)).toBe(true)
      expect(document.activeElement).not.toBe(previous)
    }
  )

  it.each(['removed', 'disabled'] as const)(
    'restores the first ConfirmDialog control synchronously when its return target is %s',
    async (change) => {
      const state = await setup({ withConfirmation: true })
      const previous = find('.confirm-dialog__btn:last-child')
      const fallback = find('.confirm-dialog__btn:first-child')
      previous.focus()
      find('.toast-card__close').focus()
      if (change === 'removed') previous.remove()
      else previous.disabled = true

      press('Escape')

      expect(document.activeElement).toBe(fallback)
      expect(find('.toast-card__close').isConnected).toBe(true)
      expect(state.open.value).toBe(true)
      await settle()
      expect(store.toasts).toHaveLength(0)
      expect(document.activeElement).toBe(fallback)
    }
  )

  it('leaves a toast owned by another native dialog outside the background trap', async () => {
    await setup()
    const native = document.createElement('dialog')
    native.open = true
    document.body.append(native)
    native.dispatchEvent(new Event('toggle'))
    await settle()
    find('#lower-confirm').focus()
    press('Tab')
    await settle()
    expect(document.activeElement).toBe(find('.ui-dialog__close'))
    expect(native.querySelector('.toast-viewport')).not.toBeNull()
    find('.toast-card__close').focus()
    await settle()
    expect(document.activeElement).toBe(find('.toast-card__close'))
  })
})
