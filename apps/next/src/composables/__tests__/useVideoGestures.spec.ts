import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useVideoGestures } from '../useVideoGestures'

type InputMode = 'pointer' | 'touch'

let wrapper: VueWrapper | undefined
let pointerEventDescriptor: PropertyDescriptor | undefined

function setup(mode: InputMode) {
  if (mode === 'touch') Reflect.deleteProperty(window, 'PointerEvent')
  const onTogglePlay = vi.fn()
  const onDoubleTap = vi.fn()
  const video = document.createElement('video')
  const onSeek = vi.fn<(time: number) => void>()
  const containerVersion = ref(0)
  const touches = new Map<number, { identifier: number; clientX: number; clientY: number }>()
  let gestures!: ReturnType<typeof useVideoGestures>
  wrapper = mount(
    defineComponent({
      setup() {
        const container = ref<HTMLElement | null>(null)
        gestures = useVideoGestures({
          containerRef: container,
          videoRef: video,
          onSeek,
          onTogglePlay,
          onDoubleTap,
        })
        return { container, containerVersion }
      },
      template: '<div :key="containerVersion" ref="container" />',
    })
  )
  document.body.appendChild(wrapper.element)

  function send(
    phase: 'start' | 'move' | 'end' | 'cancel',
    clientX = 20,
    clientY = 20,
    pointerId = 1,
    target: Element = wrapper!.element
  ) {
    const element = target
    if (mode === 'pointer') {
      const eventType = `pointer${phase === 'start' ? 'down' : phase === 'end' ? 'up' : phase}`
      const event = new MouseEvent(eventType, {
        bubbles: true,
        buttons: phase === 'start' || phase === 'move' ? 1 : 0,
        clientX,
        clientY,
      })
      Object.defineProperty(event, 'pointerId', { value: pointerId })
      element.dispatchEvent(event)
    } else {
      const event = new Event(`touch${phase}`, { bubbles: true })
      const point = { identifier: pointerId, clientX, clientY }
      if (phase === 'start' || phase === 'move') touches.set(pointerId, point)
      else touches.delete(pointerId)
      Object.assign(event, { touches: [...touches.values()].reverse(), changedTouches: [point] })
      element.dispatchEvent(event)
    }
  }

  async function replaceContainer() {
    containerVersion.value++
    await nextTick()
  }

  return { send, onTogglePlay, onDoubleTap, gestures, replaceContainer, video, onSeek }
}

beforeEach(() => {
  pointerEventDescriptor = Object.getOwnPropertyDescriptor(window, 'PointerEvent')
  vi.useFakeTimers({ now: 1_000 })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper?.element.remove()
  wrapper = undefined
  if (pointerEventDescriptor) Object.defineProperty(window, 'PointerEvent', pointerEventDescriptor)
  vi.clearAllTimers()
  vi.useRealTimers()
})

it('accepts a new touch after a fallback mouse press ends outside the video', () => {
  const { send, onTogglePlay } = setup('touch')
  const surface = wrapper!.element
  document.body.appendChild(surface)
  surface.dispatchEvent(new MouseEvent('mousedown', { buttons: 1, bubbles: true }))
  document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  vi.advanceTimersByTime(350)
  expect(onTogglePlay).not.toHaveBeenCalled()

  send('start')
  send('end')
  vi.advanceTimersByTime(350)
  expect(onTogglePlay).toHaveBeenCalledOnce()
})

function sendMouseTap(surface: Element, clientX = 20, clientY = 20) {
  const init = { bubbles: true, clientX, clientY }
  surface.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }))
  surface.dispatchEvent(new MouseEvent('mouseup', init))
}

it.each([0, 320])('ignores compatibility mouse events %i ms after a touch tap', (delay) => {
  const { send, onTogglePlay, onDoubleTap } = setup('touch')
  const surface = document.body.appendChild(wrapper!.element)
  send('start')
  send('end')
  vi.advanceTimersByTime(delay)
  sendMouseTap(surface)
  vi.advanceTimersByTime(350)

  expect(onDoubleTap).not.toHaveBeenCalled()
  expect(onTogglePlay).toHaveBeenCalledOnce()
})

it.each([
  { x: 120, delay: 320 },
  { x: 20, delay: 700 },
])('accepts a separate mouse click at $x after $delay ms', ({ x, delay }) => {
  const { send, onTogglePlay } = setup('touch')
  const surface = document.body.appendChild(wrapper!.element)
  send('start')
  send('end')
  vi.advanceTimersByTime(delay)
  sendMouseTap(surface, x)
  vi.advanceTimersByTime(350)

  expect(onTogglePlay).toHaveBeenCalledTimes(2)
})

it('preserves fallback mouse double clicks', () => {
  const { onTogglePlay, onDoubleTap } = setup('touch')
  const surface = document.body.appendChild(wrapper!.element)
  sendMouseTap(surface)
  vi.advanceTimersByTime(100)
  sendMouseTap(surface)
  vi.advanceTimersByTime(350)

  expect(onDoubleTap).toHaveBeenCalledOnce()
  expect(onTogglePlay).not.toHaveBeenCalled()
})

describe.each<InputMode>(['pointer', 'touch'])('%s video gestures', (mode) => {
  it.each(['svg', 'span'] as const)('ignores a %s nested inside an interactive button', (tag) => {
    const { send, onTogglePlay, onDoubleTap } = setup(mode)
    const button = document.createElement('button')
    const icon =
      tag === 'svg'
        ? document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        : document.createElement('span')
    button.appendChild(icon)
    wrapper!.element.appendChild(button)
    send('start', 20, 20, 1, icon)
    send('end', 20, 20, 1, icon)
    vi.advanceTimersByTime(350)
    expect(onTogglePlay).not.toHaveBeenCalled()
    expect(onDoubleTap).not.toHaveBeenCalled()

    send('start')
    send('end')
    vi.advanceTimersByTime(350)
    expect(onTogglePlay).toHaveBeenCalledOnce()
  })

  it.each(['blur', 'hidden'] as const)(
    'cancels pending taps and active contact when the page becomes %s',
    (reason) => {
      const { send, onTogglePlay, onDoubleTap } = setup(mode)
      send('start')
      send('end')
      send('start')
      if (reason === 'blur') window.dispatchEvent(new Event('blur'))
      else {
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
        try {
          document.dispatchEvent(new Event('visibilitychange'))
        } finally {
          hidden.mockRestore()
        }
      }
      send('move', 120, 20)
      send('end')
      vi.advanceTimersByTime(350)
      expect(onTogglePlay).not.toHaveBeenCalled()
      expect(onDoubleTap).not.toHaveBeenCalled()

      send('start')
      send('end')
      vi.advanceTimersByTime(350)
      expect(onTogglePlay).toHaveBeenCalledOnce()
    }
  )

  it('ignores a secondary mouse button without turning it into a tap', () => {
    const { send, onTogglePlay } = setup(mode)
    const start = new MouseEvent(mode === 'pointer' ? 'pointerdown' : 'mousedown', {
      bubbles: true,
      button: 2,
      buttons: 2,
    })
    if (mode === 'pointer') Object.defineProperty(start, 'pointerId', { value: 1 })
    wrapper!.element.dispatchEvent(start)
    if (mode === 'pointer') send('end')
    else wrapper!.element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 2 }))
    vi.advanceTimersByTime(350)
    expect(onTogglePlay).not.toHaveBeenCalled()
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    'does not seek from an invalid current time %s',
    (currentTime) => {
      const { send, video, onSeek, onTogglePlay } = setup(mode)
      Object.defineProperties(video, {
        duration: { configurable: true, value: 120 },
        currentTime: { configurable: true, value: currentTime },
      })
      send('start', 20, 20)
      send('move', 120, 20)
      send('end')
      vi.advanceTimersByTime(350)
      expect(onSeek).not.toHaveBeenCalled()
      expect(onTogglePlay).not.toHaveBeenCalled()
    }
  )

  it.each([Number.NaN, 0, Number.POSITIVE_INFINITY])(
    'ignores horizontal swipes for duration %s without treating them as taps',
    (duration) => {
      const { send, gestures, video, onSeek, onTogglePlay } = setup(mode)
      Object.defineProperty(video, 'duration', { value: duration })
      send('start', 20, 20)
      send('move', 120, 20)
      send('end')
      expect(onSeek).not.toHaveBeenCalled()
      expect(gestures.showSeekIndicator.value).toBe(false)
      vi.advanceTimersByTime(350)
      expect(onTogglePlay).not.toHaveBeenCalled()
    }
  )

  it('shows the actual seek distance at the end and ignores movement beyond it', () => {
    const { send, gestures, video, onSeek } = setup(mode)
    Object.defineProperty(video, 'duration', { value: 100 })
    video.currentTime = 98
    send('start', 20, 20)
    send('move', 120, 20)
    expect(onSeek).toHaveBeenCalledExactlyOnceWith(100)
    expect(gestures.indicatorValue.value).toBe(2)
    video.currentTime = 100
    send('move', 170, 20)
    expect(onSeek).toHaveBeenCalledOnce()
    send('move', 145, 20)
    expect(onSeek).toHaveBeenLastCalledWith(97)
    expect(gestures.seekDirection.value).toBe('backward')
    send('end')
  })

  it('ignores movement from a secondary pointer while preserving the active tap', () => {
    const { send, onTogglePlay } = setup(mode)
    send('start', 20, 20, 1)
    send('start', 20, 20, 2)
    send('move', 60, 90, 2)
    send('end', 20, 20, 1)
    send('end', 60, 90, 2)
    vi.advanceTimersByTime(350)

    expect(onTogglePlay).toHaveBeenCalledOnce()
  })

  it('does not let a secondary pointer replace or cancel the active input', () => {
    const { send, onTogglePlay } = setup(mode)
    send('start', 20, 20, 1)
    send('start', 20, 20, 2)
    send('cancel', 20, 20, 2)
    send('end', 20, 20, 1)
    vi.advanceTimersByTime(350)

    expect(onTogglePlay).toHaveBeenCalledOnce()
  })

  it.each(['end', 'cancel'] as const)(
    'keeps a drag active after a secondary input receives %s',
    (phase) => {
      const { send, onTogglePlay, onDoubleTap, video, onSeek } = setup(mode)
      Object.defineProperty(video, 'duration', { value: 100 })
      send('start', 20, 20, 0)
      send('move', 120, 20, 0)
      expect(onSeek).toHaveBeenCalledExactlyOnceWith(12)
      video.currentTime = 12
      send('start', 240, 20, 2)
      send('move', 170, 20, 0)
      expect(onSeek).toHaveBeenLastCalledWith(18)
      video.currentTime = 18
      send(phase, 240, 20, 2)
      vi.advanceTimersByTime(350)
      expect(onTogglePlay).not.toHaveBeenCalled()
      send('move', 220, 20, 0)
      expect(onSeek).toHaveBeenLastCalledWith(24)
      send('end', 220, 20, 0)
      vi.advanceTimersByTime(350)
      expect(onTogglePlay).not.toHaveBeenCalled()
      expect(onDoubleTap).not.toHaveBeenCalled()
    }
  )

  it.skipIf(mode !== 'pointer')(
    'clears an active gesture when the pointer is released outside the container',
    () => {
      const { send, onTogglePlay } = setup(mode)
      send('start', 20, 20, 1)
      send('end', 20, 20, 1, document.body)
      vi.advanceTimersByTime(350)

      expect(onTogglePlay).not.toHaveBeenCalled()

      send('start', 20, 20, 2)
      send('end', 20, 20, 2)
      vi.advanceTimersByTime(350)

      expect(onTogglePlay).toHaveBeenCalledOnce()
    }
  )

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

  it('waits for the second completed tap before invoking the double tap callback', () => {
    const { send, onTogglePlay, onDoubleTap } = setup(mode)
    send('start')
    send('end')
    vi.advanceTimersByTime(100)
    send('start')

    expect(onDoubleTap).not.toHaveBeenCalled()

    send('end')
    expect(onDoubleTap).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(350)
    expect(onTogglePlay).not.toHaveBeenCalled()
  })

  it('preserves the first completed tap when the second input is cancelled', () => {
    const { send, onTogglePlay, onDoubleTap } = setup(mode)
    send('start')
    send('end')
    vi.advanceTimersByTime(100)
    send('start')
    send('cancel')
    vi.advanceTimersByTime(350)

    expect(onTogglePlay).toHaveBeenCalledOnce()
    expect(onDoubleTap).not.toHaveBeenCalled()
  })

  it('preserves the first completed tap when the second input becomes a drag', () => {
    const { send, onTogglePlay, onDoubleTap } = setup(mode)
    send('start')
    send('end')
    vi.advanceTimersByTime(100)
    send('start')
    send('move', 20, 50)
    send('end')
    vi.advanceTimersByTime(350)

    expect(onTogglePlay).toHaveBeenCalledOnce()
    expect(onDoubleTap).not.toHaveBeenCalled()
  })

  it('does not count a drag toward the next double tap', () => {
    const { send, onTogglePlay, onDoubleTap } = setup(mode)
    send('start')
    send('move', 20, 50)
    send('end')
    vi.advanceTimersByTime(100)
    send('start')
    send('end')
    vi.advanceTimersByTime(350)

    expect(onTogglePlay).toHaveBeenCalledOnce()
    expect(onDoubleTap).not.toHaveBeenCalled()
  })

  it('treats a second tap completed after the double tap window as another single tap', () => {
    const { send, onTogglePlay, onDoubleTap } = setup(mode)
    send('start')
    send('end')
    vi.advanceTimersByTime(100)
    send('start')
    vi.advanceTimersByTime(250)

    expect(onTogglePlay).toHaveBeenCalledOnce()
    expect(onDoubleTap).not.toHaveBeenCalled()

    send('end')
    vi.advanceTimersByTime(350)
    expect(onTogglePlay).toHaveBeenCalledTimes(2)
    expect(onDoubleTap).not.toHaveBeenCalled()
  })

  it('does not complete an old gesture on a replacement container', async () => {
    const { send, onTogglePlay, onDoubleTap, replaceContainer } = setup(mode)
    send('start')
    await replaceContainer()
    send('end')
    vi.advanceTimersByTime(350)

    expect(onTogglePlay).not.toHaveBeenCalled()
    expect(onDoubleTap).not.toHaveBeenCalled()
  })

  it('starts a fresh tap sequence when the container changes', async () => {
    const { send, onTogglePlay, onDoubleTap, replaceContainer } = setup(mode)
    send('start')
    send('end')
    await replaceContainer()
    vi.advanceTimersByTime(100)
    send('start')
    send('end')
    vi.advanceTimersByTime(350)

    expect(onTogglePlay).toHaveBeenCalledOnce()
    expect(onDoubleTap).not.toHaveBeenCalled()
  })

  it('hides transient indicators when their container is replaced', async () => {
    const { gestures, replaceContainer } = setup(mode)
    gestures.triggerVolumeIndicator(50)
    expect(gestures.showVolumeIndicator.value).toBe(true)

    await replaceContainer()
    vi.advanceTimersByTime(1_100)

    expect(gestures.showVolumeIndicator.value).toBe(false)
    expect(gestures.showBrightnessIndicator.value).toBe(false)
    expect(gestures.showSeekIndicator.value).toBe(false)
  })

  it('cancels a pending playback toggle when unmounted', () => {
    const { send, onTogglePlay, onDoubleTap } = setup(mode)
    send('start')
    send('end')
    wrapper!.unmount()
    wrapper = undefined
    vi.advanceTimersByTime(350)

    expect(onTogglePlay).not.toHaveBeenCalled()
    expect(onDoubleTap).not.toHaveBeenCalled()
  })
})
