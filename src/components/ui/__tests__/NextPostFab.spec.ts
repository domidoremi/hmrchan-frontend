import { enableAutoUnmount, mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import NextPostFab from '../NextPostFab.vue'

enableAutoUnmount(afterEach)

function geometry(selector: string, top: number, height: number, offsetTop: number) {
  const element = document.querySelector<HTMLElement>(selector)!
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 300, height))
  Object.defineProperties(element, {
    offsetTop: { configurable: true, value: offsetTop },
    offsetHeight: { configurable: true, value: height },
  })
}

async function render(props = {}) {
  const wrapper = mount(NextPostFab, {
    attachTo: document.body,
    props,
    global: { mocks: { $t: (key: string) => key }, stubs: { teleport: true } },
  })
  await vi.runAllTimersAsync()
  return wrapper
}

function renderKeptAlive() {
  const active = ref(true)
  const Feed = defineComponent({
    setup: () => () =>
      h('main', { class: 'posts-masonry-js' }, [
        h('div', { class: 'masonry-column' }, [h('article', { id: 'next' })]),
        h(NextPostFab),
      ]),
  })
  const wrapper = mount(
    defineComponent({
      setup: () => () => h(KeepAlive, null, { default: () => (active.value ? h(Feed) : null) }),
    }),
    {
      attachTo: document.body,
      global: { mocks: { $t: (key: string) => key }, stubs: { teleport: false } },
    }
  )

  return {
    wrapper,
    async setActive(value: boolean) {
      active.value = value
      await nextTick()
    },
  }
}

function setScrollPosition(top: number) {
  vi.stubGlobal('scrollY', top)
  vi.stubGlobal('pageYOffset', top)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    window.setTimeout(() => callback(performance.now()), 16)
  )
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  setScrollPosition(600)
  vi.stubGlobal('innerHeight', 800)
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
})

afterEach(() => {
  vi.clearAllTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.innerHTML = ''
  delete document.documentElement.dataset['motion']
  delete document.documentElement.dataset['smoothScroll']
  delete document.body.dataset['motion']
})

describe('NextPostFab', () => {
  it('uses viewport coordinates when the cards and container share an offset parent', async () => {
    document.body.innerHTML = `
      <main class="posts-masonry-js">
        <div class="masonry-column"><article id="current"></article><article id="next"></article></div>
      </main>
    `
    geometry('main', 0, 1000, 400)
    geometry('#current', 350, 100, 750)
    geometry('#next', 550, 200, 950)
    const wrapper = await render()

    await wrapper.get('button').trigger('click')

    expect(window.scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 250, behavior: 'smooth' })
  })

  it('ignores matching cards outside the configured container', async () => {
    document.body.innerHTML = `
      <div class="masonry-column"><article id="unrelated"></article></div>
      <main class="posts-masonry-js"><div class="masonry-column"><article id="next"></article></div></main>
    `
    geometry('main', 0, 1000, 0)
    geometry('#unrelated', 450, 100, 1050)
    geometry('#next', 600, 200, 1200)
    const wrapper = await render()

    await wrapper.get('button').trigger('click')

    expect(window.scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 300, behavior: 'smooth' })
  })

  it.each(['grid', 'list'])(
    'navigates collection %s cards using the configured page selectors',
    async (layout) => {
      document.body.innerHTML = `
        <main class="explore-page"><div class="collection-feed collection-feed--${layout}"><article id="next"></article></div></main>
      `
      geometry('main', 0, 1000, 0)
      geometry('#next', 550, 200, 1150)
      const wrapper = await render({
        containerSelector: '.explore-page',
        cardSelector: '.explore-story, .masonry-column > *, .collection-feed > *',
      })

      await wrapper.get('button').trigger('click')

      expect(window.scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 250, behavior: 'smooth' })
    }
  )

  it('advances by part of the viewport after the final card', async () => {
    document.body.innerHTML = `
      <main class="posts-masonry-js"><div class="masonry-column"><article id="last"></article></div></main>
    `
    geometry('main', 0, 1000, 0)
    geometry('#last', 200, 100, 800)
    const wrapper = await render()

    await wrapper.get('button').trigger('click')

    expect(window.scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 600, behavior: 'smooth' })
  })

  describe.each([
    { position: 'next card', cardTop: 550, distance: 250 },
    { position: 'after the final card', cardTop: 200, distance: 600 },
  ])('scroll motion $position', ({ cardTop, distance }) => {
    it.each([
      { name: 'disabled application motion', motion: 'none', behavior: 'instant' },
      { name: 'reduced application motion', motion: 'reduced', behavior: 'instant' },
      { name: 'reduced journal motion', journalMotion: 'reduced', behavior: 'instant' },
      { name: 'system motion reduction', systemReduced: true, behavior: 'instant' },
      {
        name: 'explicit full journal motion',
        journalMotion: 'full',
        systemReduced: true,
        behavior: 'smooth',
      },
      {
        name: 'application reduction with full journal motion',
        motion: 'reduced',
        journalMotion: 'full',
        behavior: 'instant',
      },
      { name: 'an active smooth-scroll controller', smoothScroll: true, behavior: 'auto' },
      {
        name: 'reduction with an active smooth-scroll controller',
        motion: 'reduced',
        smoothScroll: true,
        behavior: 'instant',
      },
    ])('respects $name at activation time', async (preference) => {
      document.body.innerHTML = `
        <main class="posts-masonry-js"><div class="masonry-column"><article id="next"></article></div></main>
      `
      geometry('#next', cardTop, 200, 600 + cardTop)
      const wrapper = await render()

      if ('motion' in preference) document.documentElement.dataset['motion'] = preference.motion
      if ('journalMotion' in preference) document.body.dataset['motion'] = preference.journalMotion
      if ('smoothScroll' in preference && preference.smoothScroll)
        document.documentElement.dataset['smoothScroll'] = 'normal'
      vi.stubGlobal(
        'matchMedia',
        vi
          .fn()
          .mockReturnValue({ matches: 'systemReduced' in preference && preference.systemReduced })
      )

      await wrapper.get('button').trigger('click')

      expect(window.scrollBy).toHaveBeenCalledExactlyOnceWith({
        top: distance,
        behavior: preference.behavior,
      })
    })
  })

  it('removes the teleported button while inactive and ignores scrolling on another page', async () => {
    const { setActive } = renderKeptAlive()
    await vi.runAllTimersAsync()
    expect(document.body.querySelector('.next-post-fab')).not.toBeNull()

    await setActive(false)
    expect.soft(document.body.querySelector('.next-post-fab')).toBeNull()

    for (const top of [0, 600]) {
      setScrollPosition(top)
      window.dispatchEvent(new Event('scroll'))
      await vi.runAllTimersAsync()
      expect.soft(document.body.querySelector('.next-post-fab')).toBeNull()
    }
    expect(window.scrollBy).not.toHaveBeenCalled()
  })

  it.each([0, 16])(
    'cancels pending initialization when deactivated after %dms',
    async (elapsed) => {
      const { setActive } = renderKeptAlive()
      await vi.advanceTimersByTimeAsync(elapsed)
      expect(document.body.querySelector('.next-post-fab')).toBeNull()
      expect(vi.getTimerCount()).toBeGreaterThan(0)

      await setActive(false)
      expect.soft(vi.getTimerCount()).toBe(0)
      await vi.runAllTimersAsync()
      expect(document.body.querySelector('.next-post-fab')).toBeNull()
    }
  )

  it('cancels a queued scroll update when the page is deactivated', async () => {
    setScrollPosition(0)
    const { setActive } = renderKeptAlive()
    await vi.runAllTimersAsync()
    expect(document.body.querySelector('.next-post-fab')).toBeNull()

    setScrollPosition(600)
    window.dispatchEvent(new Event('scroll'))
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    await setActive(false)
    expect.soft(vi.getTimerCount()).toBe(0)
    await vi.runAllTimersAsync()
    expect(document.body.querySelector('.next-post-fab')).toBeNull()
  })

  it('refreshes visibility on each activation and keeps scrolling and button actions working', async () => {
    const addWindowListener = vi.spyOn(window, 'addEventListener')
    const scrollRegistrations = () =>
      addWindowListener.mock.calls.filter(([type]) => String(type) === 'scroll')
    setScrollPosition(0)
    const { setActive } = renderKeptAlive()
    await vi.runAllTimersAsync()
    expect(document.body.querySelector('.next-post-fab')).toBeNull()
    expect(scrollRegistrations()).toHaveLength(1)

    await setActive(false)
    setScrollPosition(600)
    await setActive(true)
    await vi.runAllTimersAsync()
    const button = document.body.querySelector<HTMLButtonElement>('.next-post-fab')
    expect(button).not.toBeNull()
    expect(scrollRegistrations()).toHaveLength(2)
    geometry('#next', 550, 200, 1150)
    button?.focus()
    expect(document.activeElement).toBe(button)
    button?.click()
    expect(window.scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 250, behavior: 'smooth' })

    for (const top of [0, 600]) {
      setScrollPosition(top)
      window.dispatchEvent(new Event('scroll'))
      await vi.runAllTimersAsync()
      expect(document.body.querySelector('.next-post-fab') !== null).toBe(top > 100)
    }

    await setActive(false)
    setScrollPosition(0)
    await setActive(true)
    await vi.runAllTimersAsync()
    expect(document.body.querySelector('.next-post-fab')).toBeNull()
    expect(scrollRegistrations()).toHaveLength(3)
  })
})
