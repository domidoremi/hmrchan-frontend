import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import NextPostFab from '../NextPostFab.vue'

const wrappers: VueWrapper[] = []

function setScrollPosition(top: number) {
  vi.stubGlobal('pageYOffset', top)
  vi.stubGlobal('scrollY', top)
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
