import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import NextPostFab from '../NextPostFab.vue'

const wrappers: VueWrapper[] = []

function setScrollPosition(top: number) {
  vi.stubGlobal('pageYOffset', top)
  vi.stubGlobal('scrollY', top)
}

function mockReducedMotion(initialValue: boolean) {
  let reduced = initialValue
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' && reduced,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    }))
  )
  return (value: boolean) => {
    reduced = value
  }
}

function createPostLayout(hasNextCard: boolean) {
  const container = document.createElement('div')
  container.className = 'posts-masonry-js'
  Object.defineProperty(container, 'offsetTop', { value: 100 })
  const column = document.createElement('div')
  column.className = 'masonry-column'
  container.append(column)
  const layout = [{ top: 100, height: 100 }]
  if (hasNextCard) layout.push({ top: 600, height: 200 })
  for (const { top, height } of layout) {
    const card = document.createElement('article')
    Object.defineProperties(card, {
      offsetTop: { value: top },
      offsetHeight: { value: height },
    })
    vi.spyOn(card, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, 100 + top - window.scrollY, 320, height)
    )
    column.append(card)
  }
  document.body.append(container)
}

function createWrapper(cached = false) {
  const active = ref(true)
  const page = defineComponent({
    setup: () => () => h('main', [h(NextPostFab)]),
  })
  const host = defineComponent({
    setup: () => () =>
      cached ? h(KeepAlive, null, { default: () => (active.value ? h(page) : null) }) : h(page),
  })
  const wrapper = mount(host, {
    attachTo: document.body,
    global: { mocks: { $t: (key: string) => key } },
  })
  wrappers.push(wrapper)
  return { wrapper, active }
}

async function flushFrames() {
  await nextTick()
  await vi.advanceTimersByTimeAsync(32)
  await nextTick()
}

function getButton() {
  return document.body.querySelector<HTMLButtonElement>('.next-post-fab')
}

describe('NextPostFab', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 16)
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
    setScrollPosition(0)
    document.documentElement.scrollTop = 0
  })

  afterEach(async () => {
    for (const wrapper of wrappers.splice(0).reverse()) wrapper.unmount()
    await vi.runAllTimersAsync()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  describe('scroll motion preference', () => {
    it.each([
      { hasNextCard: true, reducedMotion: false, top: 200, behavior: 'smooth' },
      { hasNextCard: true, reducedMotion: true, top: 200, behavior: 'instant' },
      { hasNextCard: false, reducedMotion: false, top: 600, behavior: 'smooth' },
      { hasNextCard: false, reducedMotion: true, top: 600, behavior: 'instant' },
    ])(
      'scrolls to the expected target with reduced motion $reducedMotion (next card: $hasNextCard)',
      async ({ hasNextCard, reducedMotion, top, behavior }) => {
        mockReducedMotion(reducedMotion)
        vi.stubGlobal('innerHeight', 800)
        const scrollBy = vi.fn()
        vi.stubGlobal('scrollBy', scrollBy)
        createPostLayout(hasNextCard)
        setScrollPosition(200)
        createWrapper()
        await flushFrames()

        expect(getButton()).not.toBeNull()
        getButton()!.click()

        expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top, behavior })
      }
    )

    it('uses an updated motion preference on the next click after mounting', async () => {
      const setReducedMotion = mockReducedMotion(false)
      vi.stubGlobal('innerHeight', 800)
      const scrollBy = vi.fn()
      vi.stubGlobal('scrollBy', scrollBy)
      createPostLayout(true)
      setScrollPosition(200)
      createWrapper()
      await flushFrames()

      expect(getButton()).not.toBeNull()
      getButton()!.click()
      expect(scrollBy).toHaveBeenNthCalledWith(1, { top: 200, behavior: 'smooth' })

      setReducedMotion(true)
      getButton()!.click()
      expect(scrollBy).toHaveBeenCalledTimes(2)
      expect(scrollBy).toHaveBeenNthCalledWith(2, { top: 200, behavior: 'instant' })
    })
  })

  describe('scroll target geometry', () => {
    it.each([
      {
        scenario: 'centers the next card after content before the list',
        scrollTop: 600,
        expectedScroll: 420,
      },
      {
        scenario: 'scrolls by 75% of the viewport after the final card top passes its center',
        scrollTop: 1000,
        expectedScroll: 600,
      },
    ])(
      '$scenario when the list and cards share a positioned ancestor',
      async ({ scrollTop, expectedScroll }) => {
        mockReducedMotion(false)
        vi.stubGlobal('innerHeight', 800)
        const scrollBy = vi.fn()
        vi.stubGlobal('scrollBy', scrollBy)
        const pageContainer = document.createElement('div')
        pageContainer.className = 'container'
        pageContainer.style.position = 'relative'
        const leadingContent = document.createElement('header')
        leadingContent.style.height = '800px'
        const container = document.createElement('div')
        container.className = 'posts-masonry-js'
        Object.defineProperties(container, {
          offsetTop: { value: 800 },
          offsetParent: { value: pageContainer },
        })
        const column = document.createElement('div')
        column.className = 'masonry-column'
        container.append(column)
        for (const { top, height } of [
          { top: 800, height: 380 },
          { top: 1200, height: 200 },
        ]) {
          const card = document.createElement('article')
          Object.defineProperties(card, {
            offsetTop: { value: top },
            offsetHeight: { value: height },
            offsetParent: { value: pageContainer },
          })
          vi.spyOn(card, 'getBoundingClientRect').mockImplementation(
            () => new DOMRect(0, 120 + top - window.scrollY, 320, height)
          )
          column.append(card)
        }
        pageContainer.append(leadingContent, container)
        document.body.append(pageContainer)
        setScrollPosition(scrollTop)
        createWrapper()
        await flushFrames()

        expect(getButton()).not.toBeNull()
        getButton()!.click()

        expect(scrollBy).toHaveBeenCalledExactlyOnceWith({
          top: expectedScroll,
          behavior: 'smooth',
        })
      }
    )
  })

  it('ignores cards outside its post container when selecting the next target', async () => {
    mockReducedMotion(false)
    vi.stubGlobal('innerHeight', 800)
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    createPostLayout(true)
    const unrelatedColumn = document.createElement('div')
    unrelatedColumn.className = 'masonry-column'
    const unrelatedCard = document.createElement('article')
    vi.spyOn(unrelatedCard, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 420, 320, 80))
    unrelatedColumn.append(unrelatedCard)
    document.body.prepend(unrelatedColumn)
    setScrollPosition(200)
    createWrapper()
    await flushFrames()

    getButton()!.click()

    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 200, behavior: 'smooth' })
  })

  it('tracks scroll visibility when mounted outside KeepAlive', async () => {
    createWrapper()
    await flushFrames()
    expect(getButton()).toBeNull()

    setScrollPosition(200)
    window.dispatchEvent(new Event('scroll'))
    await flushFrames()
    expect(getButton()?.getAttribute('aria-label')).toBe('explore.nextPost')

    setScrollPosition(0)
    window.dispatchEvent(new Event('scroll'))
    await flushFrames()
    expect(getButton()).toBeNull()
  })

  it('hides the teleported button while its page is cached and resumes on return', async () => {
    setScrollPosition(200)
    const { active } = createWrapper(true)
    await flushFrames()
    expect(getButton()).not.toBeNull()

    active.value = false
    await nextTick()
    expect(getButton()).toBeNull()
    window.dispatchEvent(new Event('scroll'))
    await flushFrames()
    expect(getButton()).toBeNull()

    setScrollPosition(0)
    active.value = true
    await flushFrames()
    expect(getButton()).toBeNull()

    setScrollPosition(200)
    window.dispatchEvent(new Event('scroll'))
    await flushFrames()
    expect(document.body.querySelectorAll('.next-post-fab')).toHaveLength(1)
  })

  it.each(['initial visibility', 'queued scroll'])(
    'does not show the button after deactivation with pending %s work',
    async (pendingWork) => {
      setScrollPosition(pendingWork === 'initial visibility' ? 200 : 0)
      const { active } = createWrapper(true)
      if (pendingWork === 'queued scroll') {
        await flushFrames()
        setScrollPosition(200)
        window.dispatchEvent(new Event('scroll'))
      }

      active.value = false
      await flushFrames()
      expect(getButton()).toBeNull()

      active.value = true
      await flushFrames()
      expect(getButton()).not.toBeNull()
    }
  )
})
