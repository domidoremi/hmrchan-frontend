import { flushPromises } from '@vue/test-utils'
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
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authorService } from '@/api/authorService'
import type { AuthorResponse } from '@/api/authorService'
import PublicAuthorAvatar from '../PublicAuthorAvatar.vue'

vi.mock('@/api/authorService', () => ({
  authorService: { getAuthor: vi.fn() },
}))

const mounted: Array<{ app: App; host: HTMLElement }> = []

function renderPortrait(props: Record<string, unknown> = {}, active?: Ref<boolean>) {
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp(
    defineComponent(() => () => {
      const portrait = () => h(PublicAuthorAvatar, { size: 48, ...props })
      return active ? h(KeepAlive, () => (active.value ? portrait() : null)) : portrait()
    })
  )
  app.mount(host)
  mounted.push({ app, host })
  return host
}

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    entry.app.unmount()
    entry.host.remove()
  }
  vi.restoreAllMocks()
})

describe('PublicAuthorAvatar', () => {
  it('uses the identity portrait and falls back after a failed request', async () => {
    const portrait = 'https://pbs.twimg.com/profile_images/123/profile.jpg'
    const host = renderPortrait({ src: portrait, authorId: 'author-identity', alt: 'Author name' })
    const image = host.querySelector('img')!

    expect(image.src).toBe(portrait)
    expect(image.alt).toBe('Author name')
    image.dispatchEvent(new Event('error'))
    await nextTick()

    expect(host.querySelector('img')?.getAttribute('src')).toBe('/journal/mascot.webp')
  })

  it.each([false, true])(
    'ignores a removed portrait error after replacing the source (restore: %s)',
    async (restore) => {
      const portrait = 'https://pbs.twimg.com/profile_images/123/profile.jpg'
      const replacement = 'https://pbs.twimg.com/profile_images/456/profile.jpg'
      const props = reactive({ src: portrait })
      const host = renderPortrait(props)
      const previousImage = host.querySelector('img')!

      props.src = replacement
      await nextTick()
      if (restore) {
        props.src = portrait
        await nextTick()
      }
      const currentImage = host.querySelector('img')!

      previousImage.dispatchEvent(new Event('error'))
      await nextTick()

      expect(host.querySelector('img')).toBe(currentImage)
      expect(currentImage.getAttribute('src')).toBe(restore ? portrait : replacement)
      expect(currentImage.dataset['avatarState']).toBe('resolved')

      currentImage.dispatchEvent(new Event('error'))
      await nextTick()
      expect(host.querySelector('img')?.getAttribute('src')).toBe('/journal/mascot.webp')
    }
  )

  it('uses the mascot only when no usable portrait is supplied', () => {
    expect(renderPortrait().querySelector('img')?.getAttribute('src')).toBe('/journal/mascot.webp')
  })

  it.each(['supplied', 'looked up'] as const)(
    'retries a failed %s portrait when connectivity returns',
    async (source) => {
      const addListener = vi.spyOn(window, 'addEventListener')
      const removeListener = vi.spyOn(window, 'removeEventListener')
      const id = '01a1b5a5-0c10-7d5d-9ba8-39318248b260'
      const portrait = 'https://pbs.twimg.com/profile_images/123/profile.jpg'
      vi.mocked(authorService.getAuthor).mockResolvedValue({
        id,
        avatar_url: portrait,
      } as AuthorResponse)
      const props = reactive<Record<string, unknown>>({
        src: source === 'supplied' ? portrait : undefined,
        authorId: id,
        alt: 'Author name',
      })
      const host = renderPortrait(props)
      await vi.waitFor(() => expect(host.querySelector('img')?.getAttribute('src')).toBe(portrait))
      const firstImage = host.querySelector('img')!
      const lookupCalls = vi.mocked(authorService.getAuthor).mock.calls.length

      window.dispatchEvent(new Event('online'))
      await nextTick()
      expect(host.querySelector('img')).toBe(firstImage)
      expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(0)

      firstImage.dispatchEvent(new Event('error'))
      await nextTick()
      const fallback = host.querySelector('img')!
      expect(fallback.getAttribute('src')).toBe('/journal/mascot.webp')
      fallback.dispatchEvent(new Event('error'))
      await nextTick()
      expect(host.querySelector('img')).toBe(fallback)
      const firstRetry = addListener.mock.calls.find(([type]) => type === 'online')?.[1]

      window.dispatchEvent(new Event('online'))
      await nextTick()
      const retriedImage = host.querySelector('img')!
      expect(retriedImage.getAttribute('src')).toBe(portrait)
      expect(retriedImage).not.toBe(firstImage)
      expect(retriedImage.alt).toBe('Author name')
      expect(retriedImage.getAttribute('loading')).toBe('lazy')
      expect(retriedImage.dataset['avatarState']).toBe('resolved')
      expect(firstRetry).toEqual(expect.any(Function))
      expect(removeListener).toHaveBeenCalledWith('online', firstRetry)
      expect(vi.mocked(authorService.getAuthor).mock.calls).toHaveLength(lookupCalls)

      firstImage.dispatchEvent(new Event('error'))
      window.dispatchEvent(new Event('online'))
      await nextTick()
      expect(host.querySelector('img')).toBe(retriedImage)

      retriedImage.dispatchEvent(new Event('error'))
      await nextTick()
      expect(host.querySelector('img')?.getAttribute('src')).toBe('/journal/mascot.webp')
      const retries = addListener.mock.calls.filter(([type]) => type === 'online')
      expect(retries).toHaveLength(2)

      props['src'] = 'https://pbs.twimg.com/profile_images/456/profile.jpg'
      await nextTick()
      const replacement = host.querySelector('img')!
      expect(replacement.getAttribute('src')).toBe(props['src'])
      expect(removeListener).toHaveBeenCalledWith('online', retries[1]?.[1])
      window.dispatchEvent(new Event('online'))
      await nextTick()
      expect(host.querySelector('img')).toBe(replacement)
    }
  )

  it('retries on reactivation and releases recovery listeners when inactive or unmounted', async () => {
    const addListener = vi.spyOn(window, 'addEventListener')
    const removeListener = vi.spyOn(window, 'removeEventListener')
    const active = ref(true)
    const portrait = 'https://pbs.twimg.com/profile_images/123/profile.jpg'
    const host = renderPortrait({ src: portrait }, active)
    host.querySelector('img')!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.querySelector('img')?.getAttribute('src')).toBe('/journal/mascot.webp')
    const firstRetry = addListener.mock.calls.find(([type]) => type === 'online')?.[1]

    active.value = false
    await nextTick()
    expect(host.querySelector('img')).toBeNull()
    window.dispatchEvent(new Event('online'))
    await nextTick()

    active.value = true
    await nextTick()
    expect(host.querySelector('img')?.getAttribute('src')).toBe(portrait)
    expect(firstRetry).toEqual(expect.any(Function))
    expect(removeListener).toHaveBeenCalledWith('online', firstRetry)
    expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(1)

    const image = host.querySelector('img')!
    active.value = false
    await nextTick()
    image.dispatchEvent(new Event('error'))
    await nextTick()
    expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(1)
    active.value = true
    await nextTick()
    expect(host.querySelector('img')?.getAttribute('src')).toBe(portrait)

    host.querySelector('img')!.dispatchEvent(new Event('error'))
    await nextTick()
    const retries = addListener.mock.calls.filter(([type]) => type === 'online')
    expect(retries).toHaveLength(2)
    const entry = mounted.pop()
    expect(entry).toBeDefined()
    entry?.app.unmount()
    entry?.host.remove()
    expect(removeListener).toHaveBeenCalledWith('online', retries[1]?.[1])
    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(addListener.mock.calls.filter(([type]) => type === 'online')).toHaveLength(2)
  })

  it('retries a failed lookup on reconnect and shares recovery across matching authors', async () => {
    const id = '01a1b5a5-0c10-7d5d-9ba8-39318248b270'
    const portrait = 'https://pbs.twimg.com/profile_images/270/profile.jpg'
    const recovery = Promise.withResolvers<AuthorResponse>()
    vi.mocked(authorService.getAuthor)
      .mockReset()
      .mockRejectedValueOnce(new Error('Offline'))
      .mockReturnValueOnce(recovery.promise)
    const hosts = [renderPortrait({ authorId: id }), renderPortrait({ authorId: id })]
    await vi.waitFor(() => {
      for (const host of hosts)
        expect(host.querySelector('img')?.getAttribute('src')).toBe('/journal/mascot.webp')
    })
    expect(authorService.getAuthor).toHaveBeenCalledOnce()

    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(authorService.getAuthor).toHaveBeenCalledTimes(2)
    for (const host of hosts) expect(host.querySelector('img')?.getAttribute('src')).toBeNull()
    recovery.resolve({ id, avatar_url: portrait } as AuthorResponse)
    await vi.waitFor(() => {
      for (const host of hosts)
        expect(host.querySelector('img')?.getAttribute('src')).toBe(portrait)
    })
    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(authorService.getAuthor).toHaveBeenCalledTimes(2)
  })

  it('does not retry a confirmed missing portrait on reconnect or reactivation', async () => {
    const id = '01a1b5a5-0c10-7d5d-9ba8-39318248b271'
    vi.mocked(authorService.getAuthor)
      .mockReset()
      .mockResolvedValue({ id } as AuthorResponse)
    const active = ref(true)
    const host = renderPortrait({ authorId: id }, active)
    await vi.waitFor(() =>
      expect(host.querySelector('img')?.getAttribute('src')).toBe('/journal/mascot.webp')
    )

    window.dispatchEvent(new Event('online'))
    active.value = false
    await nextTick()
    active.value = true
    await nextTick()
    renderPortrait({ authorId: id })
    await flushPromises()

    expect(host.querySelector('img')?.getAttribute('src')).toBe('/journal/mascot.webp')
    expect(authorService.getAuthor).toHaveBeenCalledOnce()
  })

  it.each(['deactivated', 'unmounted'] as const)(
    'releases a failed lookup recovery listener when %s',
    async (state) => {
      const id =
        state === 'deactivated'
          ? '01a1b5a5-0c10-7d5d-9ba8-39318248b272'
          : '01a1b5a5-0c10-7d5d-9ba8-39318248b273'
      const portrait = 'https://pbs.twimg.com/profile_images/272/profile.jpg'
      const removeListener = vi.spyOn(window, 'removeEventListener')
      const addListener = vi.spyOn(window, 'addEventListener')
      vi.mocked(authorService.getAuthor)
        .mockReset()
        .mockRejectedValueOnce(new Error('Offline'))
        .mockResolvedValueOnce({ id, avatar_url: portrait } as AuthorResponse)
      const active = ref(true)
      const host = renderPortrait({ authorId: id }, active)
      await vi.waitFor(() =>
        expect(host.querySelector('img')?.getAttribute('src')).toBe('/journal/mascot.webp')
      )
      const retry = addListener.mock.calls.find(([type]) => type === 'online')?.[1]
      expect(retry).toEqual(expect.any(Function))

      if (state === 'unmounted') {
        const entry = mounted.pop()!
        entry.app.unmount()
        entry.host.remove()
      } else {
        active.value = false
        await nextTick()
      }
      expect(removeListener).toHaveBeenCalledWith('online', retry)
      window.dispatchEvent(new Event('online'))
      await nextTick()
      expect(authorService.getAuthor).toHaveBeenCalledOnce()

      active.value = true
      await vi.waitFor(() =>
        expect(host.querySelector('img')?.getAttribute('src')).toBe(
          state === 'deactivated' ? portrait : undefined
        )
      )
      expect(authorService.getAuthor).toHaveBeenCalledTimes(state === 'deactivated' ? 2 : 1)
    }
  )

  it.each(['identity', 'source'] as const)(
    'ignores a delayed recovery result after changing the %s',
    async (change) => {
      const id =
        change === 'identity'
          ? '01a1b5a5-0c10-7d5d-9ba8-39318248b274'
          : '01a1b5a5-0c10-7d5d-9ba8-39318248b276'
      const replacementId = '01a1b5a5-0c10-7d5d-9ba8-39318248b275'
      const portrait = 'https://pbs.twimg.com/profile_images/274/profile.jpg'
      const replacement = 'https://pbs.twimg.com/profile_images/275/profile.jpg'
      const recovery = Promise.withResolvers<AuthorResponse>()
      vi.mocked(authorService.getAuthor)
        .mockReset()
        .mockRejectedValueOnce(new Error('Offline'))
        .mockReturnValueOnce(recovery.promise)
        .mockResolvedValue({ id: replacementId, avatar_url: replacement } as AuthorResponse)
      const props = reactive<{ authorId: string; src?: string }>({ authorId: id })
      const host = renderPortrait(props)
      await vi.waitFor(() =>
        expect(host.querySelector('img')?.getAttribute('src')).toBe('/journal/mascot.webp')
      )
      window.dispatchEvent(new Event('online'))
      await nextTick()
      expect(authorService.getAuthor).toHaveBeenCalledTimes(2)

      if (change === 'identity') props.authorId = replacementId
      else props.src = replacement
      await vi.waitFor(() =>
        expect(host.querySelector('img')?.getAttribute('src')).toBe(replacement)
      )
      recovery.resolve({ id, avatar_url: portrait } as AuthorResponse)
      await flushPromises()

      expect(host.querySelector('img')?.getAttribute('src')).toBe(replacement)
      expect(host.querySelector('img')?.dataset['avatarState']).toBe('resolved')
    }
  )

  it('loads the exact public author portrait without showing the mascot while pending', async () => {
    const id = '01a1b5a5-0c10-7d5d-9ba8-39318248b252'
    const portrait = 'https://pbs.twimg.com/profile_images/123/profile.jpg'
    vi.mocked(authorService.getAuthor).mockResolvedValue({
      id,
      avatar_url: portrait,
    } as AuthorResponse)
    const host = renderPortrait({ authorId: id, alt: 'Author name' })

    expect(host.querySelector('img')?.getAttribute('src')).toBeNull()
    expect(host.querySelector('img')?.alt).toBe('')
    expect(authorService.getAuthor).toHaveBeenCalledWith(id, { skipErrorToast: true })
    await vi.waitFor(() => expect(host.querySelector('img')?.getAttribute('src')).toBe(portrait))
    expect(host.querySelector('img')?.alt).toBe('Author name')
    expect(authorService.getAuthor).toHaveBeenCalledWith(id, { skipErrorToast: true })
  })
})
