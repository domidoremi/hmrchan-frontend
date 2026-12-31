import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import HomeContentsMenu from '../editions/HomeContentsMenu.vue'
import { createJournalTestI18n } from './journalTestI18n'
import { createScrollBehavior } from '@/router'

const routers: Router[] = []
beforeEach(() => vi.spyOn(window, 'scrollTo').mockImplementation(() => {}))
afterEach(async () => {
  for (const router of routers.splice(0)) await router.replace('/about')
  await flushPromises()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
  delete document.body.dataset['motion']
})

async function setup() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/',
        component: { template: '<div />' },
        meta: { viewKey: 'home', preserveScrollOnIntraViewNav: true },
      },
      { path: '/about', component: { template: '<div />' } },
    ],
    scrollBehavior: createScrollBehavior(),
  })
  routers.push(router)
  await router.push('/?source=contents')
  await router.isReady()
  const shell = document.createElement('div')
  shell.className = 'journal-shell'
  shell.innerHTML =
    '<header class="edition-header" style="top:12px"></header><section id="issue-film" tabindex="-1"></section>'
  document.body.append(shell)
  const header = shell.querySelector('header')!
  const target = shell.querySelector('section')!
  vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({ height: 60, bottom: 72 } as DOMRect)
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ top: 400 } as DOMRect)
  const wrapper = mount(HomeContentsMenu, {
    attachTo: shell,
    props: { sections: [{ id: target.id, label: 'Images' }] },
    global: { plugins: [createJournalTestI18n('en'), router], stubs: { JournalIcon: true } },
  })
  vi.spyOn(wrapper.get('summary').element, 'getBoundingClientRect').mockReturnValue({
    top: 680,
    bottom: 736,
  } as DOMRect)
  return { wrapper, target, router }
}

describe('Home contents menu', () => {
  it.each(['full', 'reduced'])(
    'aligns the next chapter directly below the floating header in %s motion',
    async (motion) => {
      document.body.dataset['motion'] = motion
      vi.stubGlobal('scrollY', 500)
      const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
      const { wrapper, target, router } = await setup()
      try {
        ;(wrapper.element as HTMLDetailsElement).open = true
        await wrapper.get('a').trigger('click')
        await flushPromises()
        expect(router.currentRoute.value.fullPath).toBe('/?source=contents#issue-film')
        expect(document.activeElement).toBe(target)
        expect((wrapper.element as HTMLDetailsElement).open).toBe(false)
        expect(scroll).toHaveBeenCalledWith({
          top: 828,
          behavior: motion === 'full' ? 'smooth' : 'instant',
        })
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('closes with Escape and returns focus to the summary', async () => {
    const { wrapper } = await setup()
    try {
      ;(wrapper.element as HTMLDetailsElement).open = true
      ;(wrapper.get('a').element as HTMLElement).focus()
      await wrapper.get('a').trigger('keydown', { key: 'Escape' })
      expect((wrapper.element as HTMLDetailsElement).open).toBe(false)
      expect(document.activeElement).toBe(wrapper.get('summary').element)
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
  ])('leaves modified link activation to the browser: %j', async (options) => {
    const { wrapper, target, router } = await setup()
    try {
      ;(wrapper.element as HTMLDetailsElement).open = true
      await wrapper.get('a').trigger('click', options)
      expect((wrapper.element as HTMLDetailsElement).open).toBe(true)
      expect(document.activeElement).not.toBe(target)
      expect(router.currentRoute.value.hash).toBe('')
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps the floating menu open while scrolling and updates the current chapter', async () => {
    const { wrapper } = await setup()
    try {
      ;(wrapper.element as HTMLDetailsElement).open = true
      await wrapper.trigger('toggle')
      expect((wrapper.element as HTMLElement).style.getPropertyValue('--contents-room')).not.toBe(
        ''
      )
      window.dispatchEvent(new Event('scroll'))
      expect((wrapper.element as HTMLDetailsElement).open).toBe(true)
      expect(wrapper.get('a').attributes('aria-current')).toBe('location')
      expect(wrapper.get('.contents-trigger-copy strong').text()).toBe('Images')
      expect((wrapper.element as HTMLElement).style.getPropertyValue('--contents-room')).toBe(
        '592px'
      )
    } finally {
      wrapper.unmount()
    }
  })

  it('places the trigger above mobile navigation and limits the panel above it', async () => {
    const { wrapper } = await setup()
    try {
      const dock = document.createElement('nav')
      dock.className = 'mobile-navigation'
      wrapper.element.parentElement!.append(dock)
      vi.spyOn(dock, 'getBoundingClientRect').mockReturnValue({ top: 684, height: 72 } as DOMRect)
      ;(wrapper.element as HTMLDetailsElement).open = true
      window.dispatchEvent(new Event('resize'))
      expect((wrapper.element as HTMLElement).style.getPropertyValue('--contents-bottom')).toBe(
        '100px'
      )
      expect((wrapper.element as HTMLDetailsElement).open).toBe(true)
    } finally {
      wrapper.unmount()
    }
  })

  it('dismisses when focus leaves the directory', async () => {
    const { wrapper, target } = await setup()
    try {
      ;(wrapper.element as HTMLDetailsElement).open = true
      await wrapper.trigger('focusout', { relatedTarget: target })
      expect((wrapper.element as HTMLDetailsElement).open).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('does not add another history entry when reopening the same chapter', async () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const { wrapper, target, router } = await setup()
    try {
      await wrapper.get('a').trigger('click')
      await flushPromises()
      vi.mocked(target.getBoundingClientRect).mockReturnValue({ top: 250 } as DOMRect)
      await wrapper.get('a').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.hash).toBe('#issue-film')
      expect(document.activeElement).toBe(target)
      expect(scroll).toHaveBeenLastCalledWith({ top: 178, behavior: 'instant' })
      router.back()
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/?source=contents')
    } finally {
      wrapper.unmount()
    }
  })

  it('leaves the directory usable when navigation is cancelled', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const { wrapper, target, router } = await setup()
    const removeGuard = router.beforeEach((to) => to.hash !== '#issue-film')
    try {
      ;(wrapper.element as HTMLDetailsElement).open = true
      await wrapper.get('a').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.hash).toBe('')
      expect((wrapper.element as HTMLDetailsElement).open).toBe(true)
      expect(document.activeElement).not.toBe(target)
      removeGuard()
      await wrapper.get('a').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.hash).toBe('#issue-film')
      expect(document.activeElement).toBe(target)
    } finally {
      removeGuard()
      wrapper.unmount()
    }
  })

  it.each(['newer navigation', 'unmount'])(
    'ignores a pending chapter click after %s',
    async (cancellation) => {
      const { wrapper, target, router } = await setup()
      let resume!: () => void
      const pending = new Promise<void>((resolve) => {
        resume = resolve
      })
      const removeGuard = router.beforeEach((to) => (to.hash === '#issue-film' ? pending : true))
      let unmounted = false
      const directory = wrapper.element as HTMLDetailsElement
      try {
        ;(wrapper.element as HTMLDetailsElement).open = true
        await wrapper.get('a').trigger('click')
        await flushPromises()
        if (cancellation === 'newer navigation') await router.push('/about')
        else {
          wrapper.unmount()
          unmounted = true
        }
        resume()
        await flushPromises()
        expect(document.activeElement).not.toBe(target)
        expect(directory.open).toBe(true)
      } finally {
        resume()
        removeGuard()
        if (!unmounted) wrapper.unmount()
      }
    }
  )
})
