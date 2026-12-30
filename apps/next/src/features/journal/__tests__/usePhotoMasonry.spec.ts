import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createResizeObserver } from '@/utils/modernAPIs'
import { usePhotoMasonry } from '../editions/usePhotoMasonry'

const observer = vi.hoisted(() => ({
  resize: undefined as (() => void) | undefined,
  observe: vi.fn(),
  unobserve: vi.fn(),
  disconnect: vi.fn(),
}))

vi.mock('@/utils/modernAPIs', () => ({
  createResizeObserver: vi.fn((notify: () => void) => {
    observer.resize = notify
    return {
      observe: observer.observe,
      unobserve: observer.unobserve,
      disconnect: observer.disconnect,
    }
  }),
}))

const fontsDescriptor = Object.getOwnPropertyDescriptor(document, 'fonts')
let wrapper: VueWrapper | undefined
let firstHeight = 200
let nextFrame = 0
const frames = new Map<number, FrameRequestCallback>()

beforeEach(() => {
  vi.clearAllMocks()
  observer.resize = undefined
  firstHeight = 200
  nextFrame = 0
  frames.clear()
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => {
      const handle = ++nextFrame
      frames.set(handle, callback)
      return handle
    })
  )
  vi.stubGlobal(
    'cancelAnimationFrame',
    vi.fn((handle: number) => frames.delete(handle))
  )
  document.documentElement.style.fontSize = '16px'
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.dataset['card'] === 'first' ? firstHeight : 120
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  document.documentElement.style.removeProperty('font-size')
  document.documentElement.removeAttribute('data-preset')
  delete document.body.dataset['textSize']
  if (fontsDescriptor) Object.defineProperty(document, 'fonts', fontsDescriptor)
  else Reflect.deleteProperty(document, 'fonts')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function drawFrame() {
  const pending = [...frames.values()]
  frames.clear()
  pending.forEach((callback) => callback(0))
  await nextTick()
}

async function render(items = ref(['first', 'second']), galleryVisible = ref(true)) {
  wrapper = mount(
    defineComponent({
      setup() {
        const gallery = ref<HTMLElement | null>(null)
        usePhotoMasonry(gallery, () => items.value)
        return () =>
          galleryVisible.value
            ? h(
                'div',
                {
                  key: 'gallery',
                  ref: gallery,
                  style: {
                    gridTemplateColumns: '100px 100px',
                    columnGap: '16px',
                    '--gallery-unit': '0.5',
                  },
                },
                items.value.map((id) =>
                  h(
                    'article',
                    { key: id, class: 'next-gallery-card', 'data-card': id },
                    id === 'first' ? [h('img')] : []
                  )
                )
              )
            : h('div', { key: 'list' })
      },
    }),
    { attachTo: document.body }
  )
  await nextTick()
  return wrapper
}

describe('photograph masonry convergence', () => {
  it('waits for asynchronous cards before measuring and cleans up late notifications', async () => {
    const fonts = new EventTarget()
    const fontsReady = Promise.withResolvers<EventTarget>()
    const ready = vi.fn(() => fontsReady.promise)
    Object.defineProperty(fonts, 'ready', { get: ready })
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
    const items = ref<string[]>([])
    const grid = await render(items)
    expect(ready).not.toHaveBeenCalled()
    expect(createResizeObserver).not.toHaveBeenCalled()

    await Promise.resolve(['first', 'second']).then((posts) => {
      items.value = posts
    })
    await nextTick()
    const card = grid.get<HTMLElement>('[data-card="first"]').element
    expect(card.style.getPropertyValue('--gallery-rows')).toBe('27')
    expect(grid.attributes('data-packed')).toBe('')
    expect(ready).toHaveBeenCalledOnce()
    expect(createResizeObserver).toHaveBeenCalledOnce()

    firstHeight = 280
    grid.get('img').element.dispatchEvent(new Event('load'))
    await nextTick()
    expect(card.style.getPropertyValue('--gallery-rows')).toBe('37')
    firstHeight = 360
    const notify = observer.resize
    notify?.()
    await drawFrame()
    expect(card.style.getPropertyValue('--gallery-rows')).toBe('47')

    const write = vi.spyOn(card.style, 'setProperty')
    firstHeight = 440
    notify?.()
    grid.unmount()
    wrapper = undefined
    fontsReady.resolve(fonts)
    fonts.dispatchEvent(new Event('loadingdone'))
    window.dispatchEvent(new Event('resize'))
    card.querySelector('img')?.dispatchEvent(new Event('load'))
    notify?.()
    await nextTick()
    expect(observer.disconnect).toHaveBeenCalledOnce()
    expect(write).not.toHaveBeenCalled()
    expect(card.style.getPropertyValue('--gallery-rows')).toBe('47')
  })

  it('initializes cards that arrive while the gallery is hidden and handles its recreation', async () => {
    const items = ref<string[]>([])
    const galleryVisible = ref(true)
    const grid = await render(items, galleryVisible)
    galleryVisible.value = false
    await nextTick()
    await Promise.resolve(['first', 'second']).then((posts) => {
      items.value = posts
    })
    await nextTick()
    expect(createResizeObserver).not.toHaveBeenCalled()

    galleryVisible.value = true
    await nextTick()
    const oldCard = grid.get<HTMLElement>('[data-card="first"]').element
    const oldNotify = observer.resize
    expect(oldCard.style.getPropertyValue('--gallery-rows')).toBe('27')
    expect(createResizeObserver).toHaveBeenCalledOnce()
    galleryVisible.value = false
    await nextTick()
    expect(observer.disconnect).toHaveBeenCalledOnce()
    firstHeight = 280
    galleryVisible.value = true
    await nextTick()
    const card = grid.get<HTMLElement>('[data-card="first"]').element
    expect(card).not.toBe(oldCard)
    expect(card.style.getPropertyValue('--gallery-rows')).toBe('37')
    expect(createResizeObserver).toHaveBeenCalledTimes(2)
    firstHeight = 360
    oldNotify?.()
    await nextTick()
    expect(oldCard.style.getPropertyValue('--gallery-rows')).toBe('27')
    expect(card.style.getPropertyValue('--gallery-rows')).toBe('37')
    observer.resize?.()
    await drawFrame()
    expect(card.style.getPropertyValue('--gallery-rows')).toBe('47')
  })

  it('keeps the first layout synchronous and batches resized image heights', async () => {
    const grid = await render()
    const card = grid.get<HTMLElement>('[data-card="first"]')
    expect(card.element.style.getPropertyValue('--gallery-rows')).toBe('27')
    firstHeight = 280
    observer.resize?.()
    observer.resize?.()
    await nextTick()
    expect(card.element.style.getPropertyValue('--gallery-rows')).toBe('27')
    expect(frames.size).toBe(1)
    await drawFrame()
    expect(card.element.style.getPropertyValue('--gallery-rows')).toBe('37')
    expect(grid.attributes('data-packed')).toBe('')
  })

  it('recalculates container-only column changes without a window resize', async () => {
    const grid = await render()
    ;(grid.element as HTMLElement).style.gridTemplateColumns = '1fr'
    observer.resize?.()
    await drawFrame()
    expect(grid.attributes('data-packed')).toBeUndefined()
    expect(
      grid.get<HTMLElement>('[data-card="first"]').element.style.getPropertyValue('--gallery-rows')
    ).toBe('')
    ;(grid.element as HTMLElement).style.gridTemplateColumns = '100px 100px'
    observer.resize?.()
    await drawFrame()
    expect(grid.attributes('data-packed')).toBe('')
    expect(
      grid.get<HTMLElement>('[data-card="first"]').element.style.getPropertyValue('--gallery-rows')
    ).toBe('27')
  })

  it('recalculates font-relative row units and releases single-column layout', async () => {
    const grid = await render()
    document.documentElement.style.fontSize = '20px'
    document.body.dataset['textSize'] = 'large'
    document.documentElement.dataset['preset'] = 'fluent-workspace'
    await nextTick()
    await nextTick()
    expect(
      grid.get<HTMLElement>('[data-card="first"]').element.style.getPropertyValue('--gallery-rows')
    ).toBe('22')
    ;(grid.element as HTMLElement).style.gridTemplateColumns = '1fr'
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(grid.attributes('data-packed')).toBeUndefined()
    expect(
      grid.get<HTMLElement>('[data-card="first"]').element.style.getPropertyValue('--gallery-rows')
    ).toBe('')
  })

  it('updates a late photograph from its load event without a resize notification', async () => {
    const grid = await render()
    firstHeight = 280
    grid.get('img').element.dispatchEvent(new Event('load'))
    await nextTick()
    expect(
      grid.get<HTMLElement>('[data-card="first"]').element.style.getPropertyValue('--gallery-rows')
    ).toBe('37')
  })

  it('stops measuring cards when changing to an aligned theme', async () => {
    const grid = await render()
    ;(grid.element as HTMLElement).style.setProperty('--gallery-unit', '0')
    document.documentElement.dataset['preset'] = 'carbon-index'
    await nextTick()
    await nextTick()
    expect(grid.attributes('data-packed')).toBeUndefined()
    expect(observer.unobserve).toHaveBeenCalledTimes(2)
  })

  it('disconnects and discards a queued update after unmounting', async () => {
    const grid = await render()
    const card = grid.get<HTMLElement>('[data-card="first"]').element
    firstHeight = 280
    observer.resize?.()
    const pendingFrame = frames.values().next().value
    expect(frames.size).toBe(1)
    grid.get('img').element.dispatchEvent(new Event('load'))
    grid.unmount()
    wrapper = undefined
    await nextTick()
    expect(observer.disconnect).toHaveBeenCalledOnce()
    expect(cancelAnimationFrame).toHaveBeenCalledWith(1)
    expect(frames.size).toBe(0)
    pendingFrame?.(0)
    observer.resize?.()
    await nextTick()
    expect(card.style.getPropertyValue('--gallery-rows')).toBe('27')
    expect(frames.size).toBe(0)
    expect(observer.observe).toHaveBeenCalledTimes(3)
  })
  it('coalesces resize notifications and packs after the observer delivery frame', async () => {
    const grid = await render()
    const card = grid.get<HTMLElement>('[data-card="first"]')
    expect(card.element.style.getPropertyValue('--gallery-rows')).toBe('27')
    firstHeight = 280
    observer.resize?.()
    observer.resize?.()
    await nextTick()
    expect(card.element.style.getPropertyValue('--gallery-rows')).toBe('27')
    expect(frames.size).toBe(1)
    await drawFrame()
    expect(card.element.style.getPropertyValue('--gallery-rows')).toBe('37')
    expect(grid.attributes('data-packed')).toBe('')
  })
})
