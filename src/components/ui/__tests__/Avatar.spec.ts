import { afterEach, describe, expect, it } from 'vitest'
import { createApp, defineComponent, h, nextTick, reactive, type App } from 'vue'
import Avatar from '../Avatar.vue'

const mountedApps: Array<{ app: App; host: HTMLDivElement }> = []

function mountAvatar(props: Record<string, unknown>) {
  const host = document.createElement('div')
  document.body.appendChild(host)

  const app = createApp(
    defineComponent({
      setup() {
        return () => h(Avatar, props)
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

  it('skips inline sizing when custom size is requested', () => {
    const host = mountAvatar({
      fallback: 'A',
      size: 'custom',
    })

    expect(host.querySelector('.ui-avatar')?.getAttribute('style')).toBeNull()
  })
})
