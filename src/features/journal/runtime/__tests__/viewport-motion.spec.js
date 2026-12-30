import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMotionPreference } from '../motion.js'
import { installViewportMotion } from '../viewport-motion.js'
import { createResizeObserver } from '@/utils/modernAPIs'

vi.mock('@/utils/modernAPIs', () => ({
  createResizeObserver: vi.fn(),
}))

let lifetime, callbacks, height, sceneBox, viewport, progress, top, order, afterLayout, disconnect
beforeEach(() => {
  document.body.innerHTML =
    '<div class="reading-progress"></div><button class="back-to-top" hidden></button><section data-depth-scene></section>'
  lifetime = new AbortController()
  viewport = null
  callbacks = []
  order = []
  disconnect = vi.fn()
  vi.mocked(createResizeObserver).mockImplementation((callback) => {
    afterLayout = callback
    return { observe: vi.fn(), disconnect }
  })
  vi.stubGlobal('scrollY', 0)
  vi.stubGlobal('innerHeight', 800)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  height = vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockImplementation(() => {
    order.push('height')
    return 2800
  })
  sceneBox = vi
    .spyOn(document.querySelector('[data-depth-scene]'), 'getBoundingClientRect')
    .mockImplementation(() => {
      order.push('scene')
      return { top: 100, bottom: 500, height: 400 }
    })
  progress = document.querySelector('.reading-progress')
  top = document.querySelector('.back-to-top')
  const setProgress = progress.style.setProperty.bind(progress.style)
  vi.spyOn(progress.style, 'setProperty').mockImplementation((...args) => {
    order.push('write')
    return setProgress(...args)
  })
})
afterEach(() => {
  lifetime.abort()
  viewport?.dispose()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  delete document.body.dataset.motion
  delete document.body.dataset.motionPreference
})
const flush = () => {
  for (const callback of callbacks.splice(0)) callback()
}
const installMotion = ({ stored = 'full', systemReduced = false } = {}) => {
  const media = new EventTarget()
  media.matches = systemReduced
  vi.stubGlobal('matchMedia', () => media)
  const read = vi.fn().mockReturnValue(stored)
  let motion
  const preference = createMotionPreference({
    read,
    save: vi.fn(),
    changed: (value) => {
      motion = value
    },
    signal: lifetime.signal,
  })
  viewport = installViewportMotion({
    listen: (target, name, callback, options) =>
      target.addEventListener(name, callback, { ...options, signal: lifetime.signal }),
    frame: (callback) => callbacks.push(callback),
    fullMotion: () => motion === 'full',
  })
  return { preference, media, read }
}

describe('journal scroll geometry', () => {
  beforeEach(() => {
    installMotion()
  })
  it('does not force initial layout when content is added at the top', () => {
    viewport.refresh()
    viewport.refresh()
    flush()
    expect(callbacks).toHaveLength(0)
    expect(height).not.toHaveBeenCalled()
    expect(sceneBox).not.toHaveBeenCalled()
    expect(top.hidden).toBe(true)
    viewport.dispose()
    expect(disconnect).toHaveBeenCalledOnce()
  })
  it('updates restored scroll positions with all reads before writes', () => {
    vi.stubGlobal('scrollY', 1000)
    afterLayout()
    viewport.refresh()
    flush()
    expect(progress.style.getPropertyValue('--progress')).toBe('0.5')
    expect(top.hidden).toBe(false)
    expect(order).toEqual(['height', 'scene', 'write'])
    expect(
      document.querySelector('[data-depth-scene]').style.getPropertyValue('--scroll-depth')
    ).not.toBe('')
  })
  it('coalesces scroll events and resets the top without measuring layout', () => {
    viewport.refresh()
    vi.stubGlobal('scrollY', 1000)
    for (let i = 0; i < 3; i++) window.dispatchEvent(new Event('scroll'))
    expect(callbacks).toHaveLength(1)
    flush()
    expect(height).toHaveBeenCalledTimes(1)
    vi.stubGlobal('scrollY', 0)
    window.dispatchEvent(new Event('scroll'))
    flush()
    expect(height).toHaveBeenCalledTimes(1)
    expect(sceneBox).toHaveBeenCalledTimes(1)
    expect(progress.style.getPropertyValue('--progress')).toBe('0')
    expect(top.hidden).toBe(true)
  })
  it('does not schedule hidden pages and catches up when visible', () => {
    vi.stubGlobal('scrollY', 1000)
    vi.mocked(Object.getOwnPropertyDescriptor(document, 'hidden').get).mockReturnValue(true)
    viewport.refresh()
    expect(callbacks).toHaveLength(0)
    vi.mocked(Object.getOwnPropertyDescriptor(document, 'hidden').get).mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    flush()
    expect(progress.style.getPropertyValue('--progress')).toBe('0.5')
  })
})

describe('journal pointer motion preferences', () => {
  const initial = {
    '--tilt-x': '-2.25deg',
    '--tilt-y': '2.75deg',
    '--light-x': '75%',
    '--light-y': '75%',
    '--magnet-x': '3px',
    '--magnet-y': '2px',
  }
  const resumed = {
    '--tilt-x': '2.25deg',
    '--tilt-y': '-2.75deg',
    '--light-x': '25%',
    '--light-y': '25%',
    '--magnet-x': '-3px',
    '--magnet-y': '-2px',
  }
  const cleared = Object.fromEntries(Object.keys(initial).map((property) => [property, '']))
  const createTarget = () => {
    const target = document.createElement('button')
    target.setAttribute('data-tilt', '')
    target.setAttribute('data-magnet', '')
    document.body.append(target)
    const bounds = vi
      .spyOn(target, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(100, 100, 200, 100))
    const move = (clientX, clientY) =>
      target.dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX, clientY })
      )
    const styles = () =>
      Object.fromEntries(
        Object.keys(initial).map((property) => [property, target.style.getPropertyValue(property)])
      )
    return { move, styles, bounds }
  }
  it.each([
    {
      source: 'motion request',
      stored: 'full',
      reduce: () =>
        document.dispatchEvent(new CustomEvent('journalmotionrequest', { detail: 'reduced' })),
    },
    {
      source: 'automatic system preference',
      stored: 'auto',
      reduce: ({ media }) => {
        media.matches = true
        media.dispatchEvent(new Event('change'))
      },
    },
    {
      source: 'saved preference from another tab',
      stored: 'full',
      reduce: ({ read }) => {
        read.mockReturnValue('reduced')
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: 'momichan-journal:presentation-motion',
            newValue: 'reduced',
          })
        )
      },
    },
  ])(
    'clears pointer styles immediately through $source and resumes only after fresh input',
    ({ stored, reduce }) => {
      const state = installMotion({ stored })
      const { move, styles } = createTarget()
      move(250, 175)
      expect(callbacks).toHaveLength(2)
      flush()
      expect(styles()).toEqual(initial)

      move(150, 125)
      expect(callbacks).toHaveLength(2)
      reduce(state)
      expect(document.body.dataset.motion).toBe('reduced')
      expect(styles()).toEqual(cleared)
      flush()
      expect(styles()).toEqual(cleared)
      move(250, 175)
      expect(callbacks).toHaveLength(0)
      expect(styles()).toEqual(cleared)

      state.preference.set('full')
      expect(document.body.dataset.motion).toBe('full')
      expect(styles()).toEqual(cleared)
      flush()
      expect(styles()).toEqual(cleared)
      move(150, 125)
      expect(callbacks).toHaveLength(2)
      flush()
      expect(styles()).toEqual(resumed)
    }
  )
  it.each([
    { stored: 'reduced', systemReduced: false },
    { stored: 'auto', systemReduced: true },
  ])(
    'ignores initial pointer input with stored $stored and systemReduced=$systemReduced',
    ({ stored, systemReduced }) => {
      const { preference, read } = installMotion({ stored, systemReduced })
      const { move, styles, bounds } = createTarget()
      expect(read).toHaveBeenCalledWith('presentation-motion', 'full')
      expect(preference.get()).toBe('reduced')
      expect(document.body.dataset.motion).toBe('reduced')
      move(250, 175)
      expect(callbacks).toHaveLength(0)
      flush()
      expect(styles()).toEqual(cleared)
      expect(bounds).not.toHaveBeenCalled()
    }
  )
  it('does not revive queued pointer frames when full motion is restored before they run', () => {
    const { preference } = installMotion()
    const { move, styles } = createTarget()
    move(250, 175)
    flush()
    expect(styles()).toEqual(initial)
    move(150, 125)
    expect(callbacks).toHaveLength(2)
    preference.set('reduced')
    expect(styles()).toEqual(cleared)
    preference.set('full')
    expect(document.body.dataset.motion).toBe('full')
    expect(styles()).toEqual(cleared)
    flush()
    expect(styles()).toEqual(cleared)
    expect(callbacks).toHaveLength(0)
    move(150, 125)
    expect(callbacks).toHaveLength(2)
    flush()
    expect(styles()).toEqual(resumed)
  })
})
