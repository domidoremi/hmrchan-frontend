import { afterEach, describe, expect, it } from 'vitest'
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
          active
            ? h(KeepAlive, null, { default: () => (active.value ? h(Avatar, props) : null) })
            : h(Avatar, props)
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

  it('keeps the new avatar when the previous image reports a late error', async () => {
    const props = reactive<Record<string, unknown>>({
      src: 'https://example.com/avatar-a.jpg',
      fallback: 'A',
    })
    const host = mountAvatar(props)
    const previousImage = host.querySelector('img')!

    props['src'] = 'https://example.com/avatar-b.jpg'
    await nextTick()
    const currentImage = host.querySelector('img')!

    previousImage.dispatchEvent(new Event('error'))
    await nextTick()

    expect(host.querySelector('img')?.getAttribute('src')).toBe('https://example.com/avatar-b.jpg')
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

  it('retries a failed image once the connection is restored', async () => {
    const host = mountAvatar({ src: '/avatar.jpg', fallback: 'A' })
    host.querySelector('img')!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('img')).toBeNull()

    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(host.querySelector('img')?.getAttribute('src')).toBe('/avatar.jpg')
  })

  it('suspends network retries while cached and retries when activated again', async () => {
    const active = ref(true)
    const host = mountAvatar({ src: '/avatar.jpg', fallback: 'A' }, active)
    host.querySelector('img')!.dispatchEvent(new Event('error'))
    await nextTick()
    active.value = false
    await nextTick()
    window.dispatchEvent(new Event('online'))
    await nextTick()
    active.value = true
    await nextTick()
    expect(host.querySelector('img')?.getAttribute('src')).toBe('/avatar.jpg')
  })
})
