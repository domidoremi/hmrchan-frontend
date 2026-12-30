import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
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

type ContactPhase = 'start' | 'move' | 'end' | 'cancel'
type Point = { x: number; y: number }

const eventTypes = {
  pointer: {
    start: 'pointerdown',
    move: 'pointermove',
    end: 'pointerup',
    cancel: 'pointercancel',
  },
  touch: {
    start: 'touchstart',
    move: 'touchmove',
    end: 'touchend',
    cancel: 'touchcancel',
  },
} as const

function mountGestureHost(input: InputMode) {
  const containerRef = ref<HTMLElement | null>(null)
  const videoRef = ref<HTMLVideoElement | null>(null)
  const surfaceVersion = ref(0)
  const callbacks = {
    onTogglePlay: vi.fn<() => void>(),
    onDoubleTap: vi.fn<() => void>(),
    onVolumeChange: vi.fn<(volume: number) => void>(),
    onBrightnessChange: vi.fn<(brightness: number) => void>(),
    onSeek: vi.fn<(time: number) => void>(),
  }
  const wrapper = mount(
    defineComponent({
      setup() {
        useVideoGestures({ containerRef, videoRef, ...callbacks })
        return () =>
          h('div', { key: surfaceVersion.value, ref: containerRef, 'data-testid': 'surface' }, [
            h('video', { ref: videoRef }),
            h('button', { type: 'button', 'data-testid': 'control' }, '播放'),
            h('div', { class: 'vp__bar' }, [h('div', { 'data-testid': 'progress' })]),
          ])
      },
    })
  )
  let video: HTMLVideoElement
  document.body.appendChild(wrapper.element)
  function prepareSurface() {
    const surface = wrapper.get<HTMLElement>('[data-testid="surface"]').element
    video = wrapper.get<HTMLVideoElement>('video').element
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 240))
    Object.defineProperty(video, 'duration', { configurable: true, value: 120 })
    video.currentTime = 30
  }
  prepareSurface()

  function send(
    phase: ContactPhase,
    point: Point = { x: 200, y: 120 },
    target: EventTarget = video
  ) {
    const active = phase === 'start' || phase === 'move'
    const type = eventTypes[input][phase]
    let event: Event
    if (input === 'pointer') {
      event = new window.PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        buttons: active ? 1 : 0,
        clientX: point.x,
        clientY: point.y,
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
      })
    } else {
      event = new Event(type, { bubbles: true, cancelable: true })
      const contact = { identifier: 1, target, clientX: point.x, clientY: point.y }
      Object.defineProperties(event, {
        touches: { value: active ? [contact] : [] },
        targetTouches: { value: active ? [contact] : [] },
        changedTouches: { value: [contact] },
      })
    }
    target.dispatchEvent(event)
  }

  let unmounted = false
  function unmount() {
    if (unmounted) return
    unmounted = true
    wrapper.unmount()
    wrapper.element.remove()
  }

  return {
    ...callbacks,
    get video() {
      return video
    },
    send,
    unmount,
    async replaceSurface() {
      surfaceVersion.value += 1
      await nextTick()
      prepareSurface()
    },
    controls: {
      button: wrapper.get('[data-testid="control"]').element,
      progress: wrapper.get('[data-testid="progress"]').element,
    },
    readAdjustments: () => ({
      volume: callbacks.onVolumeChange.mock.calls.map(([value]) => value),
      brightness: callbacks.onBrightnessChange.mock.calls.map(([value]) => value),
      seek: callbacks.onSeek.mock.calls.map(([value]) => value),
    }),
  }
}

async function withGestureHost(
  input: InputMode,
  run: (host: ReturnType<typeof mountGestureHost>) => void | Promise<void>
) {
  const pointerEventDescriptor = Object.getOwnPropertyDescriptor(window, 'PointerEvent')
  let host: ReturnType<typeof mountGestureHost> | undefined
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 7) })
  try {
    if (input === 'touch') {
      // The feature check uses in, so remove the property to enter the touch fallback.
      Reflect.deleteProperty(window, 'PointerEvent')
      expect('PointerEvent' in window).toBe(false)
    }
    host = mountGestureHost(input)
    await nextTick()
    await run(host)
  } finally {
    try {
      host?.unmount()
    } finally {
      if (pointerEventDescriptor) {
        Object.defineProperty(window, 'PointerEvent', pointerEventDescriptor)
      } else {
        Reflect.deleteProperty(window, 'PointerEvent')
      }
      vi.clearAllTimers()
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  }
}

describe.each(['pointer', 'touch'] as const)('视频手势的 %s 输入', (input) => {
  it.each([
    { button: 1, buttons: 4 },
    { button: 2, buttons: 2 },
  ])('忽略鼠标按钮 $button 且仍接受左键', async ({ button, buttons }) => {
    await withGestureHost(input, (host) => {
      const mode = input === 'pointer' ? 'pointer' : 'mouse'
      const tap = (pressedButton: number, pressedButtons: number) => {
        for (const phase of ['down', 'up']) {
          host.video.dispatchEvent(
            new MouseEvent(mode + phase, {
              bubbles: true,
              button: pressedButton,
              buttons: phase === 'down' ? pressedButtons : 0,
              clientX: 200,
              clientY: 120,
            })
          )
        }
      }
      tap(button, buttons)
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).not.toHaveBeenCalled()
      expect(host.onDoubleTap).not.toHaveBeenCalled()

      tap(0, 1)
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).toHaveBeenCalledOnce()
    })
  })

  it('第二次接触取消后再次完整点击时分别结算前后两次合法单击', async () => {
    await withGestureHost(input, (host) => {
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('end')
      vi.advanceTimersByTime(80)
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('cancel')
      vi.advanceTimersByTime(40)
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('end')
      vi.advanceTimersByTime(350)

      expect(host.onTogglePlay).toHaveBeenCalledTimes(2)
      expect(host.onDoubleTap).not.toHaveBeenCalled()
    })
  })

  it.each([
    {
      label: '水平跳转',
      start: { x: 160, y: 120 },
      move: { x: 200, y: 120 },
      later: { x: 260, y: 120 },
      adjustment: 'seek',
    },
    {
      label: '左侧亮度',
      start: { x: 80, y: 80 },
      move: { x: 80, y: 120 },
      later: { x: 80, y: 180 },
      adjustment: 'brightness',
    },
    {
      label: '右侧音量',
      start: { x: 320, y: 80 },
      move: { x: 320, y: 120 },
      later: { x: 320, y: 180 },
      adjustment: 'volume',
    },
  ] as const)('$label 拖动取消后忽略后续移动和松开', async (scenario) => {
    await withGestureHost(input, (host) => {
      host.send('start', scenario.start)
      vi.advanceTimersByTime(20)
      host.send('move', scenario.move)
      const accepted = host.readAdjustments()
      expect(accepted[scenario.adjustment]).toHaveLength(1)
      const acceptedVolume = host.video.volume

      host.send('cancel', scenario.move)
      host.send('move', scenario.later)
      host.send('end', scenario.later)
      vi.advanceTimersByTime(350)

      expect(host.readAdjustments()).toEqual(accepted)
      expect(host.video.volume).toBe(acceptedVolume)
      expect(host.onTogglePlay).not.toHaveBeenCalled()
      expect(host.onDoubleTap).not.toHaveBeenCalled()
    })
  })

  it('拖动取消后的一次完整点击不会被识别为双击', async () => {
    await withGestureHost(input, (host) => {
      host.send('start', { x: 160, y: 120 })
      vi.advanceTimersByTime(20)
      host.send('move', { x: 200, y: 120 })
      expect(host.onSeek).toHaveBeenCalledTimes(1)
      host.send('cancel', { x: 200, y: 120 })
      vi.advanceTimersByTime(40)
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('end')
      vi.advanceTimersByTime(350)

      expect(host.onTogglePlay).toHaveBeenCalledTimes(1)
      expect(host.onDoubleTap).not.toHaveBeenCalled()
      expect(host.onSeek).toHaveBeenCalledTimes(1)
    })
  })

  it('卸载后不会结算待处理的单击或响应新的手势', async () => {
    await withGestureHost(input, (host) => {
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('end')
      vi.advanceTimersByTime(100)
      host.unmount()
      vi.advanceTimersByTime(350)
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('end')
      vi.advanceTimersByTime(350)

      expect(host.onTogglePlay).not.toHaveBeenCalled()
      expect(host.onDoubleTap).not.toHaveBeenCalled()
      expect(host.readAdjustments()).toEqual({ volume: [], brightness: [], seek: [] })
    })
  })

  it('替换容器会取消旧接触且不会接受没有重新按下的移动或松开', async () => {
    await withGestureHost(input, async (host) => {
      host.send('start', { x: 160, y: 120 })
      vi.advanceTimersByTime(20)
      await host.replaceSurface()
      host.send('move', { x: 220, y: 120 })
      host.send('end', { x: 220, y: 120 })
      vi.advanceTimersByTime(350)

      expect(host.readAdjustments()).toEqual({ volume: [], brightness: [], seek: [] })
      expect(host.onTogglePlay).not.toHaveBeenCalled()
      expect(host.onDoubleTap).not.toHaveBeenCalled()
    })
  })

  it('替换容器后忽略旧节点事件且新容器的首次点击不是双击', async () => {
    await withGestureHost(input, async (host) => {
      const previousVideo = host.video
      host.send('start')
      vi.advanceTimersByTime(20)
      await host.replaceSurface()
      host.send('move', { x: 260, y: 120 }, previousVideo)
      host.send('end', undefined, previousVideo)
      host.send('cancel', undefined, previousVideo)
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('end')
      vi.advanceTimersByTime(350)

      expect(host.onTogglePlay).toHaveBeenCalledTimes(1)
      expect(host.onDoubleTap).not.toHaveBeenCalled()
      expect(host.readAdjustments()).toEqual({ volume: [], brightness: [], seek: [] })
    })
  })

  it.each(['button', 'progress'] as const)('%s 控件上的点击不会触发手势回调', async (control) => {
    await withGestureHost(input, (host) => {
      const target = host.controls[control]
      host.send('start', undefined, target)
      vi.advanceTimersByTime(20)
      host.send('end', undefined, target)
      vi.advanceTimersByTime(350)

      expect(host.onTogglePlay).not.toHaveBeenCalled()
      expect(host.onDoubleTap).not.toHaveBeenCalled()
      expect(host.readAdjustments()).toEqual({ volume: [], brightness: [], seek: [] })
    })
  })
})
