import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSettingsStore } from '@/stores/settings'
import { usePreferredPageSize, type PreferredPageSizeOptions } from '../usePreferredPageSize'

describe('usePreferredPageSize', () => {
  const wrappers: VueWrapper[] = []

  function setWindowWidth(width: number) {
    vi.stubGlobal('innerWidth', width)
    window.dispatchEvent(new Event('resize'))
  }

  function createWrapper(options: PreferredPageSizeOptions = {}) {
    const wrapper = mount(
      defineComponent({
        setup() {
          const pageSize = usePreferredPageSize(options)
          return () => h('span', pageSize.value)
        },
      })
    )
    wrappers.push(wrapper)
    return wrapper
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    setWindowWidth(1024)
  })

  afterEach(() => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
    vi.unstubAllGlobals()
  })

  it.each([
    { preferred: 20, options: { mobileCap: 12 }, desktop: 20, mobile: 12 },
    { preferred: 50, options: { mobileCap: 20 }, desktop: 50, mobile: 20 },
    { preferred: 8, options: { mobileCap: 12 }, desktop: 8, mobile: 8 },
    { preferred: 50, options: { max: 30 }, desktop: 30, mobile: 30 },
  ])(
    'updates the page size across viewport changes with preference $preferred and options $options',
    async ({ preferred, options, desktop, mobile }) => {
      useSettingsStore().updateSetting('postsPerPage', preferred)
      const wrapper = createWrapper(options)
      expect(wrapper.text()).toBe(String(desktop))
      await nextTick()

      setWindowWidth(600)
      await nextTick()
      expect(wrapper.text()).toBe(String(mobile))

      setWindowWidth(1024)
      await nextTick()
      expect(wrapper.text()).toBe(String(desktop))
    }
  )

  it.each([768, 900])('applies the mobile cap strictly below breakpoint %i', async (breakpoint) => {
    const wrapper = createWrapper({ mobileCap: 12, mobileBreakpoint: breakpoint })
    await nextTick()

    setWindowWidth(breakpoint)
    await nextTick()
    expect(wrapper.text()).toBe('20')

    setWindowWidth(breakpoint - 1)
    await nextTick()
    expect(wrapper.text()).toBe('12')
  })

  it('keeps preference changes reactive after resizing', async () => {
    const wrapper = createWrapper({ mobileCap: 12, max: 50 })
    await nextTick()
    setWindowWidth(600)
    await nextTick()
    expect(wrapper.text()).toBe('12')

    useSettingsStore().updateSetting('postsPerPage', 8)
    await nextTick()
    expect(wrapper.text()).toBe('8')

    setWindowWidth(1024)
    useSettingsStore().updateSetting('postsPerPage', 100)
    await nextTick()
    expect(wrapper.text()).toBe('50')
  })
})
