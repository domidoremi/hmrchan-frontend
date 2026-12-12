import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useVideoGestures } from '../useVideoGestures'

type InputMode = 'pointer' | 'touch'

let wrapper: VueWrapper | undefined
let pointerEventDescriptor: PropertyDescriptor | undefined

function setup(mode: InputMode) {
  if (mode === 'touch') Reflect.deleteProperty(window, 'PointerEvent')
  const onTogglePlay = vi.fn()
  const onDoubleTap = vi.fn()
  wrapper = mount(
    defineComponent({
      setup() {
        const container = ref<HTMLElement | null>(null)
        useVideoGestures({
          containerRef: container,
          videoRef: document.createElement('video'),
          onTogglePlay,
          onDoubleTap,
        })
        return { container }
      },
      template: '<div ref="container" />',
    })
  )
  const element = wrapper.element

  function send(phase: 'start' | 'end' | 'cancel') {
    if (mode === 'pointer') {
      const eventType =
        phase === 'start' ? 'pointerdown' : `pointer${phase === 'end' ? 'up' : phase}`
      element.dispatchEvent(
        new MouseEvent(eventType, { bubbles: true, buttons: phase === 'start' ? 1 : 0 })
      )
    } else {
      const event = new Event(`touch${phase}`, { bubbles: true })
      Object.defineProperty(event, 'touches', {
        value: phase === 'start' ? [{ clientX: 20, clientY: 20 }] : [],
      })
      element.dispatchEvent(event)
    }
  }

  return { send, onTogglePlay, onDoubleTap }
}

beforeEach(() => {
  pointerEventDescriptor = Object.getOwnPropertyDescriptor(window, 'PointerEvent')
  vi.useFakeTimers({ now: 1_000 })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  if (pointerEventDescriptor) Object.defineProperty(window, 'PointerEvent', pointerEventDescriptor)
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe.each<InputMode>(['pointer', 'touch'])('%s video gestures', (mode) => {
  it('does not toggle playback when the input is cancelled', () => {
    const { send, onTogglePlay, onDoubleTap } = setup(mode)
    send('start')
    send('cancel')
    vi.advanceTimersByTime(350)

    expect(onTogglePlay).not.toHaveBeenCalled()
    expect(onDoubleTap).not.toHaveBeenCalled()
  })

  it('does not count cancelled input toward the next double tap', () => {
    const { send, onTogglePlay, onDoubleTap } = setup(mode)
    send('start')
    send('cancel')
    vi.advanceTimersByTime(100)
    send('start')
    send('end')
    vi.advanceTimersByTime(350)

    expect(onTogglePlay).toHaveBeenCalledOnce()
    expect(onDoubleTap).not.toHaveBeenCalled()
  })

  it('preserves normal single and double tap behavior', () => {
    const { send, onTogglePlay, onDoubleTap } = setup(mode)
    send('start')
    send('end')
    vi.advanceTimersByTime(350)
    expect(onTogglePlay).toHaveBeenCalledOnce()

    send('start')
    send('end')
    vi.advanceTimersByTime(100)
    send('start')
    send('end')
    vi.advanceTimersByTime(350)
    expect(onTogglePlay).toHaveBeenCalledOnce()
    expect(onDoubleTap).toHaveBeenCalledOnce()
  })
})
