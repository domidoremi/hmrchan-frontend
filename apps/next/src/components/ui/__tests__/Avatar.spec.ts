import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createApp,
  defineComponent,
  h,
  KeepAlive,
  nextTick,
  reactive,
  ref,
  type App,
  type Ref,
} from 'vue'
import Avatar from '../Avatar.vue'

const mountedApps: Array<{ app: App; host: HTMLDivElement }> = []

function mountAvatar(props: Record<string, unknown>, active?: Ref<boolean>) {
  const host = document.createElement('div')
  document.body.appendChild(host)

  const app = createApp(
    defineComponent({
      setup() {
        return () =>
          active ? h(KeepAlive, () => (active.value ? h(Avatar, props) : null)) : h(Avatar, props)
      },
    })
  )

  app.mount(host)
  mountedApps.push({ app, host })
  return host
}

afterEach(() => {
  while (mountedApps.length > 0) {
    const entry = mountedApps.pop()
    entry?.app.unmount()
    entry?.host.remove()
  }
  vi.restoreAllMocks()
})

describe('UiAvatar', () => {
  it('renders the provided image before any failure occurs', () => {
    const host = mountAvatar({
      src: 'https://example.com/avatar.jpg',
      alt: 'Avatar alt',
      fallback: 'A',
      size: 'xl',
      loading: 'eager',
      decoding: 'sync',
      fetchPriority: 'high',
    })

    const img = host.querySelector('img')
    const avatar = host.querySelector('.ui-avatar')

    expect(img?.getAttribute('src')).toBe('https://example.com/avatar.jpg')
    expect(img?.getAttribute('alt')).toBe('Avatar alt')
    expect(img?.getAttribute('loading')).toBe('eager')
    expect(img?.getAttribute('decoding')).toBe('sync')
    expect(img?.getAttribute('fetchpriority')).toBe('high')
    expect(avatar?.classList.contains('ui-avatar--xl')).toBe(true)
  })

  it('falls back to the provided label after the image errors', async () => {
    const host = mountAvatar({
      src: 'https://example.com/avatar.jpg',
      fallback: 'A',
      shape: 'square',
    })

    const img = host.querySelector('img')
    img?.dispatchEvent(new Event('error'))
    await nextTick()

    expect(host.querySelector('img')).toBeNull()
    expect(host.querySelector('.ui-avatar__fallback')?.textContent?.trim()).toBe('A')
    expect(host.querySelector('.ui-avatar')?.classList.contains('ui-avatar--square')).toBe(true)
  })

  it('resets the error state when the image source changes', async () => {
    const props = reactive<Record<string, unknown>>({
      src: 'https://example.com/avatar-a.jpg',
      alt: 'Avatar alt',
      fallback: 'A',
      size: 'custom',
    })
    const host = mountAvatar(props)

    host.querySelector('img')?.dispatchEvent(new Event('error'))
    await nextTick()

    expect(host.querySelector('img')).toBeNull()
    expect(host.querySelector('.ui-avatar__fallback')?.textContent?.trim()).toBe('A')

    props['src'] = 'https://example.com/avatar-b.jpg'
    await nextTick()

    expect(host.querySelector('.ui-avatar__fallback')).toBeNull()
    expect(host.querySelector('img')?.getAttribute('src')).toBe('https://example.com/avatar-b.jpg')
  })

  it.each([
    ['a replacement source', false, 'https://example.com/avatar-b.jpg'],
    ['a source after clearing', true, 'https://example.com/avatar-b.jpg'],
    ['the original source after clearing', true, 'https://example.com/avatar-a.jpg'],
  ])('ignores a removed image error for %s', async (_name, clearSource, nextSource) => {
    const props = reactive<Record<string, unknown>>({
      src: 'https://example.com/avatar-a.jpg',
      fallback: 'A',
    })
    const host = mountAvatar(props)
    const previousImage = host.querySelector('img')!

    if (clearSource) {
      props['src'] = null
      await nextTick()
    }
    props['src'] = nextSource
    await nextTick()
    const currentImage = host.querySelector('img')!

    previousImage.dispatchEvent(new Event('error'))
    await nextTick()

    expect(host.querySelector('img')).toBe(currentImage)
    expect(currentImage.getAttribute('src')).toBe(nextSource)
    expect(host.querySelector('.ui-avatar__fallback')).toBeNull()

    currentImage.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('img')).toBeNull()
    expect(host.querySelector('.ui-avatar__fallback')?.textContent?.trim()).toBe('A')
  })

  it('retries a failed avatar when connectivity returns without replacing a working image', async () => {
    const addListener = vi.spyOn(window, 'addEventListener')
    const removeListener = vi.spyOn(window, 'removeEventListener')
    const props = reactive<Record<string, unknown>>({
      src: 'https://example.com/avatar-a.jpg',
      alt: 'Avatar alt',
      fallback: 'A',
    })
    const host = mountAvatar(props)
    const firstImage = host.querySelector('img')!

    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(host.querySelector('img')).toBe(firstImage)
    expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(0)

    firstImage.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('img')).toBeNull()
    expect(host.querySelector('.ui-avatar__fallback')?.textContent?.trim()).toBe('A')
    const firstRetry = addListener.mock.calls.find(([type]) => type === 'online')?.[1]

    window.dispatchEvent(new Event('online'))
    await nextTick()
    const retriedImage = host.querySelector('img')!
    expect(retriedImage).not.toBeNull()
    expect(retriedImage).not.toBe(firstImage)
    expect(retriedImage.getAttribute('src')).toBe(props['src'])
    expect(retriedImage.getAttribute('alt')).toBe('Avatar alt')
    expect(retriedImage.getAttribute('loading')).toBe('lazy')
    expect(host.querySelector('.ui-avatar__fallback')).toBeNull()
    expect(firstRetry).toEqual(expect.any(Function))
    expect(removeListener).toHaveBeenCalledWith('online', firstRetry)

    firstImage.dispatchEvent(new Event('error'))
    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(host.querySelector('img')).toBe(retriedImage)

    retriedImage.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('img')).toBeNull()
    const retries = addListener.mock.calls.filter(([type]) => type === 'online')
    expect(retries).toHaveLength(2)

    props['src'] = 'https://example.com/avatar-b.jpg'
    await nextTick()
    const replacement = host.querySelector('img')
    expect(replacement?.getAttribute('src')).toBe(props['src'])
    expect(removeListener).toHaveBeenCalledWith('online', retries[1]?.[1])
    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(host.querySelector('img')).toBe(replacement)
  })

  it('retries a kept avatar on reactivation and releases failed-image listeners', async () => {
    const addListener = vi.spyOn(window, 'addEventListener')
    const removeListener = vi.spyOn(window, 'removeEventListener')
    const active = ref(true)
    const host = mountAvatar({ src: 'https://example.com/avatar.jpg', fallback: 'A' }, active)

    host.querySelector('img')!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('img')).toBeNull()
    const firstRetry = addListener.mock.calls.find(([type]) => type === 'online')?.[1]

    active.value = false
    await nextTick()
    expect(host.querySelector('.ui-avatar')).toBeNull()
    window.dispatchEvent(new Event('online'))
    await nextTick()

    active.value = true
    await nextTick()
    expect(host.querySelector('img')?.getAttribute('src')).toBe('https://example.com/avatar.jpg')
    expect(host.querySelector('.ui-avatar__fallback')).toBeNull()
    expect(firstRetry).toEqual(expect.any(Function))
    expect(removeListener).toHaveBeenCalledWith('online', firstRetry)
    expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(1)

    host.querySelector('img')!.dispatchEvent(new Event('error'))
    await nextTick()
    const retries = addListener.mock.calls.filter(([type]) => type === 'online')
    expect(retries).toHaveLength(2)
    const mounted = mountedApps.pop()
    expect(mounted).toBeDefined()
    mounted?.app.unmount()
    mounted?.host.remove()
    expect(removeListener).toHaveBeenCalledWith('online', retries[1]?.[1])
    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(2)
  })

  it('skips inline sizing when custom size is requested', () => {
    const host = mountAvatar({
      fallback: 'A',
      size: 'custom',
    })

    expect(host.querySelector('.ui-avatar')?.getAttribute('style')).toBeNull()
  })
})
