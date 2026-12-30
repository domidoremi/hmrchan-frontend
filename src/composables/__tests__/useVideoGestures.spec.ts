import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useVideoGestures } from '../useVideoGestures'

type InputMode = 'pointer' | 'touch'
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
            h('button', { type: 'button', 'data-testid': 'control' }, [
              h('span', { 'data-testid': 'button-label' }, '播放'),
              h('svg', [h('path', { 'data-testid': 'button-icon' })]),
            ]),
            h('div', { role: 'button', tabindex: 0, 'data-testid': 'backdrop' }),
            h('div', { class: 'vp__bar' }, [h('div', { 'data-testid': 'progress' })]),
          ])
      },
    })
  )
  let video: HTMLVideoElement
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
  }

  return {
    ...callbacks,
    get surface() {
      return wrapper.get('[data-testid="surface"]').element
    },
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
      buttonLabel: wrapper.get('[data-testid="button-label"]').element,
      buttonIcon: wrapper.get('[data-testid="button-icon"]').element,
      backdrop: wrapper.get('[data-testid="backdrop"]').element,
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

describe('touch 回退的兼容鼠标事件', () => {
  function sendMouseSequence(host: ReturnType<typeof mountGestureHost>, includeMove: boolean) {
    function send(type: string, clientX = 200) {
      host.video.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: type === 'mouseup' ? 0 : 1,
          clientX,
          clientY: 120,
        })
      )
    }

    send('mousedown')
    if (includeMove) send('mousemove', 260)
    send('mouseup', includeMove ? 260 : 200)
  }

  it.each([false, true])(
    '一次触摸后的兼容鼠标事件不触发全屏或拖动且只结算一次单击（move=%s）',
    async (includeMove) => {
      await withGestureHost('touch', (host) => {
        host.send('start')
        vi.advanceTimersByTime(20)
        host.send('end')
        sendMouseSequence(host, includeMove)

        expect.soft(host.onTogglePlay).not.toHaveBeenCalled()
        expect.soft(host.onDoubleTap).not.toHaveBeenCalled()
        expect.soft(host.readAdjustments()).toEqual({ volume: [], brightness: [], seek: [] })
        vi.advanceTimersByTime(350)

        expect.soft(host.onTogglePlay).toHaveBeenCalledOnce()
        expect.soft(host.onDoubleTap).not.toHaveBeenCalled()
        expect.soft(host.readAdjustments()).toEqual({ volume: [], brightness: [], seek: [] })
        vi.advanceTimersByTime(350)
        expect.soft(host.onTogglePlay).toHaveBeenCalledOnce()
      })
    }
  )

  it.each([false, true])(
    '两次真实触摸夹兼容鼠标事件仍只触发一次双击（move=%s）',
    async (includeMove) => {
      await withGestureHost('touch', (host) => {
        for (let tap = 0; tap < 2; tap++) {
          host.send('start')
          vi.advanceTimersByTime(20)
          host.send('end')
          sendMouseSequence(host, includeMove)
          if (tap === 0) vi.advanceTimersByTime(80)
        }
        vi.advanceTimersByTime(350)

        expect.soft(host.onDoubleTap).toHaveBeenCalledOnce()
        expect.soft(host.onTogglePlay).not.toHaveBeenCalled()
        expect.soft(host.readAdjustments()).toEqual({ volume: [], brightness: [], seek: [] })
      })
    }
  )

  it.each([false, true])(
    '长触摸拖动释放后的兼容鼠标事件不追加播放、全屏或跳转（move=%s）',
    async (includeMove) => {
      await withGestureHost('touch', (host) => {
        host.send('start', { x: 160, y: 120 })
        host.send('move', { x: 200, y: 120 })
        expect(host.onSeek).toHaveBeenCalledExactlyOnceWith(34.8)
        const adjustments = host.readAdjustments()
        vi.advanceTimersByTime(1200)
        host.send('end', { x: 200, y: 120 })
        sendMouseSequence(host, includeMove)
        vi.advanceTimersByTime(350)

        expect.soft(host.onTogglePlay).not.toHaveBeenCalled()
        expect.soft(host.onDoubleTap).not.toHaveBeenCalled()
        expect.soft(host.readAdjustments()).toEqual(adjustments)
      })
    }
  )

  it.each([false, true])(
    '触摸结束充分间隔后真实鼠标仍可单击或拖动（move=%s）',
    async (includeMove) => {
      await withGestureHost('touch', (host) => {
        host.send('start')
        vi.advanceTimersByTime(20)
        host.send('end')
        vi.advanceTimersByTime(2000)
        expect(host.onTogglePlay).toHaveBeenCalledOnce()

        sendMouseSequence(host, includeMove)
        vi.advanceTimersByTime(350)

        expect(host.onTogglePlay).toHaveBeenCalledTimes(includeMove ? 1 : 2)
        expect(host.onDoubleTap).not.toHaveBeenCalled()
        expect(host.readAdjustments()).toEqual({
          volume: [],
          brightness: [],
          seek: includeMove ? [37.2] : [],
        })
      })
    }
  )
})

describe.each(['pointer', 'mouse'] as const)('视频手势的 %s 鼠标按钮', (input) => {
  it.each(['leave', 'released', 'secondary'])('主键中断后不继续拖动或播放（%s）', async (cause) => {
    await withGestureHost(input === 'pointer' ? 'pointer' : 'touch', (host) => {
      function fire(phase: string, buttons: number, clientX = 160) {
        const type = input + phase
        const init = { bubbles: phase !== 'leave', buttons, clientX, clientY: 120 }
        const event =
          input === 'pointer'
            ? new PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse' })
            : new MouseEvent(type, init)
        const target = phase === 'leave' ? host.surface : host.video
        target.dispatchEvent(event)
      }

      fire('down', 1)
      if (cause === 'leave') fire('leave', 1)
      else fire('move', cause === 'released' ? 0 : 2)
      fire('move', 1, 240)
      fire('up', 0, 240)
      vi.advanceTimersByTime(350)
      expect(host.readAdjustments()).toEqual({ volume: [], brightness: [], seek: [] })
      expect(host.onTogglePlay).not.toHaveBeenCalled()

      fire('down', 1)
      fire('move', 1, 210)
      fire('up', 0, 210)
      expect(host.readAdjustments().seek).toEqual([36])
    })
  })

  it.each([
    { button: 1, buttons: 4, drag: false },
    { button: 2, buttons: 2, drag: false },
    { button: 1, buttons: 4, drag: true },
    { button: 2, buttons: 2, drag: true },
  ])('忽略辅助按钮操作并保留主键点击（button=$button, drag=$drag）', async (scenario) => {
    await withGestureHost(input === 'pointer' ? 'pointer' : 'touch', (host) => {
      function send(phase: 'down' | 'move' | 'up', button: number, buttons: number, x = 160) {
        const type = `${input}${phase}`
        const init = {
          bubbles: true,
          cancelable: true,
          button,
          buttons,
          clientX: x,
          clientY: 120,
        }
        const event =
          input === 'pointer'
            ? new PointerEvent(type, {
                ...init,
                pointerId: 1,
                pointerType: 'mouse',
                isPrimary: true,
              })
            : new MouseEvent(type, init)
        host.video.dispatchEvent(event)
      }

      send('down', scenario.button, scenario.buttons)
      if (scenario.drag) send('move', scenario.button, scenario.buttons, 220)
      send('up', scenario.button, 0)
      vi.advanceTimersByTime(350)

      expect(host.onTogglePlay).not.toHaveBeenCalled()
      expect(host.onDoubleTap).not.toHaveBeenCalled()
      expect(host.readAdjustments()).toEqual({ volume: [], brightness: [], seek: [] })

      send('down', 0, 1)
      send('up', 0, 0)
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).toHaveBeenCalledOnce()
      expect(host.onDoubleTap).not.toHaveBeenCalled()
    })
  })
})

it('鼠标移出或松开不会接管触控拖动，触点松开后的离开事件不打断双击', async () => {
  await withGestureHost('pointer', (host) => {
    host.send('start')
    for (const type of ['pointermove', 'pointerleave', 'pointerup']) {
      host.surface.dispatchEvent(new PointerEvent(type, { pointerType: 'mouse', pointerId: 2 }))
    }
    host.send('move', { x: 250, y: 120 })
    host.send('end')
    expect(host.readAdjustments().seek).toEqual([36])

    host.send('start')
    host.send('end')
    host.surface.dispatchEvent(
      new PointerEvent('pointerleave', { pointerType: 'touch', pointerId: 1 })
    )
    host.send('start')
    host.send('end')
    vi.advanceTimersByTime(350)
    expect(host.onDoubleTap).toHaveBeenCalledOnce()
    expect(host.onTogglePlay).not.toHaveBeenCalled()
  })
})

describe.each(['pointer', 'touch'] as const)('视频手势的 %s 输入', (input) => {
  it('忽略控件内部图标且不影响随后点击视频', async () => {
    await withGestureHost(input, (host) => {
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      host.controls.button.appendChild(icon)
      host.send('start', undefined, icon)
      host.send('end', undefined, icon)
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).not.toHaveBeenCalled()
      expect(host.onDoubleTap).not.toHaveBeenCalled()

      host.send('start')
      host.send('end')
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).toHaveBeenCalledOnce()
    })
  })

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

  it('第二指按到进度条或画面时取消手势，不触发播放或全屏', async () => {
    await withGestureHost(input, (host) => {
      for (const target of [host.controls.progress, host.video]) {
        host.send('start')
        const second =
          input === 'pointer'
            ? new PointerEvent('pointerdown', {
                bubbles: true,
                buttons: 1,
                pointerType: 'touch',
                pointerId: 2,
                isPrimary: false,
              })
            : new Event('touchstart', { bubbles: true })
        if (input === 'touch') Object.defineProperty(second, 'touches', { value: [{}, {}] })
        target.dispatchEvent(second)
        host.send('end')
      }
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).not.toHaveBeenCalled()
      expect(host.onDoubleTap).not.toHaveBeenCalled()

      host.send('start')
      host.send('end')
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).toHaveBeenCalledOnce()
    })
  })

  it('音量拖动以 video 当前音量为基准', async () => {
    await withGestureHost(input, (host) => {
      host.video.volume = 0.5

      host.send('start', { x: 320, y: 80 })
      host.send('move', { x: 320, y: 100 })

      expect(host.video.volume).toBeCloseTo(0.38)
      expect(host.readAdjustments().volume).toEqual([expect.closeTo(0.38)])
    })
  })

  it('页面隐藏应取消拖动并忽略返回后没有重新按下的事件', async () => {
    await withGestureHost(input, (host) => {
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
      host.send('start', { x: 160, y: 120 })
      host.send('move', { x: 200, y: 120 })
      const adjustments = host.readAdjustments()
      expect(adjustments.seek).toHaveLength(1)

      hidden.mockReturnValue(true)
      document.dispatchEvent(new Event('visibilitychange'))
      hidden.mockReturnValue(false)
      document.dispatchEvent(new Event('visibilitychange'))
      host.send('move', { x: 260, y: 120 })
      host.send('end', { x: 260, y: 120 })
      vi.advanceTimersByTime(350)
      expect(host.readAdjustments()).toEqual(adjustments)
      expect(host.onTogglePlay).not.toHaveBeenCalled()
      expect(host.onDoubleTap).not.toHaveBeenCalled()

      host.send('start')
      host.send('end')
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).toHaveBeenCalledOnce()
    })
  })

  it.each([0, 350])('页面隐藏应取消单击且在 %d 毫秒后返回时独立结算新点击', async (delay) => {
    await withGestureHost(input, (host) => {
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
      host.send('start')
      host.send('end')
      vi.advanceTimersByTime(100)

      hidden.mockReturnValue(true)
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(delay)
      expect(host.onTogglePlay).not.toHaveBeenCalled()
      hidden.mockReturnValue(false)
      document.dispatchEvent(new Event('visibilitychange'))

      host.send('start')
      host.send('end')
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).toHaveBeenCalledOnce()
      expect(host.onDoubleTap).not.toHaveBeenCalled()
    })
  })

  it('页面仍可见时的可见性事件不应中断拖动或取消完整单击', async () => {
    await withGestureHost(input, (host) => {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
      host.send('start', { x: 160, y: 120 })
      host.send('move', { x: 200, y: 120 })
      document.dispatchEvent(new Event('visibilitychange'))
      host.send('move', { x: 260, y: 120 })
      expect(host.onSeek).toHaveBeenCalledTimes(2)
      host.send('end')

      host.send('start')
      host.send('end')
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).toHaveBeenCalledOnce()
      expect(host.onDoubleTap).not.toHaveBeenCalled()
    })
  })

  it('窗口失焦应取消未完成拖动并在新的完整点击后恢复播放操作', async () => {
    await withGestureHost(input, (host) => {
      host.send('start', { x: 160, y: 120 })
      host.send('move', { x: 200, y: 120 })
      const adjustments = host.readAdjustments()
      expect(adjustments.seek).toHaveLength(1)

      window.dispatchEvent(new Event('blur'))
      host.send('move', { x: 260, y: 120 })
      host.send('end', { x: 260, y: 120 })
      vi.advanceTimersByTime(350)
      expect(host.readAdjustments()).toEqual(adjustments)
      expect(host.onTogglePlay).not.toHaveBeenCalled()
      expect(host.onDoubleTap).not.toHaveBeenCalled()

      host.send('start')
      host.send('end')
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).toHaveBeenCalledOnce()
      expect(host.onDoubleTap).not.toHaveBeenCalled()
    })
  })

  it('窗口失焦应取消待处理单击并使返回后的首次点击独立结算', async () => {
    await withGestureHost(input, (host) => {
      host.send('start')
      host.send('end')
      vi.advanceTimersByTime(100)
      window.dispatchEvent(new Event('blur'))
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).not.toHaveBeenCalled()
      expect(host.onDoubleTap).not.toHaveBeenCalled()

      host.send('start')
      host.send('end')
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).toHaveBeenCalledOnce()
      expect(host.onDoubleTap).not.toHaveBeenCalled()
    })
  })

  it('取消未完成的接触后不触发播放或全屏', async () => {
    await withGestureHost(input, (host) => {
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('cancel')
      vi.advanceTimersByTime(350)

      expect(host.onTogglePlay).not.toHaveBeenCalled()
      expect(host.onDoubleTap).not.toHaveBeenCalled()
      expect(host.readAdjustments()).toEqual({ volume: [], brightness: [], seek: [] })
    })
  })

  it('取消后的一次完整点击只切换一次播放', async () => {
    await withGestureHost(input, (host) => {
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('cancel')
      vi.advanceTimersByTime(40)
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('end')
      vi.advanceTimersByTime(350)

      expect(host.onTogglePlay).toHaveBeenCalledTimes(1)
      expect(host.onDoubleTap).not.toHaveBeenCalled()
    })
  })

  it('第二次接触取消时保留首次合法单击且不触发全屏', async () => {
    await withGestureHost(input, (host) => {
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('end')
      vi.advanceTimersByTime(80)
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('cancel')
      vi.advanceTimersByTime(350)

      expect(host.onDoubleTap).not.toHaveBeenCalled()
      expect(host.onTogglePlay).toHaveBeenCalledTimes(1)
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

  it('一次完整点击在等待后只切换一次播放', async () => {
    await withGestureHost(input, (host) => {
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('end')
      expect(host.onTogglePlay).not.toHaveBeenCalled()
      expect(host.onDoubleTap).not.toHaveBeenCalled()
      vi.advanceTimersByTime(350)

      expect(host.onTogglePlay).toHaveBeenCalledTimes(1)
      expect(host.onDoubleTap).not.toHaveBeenCalled()
      vi.advanceTimersByTime(350)
      expect(host.onTogglePlay).toHaveBeenCalledTimes(1)
    })
  })

  it('两次完整快速点击只触发一次全屏且不延迟切换播放', async () => {
    await withGestureHost(input, (host) => {
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('end')
      vi.advanceTimersByTime(80)
      host.send('start')
      vi.advanceTimersByTime(20)
      host.send('end')

      expect(host.onDoubleTap).toHaveBeenCalledTimes(1)
      expect(host.onTogglePlay).not.toHaveBeenCalled()
      vi.advanceTimersByTime(350)
      expect(host.onDoubleTap).toHaveBeenCalledTimes(1)
      expect(host.onTogglePlay).not.toHaveBeenCalled()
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

  it.each(['button', 'buttonLabel', 'buttonIcon', 'backdrop', 'progress'] as const)(
    '%s 控件上的点击不会触发手势回调',
    async (control) => {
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
    }
  )

  it('媒体时长尚未读取时不会提交无效跳转时间', async () => {
    await withGestureHost(input, (host) => {
      Object.defineProperty(host.video, 'duration', { configurable: true, value: Number.NaN })
      host.send('start', { x: 160, y: 120 })
      host.send('move', { x: 200, y: 120 })

      expect(host.onSeek).not.toHaveBeenCalled()

      Object.defineProperty(host.video, 'duration', { configurable: true, value: 120 })
      host.send('move', { x: 210, y: 120 })

      expect(host.onSeek).toHaveBeenCalledTimes(1)
      expect(host.onSeek).toHaveBeenCalledWith(31.2)
    })
  })
})
