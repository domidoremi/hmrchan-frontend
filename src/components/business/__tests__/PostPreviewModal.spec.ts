import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import PostPreviewModal from '../PostPreviewModal.vue'
import { ApiError, type PostDetailResponse, type PostListItem } from '@/api'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'
import { postCache } from '@/utils/cache'
import { useFocusTrap } from '@/composables/useFocusTrap'

const previewModalMocks = vi.hoisted(() => ({
  loadMock: vi.fn(),
  useCachedPostMock: vi.fn(),
  shouldUseStalePostDetailOnErrorMock: vi.fn(),
  dismissPanelMock: vi.fn(),
}))

vi.mock('@/composables/useCachedPosts', () => ({
  shouldUseStalePostDetailOnError: previewModalMocks.shouldUseStalePostDetailOnErrorMock,
  useCachedPost: (...args: unknown[]) => {
    previewModalMocks.useCachedPostMock(...args)
    return { load: previewModalMocks.loadMock }
  },
}))

vi.mock('@/utils/prefetch', () => ({
  prefetchPostDetail: vi.fn(),
}))

vi.mock('@/utils/bodyScrollLock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/bodyScrollLock')>()
  return {
    ...actual,
    lockBodyScroll: vi.fn(actual.lockBodyScroll),
    unlockBodyScroll: vi.fn(actual.unlockBodyScroll),
  }
})

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      common: {
        close: 'Close',
        loading: 'Loading',
        retry: 'Retry',
        error: 'Error',
      },
      post: {
        preview: 'Preview',
        viewDetail: 'View detail',
        noMedia: 'No media',
        views: 'views',
        likes: 'likes',
        subtitlesAvailable: 'Subtitles available',
      },
    },
  },
})

function createInitialPost(overrides: Partial<PostListItem> = {}): PostListItem {
  return {
    id: 'post-1',
    platform: 'twitter',
    title: 'Test post',
    content: 'Preview content',
    thumbnail_url: '/thumb.jpg',
    view_count: 100,
    like_count: 10,
    comment_count: 5,
    media_count: 0,
    external_links: [],
    ...overrides,
  }
}

function createDetailPost(id: string, variant: string, mediaCount: number): PostDetailResponse {
  return {
    id,
    platform: 'twitter',
    title: `${id} ${variant} title`,
    description: `${id} ${variant} full description`,
    view_count: 100,
    like_count: 10,
    comment_count: 5,
    media_count: mediaCount,
    created_at: '2026-12-17T00:00:00Z',
    external_links: [],
    media_files: Array.from({ length: mediaCount }, (_, index) => ({
      id: `${id}-${variant}-${index}`,
      file_path: `/uploads/${id}-${variant}-${index}.jpg`,
      file_type: 'image',
      stream_url: `/uploads/${id}-${variant}-${index}.jpg`,
      thumbnail_url: `/uploads/${id}-${variant}-${index}-thumb.jpg`,
      is_downloaded: true,
      created_at: '2026-12-17T00:00:00Z',
    })),
  }
}

const globalOptions = {
  plugins: [i18n],
  stubs: {
    teleport: true,
    transition: false,
    X: { template: '<span aria-hidden="true" />' },
    PostActionStrip: {
      props: ['postId', 'externalLinks', 'variant', 'replaceLinkedNavigation'],
      emits: ['internalNavigate'],
      template:
        '<button class="post-action-strip-stub" :data-links="JSON.stringify(externalLinks)" :data-replace-navigation="String(replaceLinkedNavigation)" @click="$emit(\'internalNavigate\', externalLinks[0]?.target_post_id)">linked post</button>',
    },
    VideoPlayer: {
      props: ['src'],
      setup(_props: unknown, { expose }: { expose: (exposed: object) => void }) {
        expose({ dismissPanel: previewModalMocks.dismissPanelMock })
      },
      template: '<div><video :src="src" /><div role="slider"><span /></div></div>',
    },
  },
}

let wrappers: Pick<VueWrapper, 'exists' | 'unmount'>[] = []

function createWrapper(initialPost: PostListItem, postId: string | null = null, isOpen = true) {
  const previewProps = {
    isOpen,
    postId,
    initialPost,
    initialThumbnailSrc: initialPost.thumbnail_url,
  }
  // Keep an explicit undefined thumbnail available to the runtime fallback.
  const props: Omit<InstanceType<typeof PostPreviewModal>['$props'], 'initialThumbnailSrc'> =
    previewProps

  const wrapper = mount(PostPreviewModal, {
    attachTo: document.body,
    props,
    global: globalOptions,
  })
  wrappers.push(wrapper)
  return wrapper
}

function createConditionalPreviewHost() {
  const Host = defineComponent({
    components: { PostPreviewModal },
    setup() {
      return { isOpen: ref(false), initialPost: createInitialPost() }
    },
    template: `
      <div>
        <button type="button" class="preview-trigger" @click="isOpen = true">Open preview</button>
        <PostPreviewModal
          v-if="isOpen"
          v-model:isOpen="isOpen"
          :post-id="null"
          :initial-post="initialPost"
        />
      </div>
    `,
  })
  const wrapper = mount(Host, { attachTo: document.body, global: globalOptions })
  wrappers.push(wrapper)
  return wrapper
}

describe('PostPreviewModal', () => {
  beforeEach(() => {
    previewModalMocks.loadMock.mockReset()
    previewModalMocks.dismissPanelMock.mockReset().mockReturnValue(false)
    vi.spyOn(postCache, 'getPostEntity').mockResolvedValue(undefined)
    vi.mocked(lockBodyScroll).mockClear()
    vi.mocked(unlockBodyScroll).mockClear()
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  })

  afterEach(async () => {
    wrappers.forEach((wrapper) => {
      if (wrapper.exists()) wrapper.unmount()
    })
    wrappers = []
    await nextTick()
    await nextTick()
    // Drain test-owned locks even when a failed ownership assertion leaves one held.
    for (
      let remainingLocks = vi.mocked(lockBodyScroll).mock.calls.length;
      remainingLocks > 0;
      remainingLocks -= 1
    ) {
      unlockBodyScroll()
    }
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  describe('keyboard focus containment', () => {
    const frames = new Map<number, FrameRequestCallback>()
    let frameId = 0

    beforeEach(() => {
      frames.clear()
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        frames.set(++frameId, callback)
        return frameId
      })
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
        frames.delete(id)
      })
      vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
        this: HTMLElement
      ) {
        return this.isConnected && getComputedStyle(this).display !== 'none'
          ? this.parentElement
          : null
      })
      previewModalMocks.loadMock.mockResolvedValue({
        data: createDetailPost('post-1', 'live', 0),
        fromCache: false,
      })
    })

    async function flushFrame() {
      await nextTick()
      for (const [id, callback] of [...frames]) {
        if (frames.delete(id)) callback(0)
      }
      await nextTick()
    }

    function pressTab(shiftKey = false) {
      const event = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey,
        bubbles: true,
        cancelable: true,
      })
      document.activeElement?.dispatchEvent(event)
      return event
    }

    it.each([
      {
        layout: 'mobile',
        start: '.post-preview-panel',
        shiftKey: false,
        target: '.post-preview-handle',
      },
      {
        layout: 'mobile',
        start: '.post-preview-panel',
        shiftKey: true,
        target: '.post-preview-cta',
      },
      {
        layout: 'mobile',
        start: '.post-preview-cta',
        shiftKey: false,
        target: '.post-preview-handle',
      },
      {
        layout: 'mobile',
        start: '.post-preview-handle',
        shiftKey: true,
        target: '.post-preview-cta',
      },
      {
        layout: 'desktop',
        start: '.post-preview-panel',
        shiftKey: false,
        target: '.post-preview-close-icon',
      },
      {
        layout: 'desktop',
        start: '.post-preview-panel',
        shiftKey: true,
        target: '.post-preview-cta',
      },
      {
        layout: 'desktop',
        start: '.post-preview-cta',
        shiftKey: false,
        target: '.post-preview-close-icon',
      },
      {
        layout: 'desktop',
        start: '.post-preview-close-icon',
        shiftKey: true,
        target: '.post-preview-cta',
      },
    ])(
      'cycles Tab on $layout from $start (shift=$shiftKey)',
      async ({ layout, start, shiftKey, target }) => {
        const wrapper = createWrapper(createInitialPost(), 'post-1')
        await flushPromises()
        // Model the desktop breakpoint, where the drag handle is hidden.
        if (layout === 'desktop')
          wrapper.get<HTMLElement>('.post-preview-handle').element.style.display = 'none'
        wrapper.get<HTMLElement>(start).element.focus()

        const event = pressTab(shiftKey)

        expect(document.activeElement === wrapper.get(target).element).toBe(true)
        expect(event.defaultPrevented).toBe(true)
      }
    )

    it('returns focus to the preview after focus moves to the background', async () => {
      const background = document.createElement('button')
      document.body.append(background)
      const wrapper = createWrapper(createInitialPost(), 'post-1')
      await flushPromises()
      expect(document.activeElement).toBe(wrapper.get('.post-preview-panel').element)

      background.focus()
      await flushFrame()

      expect(document.activeElement === wrapper.get('.post-preview-handle').element).toBe(true)
    })

    it.each(['close', 'unmount'] as const)(
      'releases Tab and pending focus recovery after %s',
      async (dismissal) => {
        const trigger = document.createElement('button')
        document.body.append(trigger)
        trigger.focus()
        const wrapper = createWrapper(createInitialPost(), 'post-1')
        await flushPromises()
        trigger.focus()

        if (dismissal === 'close') await wrapper.setProps({ isOpen: false })
        else wrapper.unmount()
        await flushFrame()

        expect(document.activeElement).toBe(trigger)
        expect(pressTab().defaultPrevented).toBe(false)
      }
    )

    it('yields focus to a nested trap and resumes after it closes', async () => {
      const wrapper = createWrapper(createInitialPost(), 'post-1')
      await flushPromises()
      const closeButton = wrapper.get<HTMLButtonElement>('.post-preview-close-icon').element
      closeButton.focus()
      const nested = mount(
        defineComponent({
          setup() {
            const container = ref<HTMLElement | null>(null)
            useFocusTrap(container, () => true)
            return { container }
          },
          template:
            '<section ref="container" tabindex="-1"><button class="nested-first">First</button><button class="nested-last">Last</button></section>',
        }),
        { attachTo: document.body }
      )
      wrappers.push(nested)
      await flushFrame()
      expect(document.activeElement).toBe(nested.get('.nested-first').element)
      nested.get<HTMLButtonElement>('.nested-last').element.focus()

      const event = pressTab()
      await flushFrame()

      expect(event.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(nested.get('.nested-first').element)
      nested.unmount()
      await flushFrame()
      expect(document.activeElement).toBe(closeButton)
      wrapper.get<HTMLButtonElement>('.post-preview-cta').element.focus()
      expect(pressTab().defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(wrapper.get('.post-preview-handle').element)
    })

    it('leaves Tab and focus inside another open native dialog', async () => {
      createWrapper(createInitialPost(), 'post-1')
      await flushPromises()
      const dialog = document.createElement('dialog')
      dialog.open = true
      const control = document.createElement('button')
      dialog.append(control)
      document.body.append(dialog)
      control.focus()
      await flushFrame()

      const event = pressTab()
      await flushFrame()

      expect(event.defaultPrevented).toBe(false)
      expect(document.activeElement).toBe(control)
    })
  })

  it('dismisses the video panel before stepping back through preview history', async () => {
    previewModalMocks.loadMock.mockResolvedValueOnce({
      data: {
        ...createInitialPost(),
        media_files: [{ id: 'clip', file_type: 'video', stream_url: '/uploads/preview.mp4' }],
      },
      fromCache: false,
    })
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const wrapper = createWrapper(createInitialPost(), 'post-1')
    await vi.waitFor(() => expect(wrapper.find('video').exists()).toBe(true))
    previewModalMocks.dismissPanelMock.mockReturnValueOnce(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    expect(previewModalMocks.dismissPanelMock).toHaveBeenCalledOnce()
    expect(back).not.toHaveBeenCalled()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    expect(back).toHaveBeenCalledOnce()
    await wrapper.get('.post-preview-close-icon').trigger('click')
    expect(back).toHaveBeenCalledOnce()
  })

  it.each([
    { repeat: true },
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { shiftKey: true },
  ])('ignores modified or repeated Escape: %j', (options) => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    createWrapper(createInitialPost())
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
      ...options,
    })
    window.dispatchEvent(event)
    expect(back).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it.each([
    { isComposing: true, keyCode: 27 },
    { isComposing: false, keyCode: 229 },
  ])('leaves Escape to the input method ($isComposing, $keyCode)', (eventInit) => {
    const historyBack = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const wrapper = createWrapper(createInitialPost())
    const event = new KeyboardEvent('keydown', {
      ...eventInit,
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    })

    window.dispatchEvent(event)

    expect(historyBack).not.toHaveBeenCalled()
    expect(wrapper.emitted('update:isOpen')).toBeUndefined()
    expect(event.defaultPrevented).toBe(false)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(historyBack).toHaveBeenCalledOnce()
  })

  it('omits an invalid publication date without leaving an empty pill', () => {
    const wrapper = createWrapper(createInitialPost({ published_at: 'not-a-date' }))
    const labels = wrapper.findAll('.post-preview-meta-pill').map((pill) => pill.text())

    expect(labels).toEqual(['X', '100 views', '10 likes'])
  })

  it('keeps the preview open when an inner control consumes Escape', () => {
    const historyBack = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const wrapper = createWrapper(createInitialPost())
    const control = wrapper.get('button').element
    control.addEventListener('keydown', (event) => event.preventDefault(), { once: true })
    const escape = () =>
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })

    control.dispatchEvent(escape())
    expect(historyBack).not.toHaveBeenCalled()
    expect(wrapper.emitted('update:isOpen')).toBeUndefined()

    control.dispatchEvent(escape())
    expect(historyBack).toHaveBeenCalledOnce()
  })

  it('leaves video seeking to the player while allowing a header drag to dismiss', async () => {
    previewModalMocks.loadMock.mockResolvedValueOnce({
      data: {
        ...createInitialPost(),
        media_files: [{ id: 'clip', file_type: 'video', stream_url: '/uploads/preview.mp4' }],
      },
      fromCache: false,
    })
    const historyBack = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const wrapper = createWrapper(createInitialPost(), 'post-1')
    await vi.waitFor(() => expect(wrapper.find('[role="slider"] span').exists()).toBe(true))
    const sheet = wrapper.get<HTMLElement>('.post-preview-sheet')
    const drag = async (selector: string) => {
      const pointer = { pointerId: 1, pointerType: 'touch', isPrimary: true, bubbles: true }
      const target = wrapper.get(selector).element
      target.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, clientY: 100 }))
      sheet.element.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientY: 350 }))
      sheet.element.dispatchEvent(new PointerEvent('pointerup', { ...pointer, clientY: 350 }))
      await nextTick()
    }

    await drag('[role="slider"] span')
    expect(historyBack).not.toHaveBeenCalled()
    expect(sheet.element.style.getPropertyValue('--sheet-drag-y')).toBe('0px')
    await drag('.post-preview-heading')
    expect(historyBack).toHaveBeenCalledOnce()
  })

  it('keeps the original drag when another touch moves, ends or cancels', async () => {
    const historyBack = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const wrapper = createWrapper(createInitialPost())
    const sheet = wrapper.get<HTMLElement>('.post-preview-sheet').element
    const heading = wrapper.get('.post-preview-heading').element
    const handle = wrapper.get('.post-preview-handle').element
    const touch = (target: Element, type: string, pointerId: number, clientY: number) => {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerType: 'touch',
          isPrimary: pointerId === 1,
          pointerId,
          clientY,
        })
      )
    }

    touch(heading, 'pointerdown', 1, 100)
    touch(sheet, 'pointermove', 1, 120)
    touch(handle, 'pointerdown', 2, 50)
    touch(sheet, 'pointermove', 2, 260)
    touch(sheet, 'pointerup', 2, 260)
    await nextTick()
    expect(historyBack).not.toHaveBeenCalled()
    expect(sheet.style.getPropertyValue('--sheet-drag-y')).toBe('20px')

    touch(sheet, 'pointercancel', 3, 100)
    touch(sheet, 'pointermove', 1, 160)
    await nextTick()
    expect(sheet.style.getPropertyValue('--sheet-drag-y')).toBe('60px')
    touch(sheet, 'pointercancel', 1, 160)
    await nextTick()
    expect(sheet.style.getPropertyValue('--sheet-drag-y')).toBe('0px')
    expect(sheet.classList.contains('is-dragging')).toBe(false)

    touch(handle, 'pointerdown', 2, 50)
    touch(sheet, 'pointermove', 2, 260)
    touch(sheet, 'pointerup', 2, 260)
    expect(historyBack).not.toHaveBeenCalled()
  })

  it('ignores the click after a short drag but accepts keyboard activation', () => {
    const historyBack = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const wrapper = createWrapper(createInitialPost())
    const handle = wrapper.get('.post-preview-handle').element
    const pointer = { pointerId: 1, pointerType: 'mouse', bubbles: true }
    handle.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, clientY: 100 }))
    handle.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientY: 125 }))
    handle.dispatchEvent(new PointerEvent('pointerup', { ...pointer, clientY: 125 }))
    handle.dispatchEvent(new MouseEvent('click', { detail: 1 }))
    expect(historyBack).not.toHaveBeenCalled()

    handle.dispatchEvent(new MouseEvent('click', { detail: 0 }))
    expect(historyBack).toHaveBeenCalledOnce()
  })

  it('preserves another scroll lock when mounted closed and unmounted', () => {
    lockBodyScroll()
    const wrapper = createWrapper(createInitialPost(), null, false)

    expect(unlockBodyScroll).not.toHaveBeenCalled()
    expect(document.body.style.position).toBe('fixed')

    wrapper.unmount()

    expect(unlockBodyScroll).not.toHaveBeenCalled()
    expect(document.documentElement.style.overflow).toBe('hidden')

    unlockBodyScroll()
    expect(document.body.style.position).toBe('')
  })

  it('releases only its own scroll lock across the close watcher and unmount', async () => {
    lockBodyScroll()
    const wrapper = createWrapper(createInitialPost())

    await wrapper.setProps({ isOpen: false })
    await nextTick()

    expect(unlockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.body.style.position).toBe('fixed')

    wrapper.unmount()

    expect(unlockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.documentElement.style.overflow).toBe('hidden')

    unlockBodyScroll()
    expect(document.body.style.position).toBe('')
  })

  it.each([
    { outcome: 'success', focus: 'retry button' },
    { outcome: 'failure', focus: 'retry button' },
    { outcome: 'success', focus: 'another control' },
    { outcome: 'failure', focus: 'another control' },
    { outcome: 'success', focus: 'control selected while pending' },
    { outcome: 'failure', focus: 'control selected while pending' },
  ])(
    'preserves the current focus owner during retry ($focus, $outcome)',
    async ({ outcome, focus }) => {
      const retryLoad = Promise.withResolvers<{ data: PostDetailResponse; fromCache: boolean }>()
      const fresh = createDetailPost('post-1', 'fresh', 0)
      previewModalMocks.loadMock
        .mockRejectedValueOnce(new Error('offline'))
        .mockReturnValueOnce(retryLoad.promise)
      const wrapper = createWrapper(createInitialPost(), 'post-1')
      await flushPromises()

      const retryButton = wrapper.get<HTMLButtonElement>('.post-preview-error button')
      const panel = wrapper.get<HTMLElement>('.post-preview-panel').element
      const closeButton = wrapper.get<HTMLButtonElement>('.post-preview-close-icon').element
      const initialFocus = focus === 'another control' ? closeButton : retryButton.element
      initialFocus.focus()
      expect(document.activeElement).toBe(initialFocus)

      await retryButton.trigger('click')
      await flushPromises()
      const focusAfterRetry = document.activeElement
      if (focus === 'control selected while pending') closeButton.focus()
      const pendingFocus = document.activeElement
      const pendingError = wrapper.find('.post-preview-error').exists()

      if (outcome === 'success') retryLoad.resolve({ data: fresh, fromCache: false })
      else retryLoad.reject(new Error('still offline'))
      await flushPromises()

      expect(previewModalMocks.loadMock).toHaveBeenCalledTimes(2)
      expect(pendingError).toBe(false)
      const initialExpectedFocus = focus === 'another control' ? closeButton : panel
      expect(focusAfterRetry === initialExpectedFocus).toBe(true)
      const expectedFocus = focus === 'retry button' ? panel : closeButton
      expect(pendingFocus === expectedFocus).toBe(true)
      expect(document.activeElement === expectedFocus).toBe(true)
      expect(wrapper.find('.post-preview-error').exists()).toBe(outcome === 'failure')
      expect(wrapper.get('.post-preview-content').text()).toContain(
        outcome === 'success' ? fresh.description : 'still offline'
      )
    }
  )

  it('restores focus without requesting scroll when the preview closes', async () => {
    previewModalMocks.loadMock.mockReset()
    const trigger = document.createElement('button')
    trigger.type = 'button'
    document.body.appendChild(trigger)
    const triggerFocus = vi.spyOn(trigger, 'focus')
    trigger.focus()
    triggerFocus.mockClear()

    const wrapper = createWrapper(createInitialPost(), 'post-1')
    await Promise.resolve()
    await Promise.resolve()

    await wrapper.setProps({ isOpen: false })
    await Promise.resolve()
    await Promise.resolve()

    expect(triggerFocus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })

    wrapper.unmount()
    await nextTick()

    expect(triggerFocus).toHaveBeenCalledTimes(1)
    trigger.remove()
  })

  it.each(['close', 'unmount'] as const)(
    'restores the original trigger after switching posts and %s',
    async (dismissal) => {
      previewModalMocks.loadMock.mockImplementation((id: string) =>
        Promise.resolve({ data: createDetailPost(id, 'live', 0), fromCache: false })
      )
      const trigger = document.createElement('button')
      document.body.appendChild(trigger)
      trigger.focus()
      const wrapper = createWrapper(createInitialPost(), 'post-1')

      try {
        await flushPromises()
        const closeButton = wrapper.get<HTMLButtonElement>('.post-preview-close-icon').element
        closeButton.focus()
        expect(document.activeElement).toBe(closeButton)

        await wrapper.setProps({
          postId: 'post-2',
          initialPost: createInitialPost({ id: 'post-2' }),
        })
        await flushPromises()
        expect(wrapper.get('.post-preview-heading').text()).toBe('post-2 live title')

        if (dismissal === 'close') {
          await wrapper.setProps({ isOpen: false })
          await nextTick()
        } else {
          wrapper.unmount()
        }

        expect(document.activeElement).toBe(trigger)
      } finally {
        wrapper.unmount()
        trigger.remove()
      }
    }
  )

  it('returns focus to the current opener on every preview opening', async () => {
    previewModalMocks.loadMock.mockImplementation((id: string) =>
      Promise.resolve({ data: createDetailPost(id, 'live', 0), fromCache: false })
    )
    const triggers = [document.createElement('button'), document.createElement('button')]
    document.body.append(...triggers)
    const wrapper = createWrapper(createInitialPost(), null, false)

    try {
      for (const [index, trigger] of triggers.entries()) {
        trigger.focus()
        await wrapper.setProps({ isOpen: true, postId: `post-${index + 1}` })
        await flushPromises()
        expect(document.activeElement).toBe(wrapper.get('.post-preview-panel').element)

        await wrapper.setProps({ isOpen: false })
        await nextTick()
        expect(document.activeElement).toBe(trigger)
      }
    } finally {
      wrapper.unmount()
      triggers.forEach((trigger) => trigger.remove())
    }
  })

  it('restores trigger focus when history closes a preview mounted with v-if and v-model', async () => {
    const wrapper = createConditionalPreviewHost()
    const trigger = wrapper.get<HTMLButtonElement>('.preview-trigger').element
    trigger.focus()
    const triggerFocus = vi.spyOn(trigger, 'focus')
    const historyBack = vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.dispatchEvent(new PopStateEvent('popstate'))
    })

    await wrapper.get('.preview-trigger').trigger('click')
    await nextTick()

    expect(document.activeElement).toBe(wrapper.get('.post-preview-panel').element)

    await wrapper.get('.post-preview-close-icon').trigger('click')
    await nextTick()

    expect(historyBack).toHaveBeenCalledTimes(1)
    expect(wrapper.findComponent(PostPreviewModal).exists()).toBe(false)
    expect(triggerFocus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
    expect(document.activeElement).toBe(trigger)
  })

  it('closes and releases body scroll before linked-post navigation continues', async () => {
    lockBodyScroll()
    const routerState = { back: '/explore', current: '/explore', position: 2 }
    window.history.replaceState(routerState, '')
    const targetPostId = '01890f47-6a35-7cc4-8a2d-7f5b56c9e002'
    previewModalMocks.loadMock.mockResolvedValueOnce({
      data: {
        ...createInitialPost(),
        description: 'Detail',
        created_at: '',
        external_links: [
          {
            platform: 'youtube',
            url: 'https://youtu.be/linked',
            target_post_id: targetPostId,
          },
        ],
      },
      fromCache: false,
    })
    const wrapper = createWrapper(createInitialPost(), 'post-1')
    await vi.waitFor(() =>
      expect(wrapper.find('.post-action-strip-stub').attributes('data-links')).toContain(
        targetPostId
      )
    )
    expect(document.body.style.position).toBe('fixed')
    expect(window.history.state).toMatchObject({ ...routerState, __postPreviewModal: true })
    expect(wrapper.find('.post-action-strip-stub').attributes('data-replace-navigation')).toBe(
      'true'
    )
    const historyBack = vi.spyOn(window.history, 'back')

    wrapper
      .find('.post-action-strip-stub')
      .element.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(wrapper.emitted('update:isOpen')).toEqual([[false]])
    expect(unlockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.body.style.position).toBe('fixed')
    expect(window.history.state).toEqual(routerState)
    expect(historyBack).not.toHaveBeenCalled()

    await wrapper.setProps({ isOpen: false })
    await nextTick()

    expect(unlockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.documentElement.style.overflow).toBe('hidden')

    wrapper.unmount()

    expect(unlockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.body.style.position).toBe('fixed')

    unlockBodyScroll()
    expect(document.body.style.position).toBe('')
    expect(document.documentElement.style.overflow).toBe('')
  })

  it.each([
    {
      selectionOutcome: 'preserves a valid media selection',
      selectedIndex: 1,
      refreshedMediaCount: 3,
      expectedIndex: 1,
    },
    {
      selectionOutcome: 'clamps a selection when the gallery shrinks',
      selectedIndex: 2,
      refreshedMediaCount: 2,
      expectedIndex: 1,
    },
    {
      selectionOutcome: 'clears a selection when the gallery becomes empty',
      selectedIndex: 2,
      refreshedMediaCount: 0,
      expectedIndex: 0,
    },
  ])(
    'shows cached detail before refresh and $selectionOutcome',
    async ({ selectedIndex, refreshedMediaCount, expectedIndex }) => {
      const cached = createDetailPost('post-1', 'cached', 3)
      const fresh = createDetailPost('post-1', 'fresh', refreshedMediaCount)
      const refresh = Promise.withResolvers<{ data: PostDetailResponse; fromCache: boolean }>()
      vi.mocked(postCache.getPostEntity).mockResolvedValue(cached)
      previewModalMocks.loadMock.mockReturnValue(refresh.promise)

      const wrapper = createWrapper(createInitialPost(), 'post-1')
      await flushPromises()

      expect(wrapper.get('.post-preview-text').text()).toBe(cached.description)
      expect(wrapper.findAll('.post-preview-thumb')).toHaveLength(3)
      expect(wrapper.get('.post-preview-media-item').attributes('src')).toBe(
        '/uploads/post-1-cached-0.jpg'
      )

      const selectedThumbnail = wrapper.get(`.post-preview-thumb:nth-child(${selectedIndex + 1})`)
      await selectedThumbnail.trigger('click')
      expect(selectedThumbnail.attributes('aria-pressed')).toBe('true')
      expect(wrapper.get('.post-preview-media-item').attributes('src')).toBe(
        `/uploads/post-1-cached-${selectedIndex}.jpg`
      )

      refresh.resolve({ data: fresh, fromCache: false })
      await flushPromises()

      expect(wrapper.get('.post-preview-text').text()).toBe(fresh.description)
      expect(wrapper.findAll('.post-preview-thumb')).toHaveLength(refreshedMediaCount)
      expect(
        wrapper
          .findAll('.post-preview-thumb[aria-pressed="true"]')
          .map((thumbnail) => thumbnail.attributes('aria-label'))
      ).toEqual(refreshedMediaCount === 0 ? [] : [`Preview ${expectedIndex + 1}`])
      expect(wrapper.get('.post-preview-media-item').attributes('src')).toBe(
        refreshedMediaCount === 0 ? '/thumb.jpg' : `/uploads/post-1-fresh-${expectedIndex}.jpg`
      )
    }
  )

  it('keeps the selected media by id when a refresh removes an earlier item', async () => {
    const cached = createDetailPost('post-1', 'cached', 3)
    const fresh = createDetailPost('post-1', 'fresh', 2)
    fresh.media_files = fresh.media_files?.map((media, index) => ({
      ...media,
      id: `post-1-cached-${index + 1}`,
    }))
    const refresh = Promise.withResolvers<{ data: PostDetailResponse; fromCache: boolean }>()
    vi.mocked(postCache.getPostEntity).mockResolvedValue(cached)
    previewModalMocks.loadMock.mockReturnValue(refresh.promise)

    const wrapper = createWrapper(createInitialPost(), 'post-1')
    await flushPromises()
    await wrapper.get('.post-preview-thumb:nth-child(2)').trigger('click')
    refresh.resolve({ data: fresh, fromCache: false })
    await flushPromises()

    expect(
      wrapper
        .findAll('.post-preview-thumb[aria-pressed="true"]')
        .map((btn) => btn.attributes('aria-label'))
    ).toEqual(['Preview 1'])
    expect(wrapper.get('.post-preview-media-item').attributes('src')).toBe(
      '/uploads/post-1-fresh-0.jpg'
    )
  })

  it.each([
    { pendingStage: 'cache', change: 'switching posts' },
    { pendingStage: 'cache', change: 'closing and reopening' },
    { pendingStage: 'network', change: 'switching posts' },
    { pendingStage: 'network', change: 'closing and reopening' },
  ] as const)(
    'keeps the current detail when an old $pendingStage result resolves after $change',
    async ({ pendingStage, change }) => {
      const oldCached = createDetailPost('post-a', 'cached', 3)
      const oldFresh = createDetailPost('post-a', 'fresh', 3)
      const currentCached = createDetailPost('post-b', 'cached', 2)
      const currentFresh = createDetailPost('post-b', 'fresh', 2)
      const cacheRead = Promise.withResolvers<PostDetailResponse>()
      const refresh = Promise.withResolvers<{ data: PostDetailResponse; fromCache: boolean }>()
      let oldSignal: AbortSignal | undefined
      vi.mocked(postCache.getPostEntity).mockImplementation((id) => {
        if (id === 'post-a') {
          return pendingStage === 'cache' ? cacheRead.promise : Promise.resolve(oldCached)
        }
        return Promise.resolve(id === 'post-b' ? currentCached : undefined)
      })
      previewModalMocks.loadMock.mockImplementation(
        (id: string, options: { signal?: AbortSignal }) => {
          if (id === 'post-a') {
            oldSignal = options.signal
            return refresh.promise
          }
          return Promise.resolve({ data: currentFresh, fromCache: false })
        }
      )

      const wrapper = createWrapper(createInitialPost({ id: 'post-a' }), 'post-a')
      await flushPromises()
      expect(postCache.getPostEntity).toHaveBeenCalledWith('post-a')
      expect(previewModalMocks.loadMock.mock.calls.map(([id]) => id)).toEqual(
        pendingStage === 'cache' ? [] : ['post-a']
      )

      if (change === 'closing and reopening') {
        await wrapper.setProps({ isOpen: false })
        await flushPromises()
      }
      await wrapper.setProps({
        isOpen: true,
        postId: 'post-b',
        initialPost: createInitialPost({ id: 'post-b', title: 'Post B summary' }),
        initialThumbnailSrc: '/post-b-thumb.jpg',
      })
      await flushPromises()

      expect(wrapper.get('.post-preview-text').text()).toBe(currentFresh.description)
      expect(wrapper.get('.post-preview-media-item').attributes('src')).toBe(
        '/uploads/post-b-fresh-0.jpg'
      )
      expect(oldSignal?.aborted).toBe(pendingStage === 'network' ? true : undefined)

      if (pendingStage === 'cache') cacheRead.resolve(oldCached)
      else refresh.resolve({ data: oldFresh, fromCache: false })
      await flushPromises()

      expect(wrapper.get('.post-preview-text').text()).toBe(currentFresh.description)
      expect(wrapper.get('.post-preview-heading').text()).toContain('post-b fresh title')
      expect(wrapper.get('.post-preview-media-item').attributes('src')).toBe(
        '/uploads/post-b-fresh-0.jpg'
      )
      expect(previewModalMocks.loadMock.mock.calls.map(([id]) => id)).toEqual(
        pendingStage === 'cache' ? ['post-b'] : ['post-a', 'post-b']
      )
    }
  )

  it.each([
    [404, false],
    [404, true],
    [410, false],
    [410, true],
  ] as const)(
    'keeps rendering the initial summary when detail fetch returns %i (cached: %s)',
    async (status, cached) => {
      vi.mocked(postCache.getPostEntity).mockResolvedValue(
        cached ? createDetailPost('post-1', 'cached', 3) : undefined
      )
      previewModalMocks.loadMock.mockRejectedValueOnce(new ApiError('Post not found', status))

      const wrapper = createWrapper(createInitialPost(), 'post-1')

      expect(previewModalMocks.useCachedPostMock).toHaveBeenCalledWith(expect.any(Function), {
        revalidate: true,
        shouldUseStaleOnError: previewModalMocks.shouldUseStalePostDetailOnErrorMock,
      })

      await flushPromises()

      expect(wrapper.find('.post-preview-error').exists()).toBe(false)
      expect(wrapper.find('.post-preview-heading').text()).toContain('Test post')
      expect(wrapper.find('.post-preview-text').text()).toContain('Preview content')

      wrapper.unmount()
    }
  )

  it('revalidates cached summary links with detail and falls back to list links on failure', async () => {
    const listLinks = [{ platform: 'youtube' as const, url: 'https://youtu.be/list' }]
    const detailLinks = [{ platform: 'tiktok' as const, url: 'https://tiktok.com/detail' }]
    previewModalMocks.loadMock.mockResolvedValueOnce({
      data: {
        ...createInitialPost(),
        description: 'Detail',
        created_at: '',
        external_links: detailLinks,
      },
      fromCache: false,
    })

    const detailWrapper = createWrapper(createInitialPost({ external_links: listLinks }), 'post-1')
    expect(detailWrapper.find('.post-action-strip-stub').attributes('data-links')).toBe(
      JSON.stringify(listLinks)
    )
    await vi.waitFor(() =>
      expect(detailWrapper.find('.post-action-strip-stub').attributes('data-links')).toBe(
        JSON.stringify(detailLinks)
      )
    )
    expect(previewModalMocks.loadMock).toHaveBeenCalledWith(
      'post-1',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    detailWrapper.unmount()

    previewModalMocks.loadMock.mockResolvedValueOnce({
      data: {
        ...createInitialPost(),
        description: 'Cached summary',
        created_at: '',
        external_links: [],
      },
      fromCache: true,
    })
    const staleWrapper = createWrapper(createInitialPost({ external_links: listLinks }), 'post-1')
    await vi.waitFor(() => expect(previewModalMocks.loadMock).toHaveBeenCalledTimes(2))
    expect(staleWrapper.find('.post-action-strip-stub').attributes('data-links')).toBe(
      JSON.stringify(listLinks)
    )
    staleWrapper.unmount()

    previewModalMocks.loadMock.mockRejectedValueOnce(new Error('offline'))
    const fallbackWrapper = createWrapper(
      createInitialPost({ external_links: listLinks }),
      'post-1'
    )
    await vi.waitFor(() => expect(fallbackWrapper.find('.post-preview-error').exists()).toBe(true))
    expect(fallbackWrapper.find('.post-action-strip-stub').attributes('data-links')).toBe(
      JSON.stringify(listLinks)
    )
    fallbackWrapper.unmount()
  })

  it('treats an explicit empty detail link array as authoritative', async () => {
    previewModalMocks.loadMock.mockResolvedValueOnce({
      data: {
        ...createInitialPost(),
        description: 'Detail',
        created_at: '',
        external_links: [],
      },
      fromCache: false,
    })
    const wrapper = createWrapper(
      createInitialPost({
        external_links: [{ platform: 'youtube', url: 'https://youtu.be/list' }],
      }),
      'post-1'
    )

    await vi.waitFor(() =>
      expect(wrapper.find('.post-action-strip-stub').attributes('data-links')).toBe('[]')
    )
    wrapper.unmount()
  })

  it('renders media section when thumbnail is available (even if media_count is 0)', () => {
    previewModalMocks.loadMock.mockReset()
    const wrapper = createWrapper(
      createInitialPost({
        media_count: 0,
        file_count: 1,
      })
    )

    expect(wrapper.find('.post-preview-media').exists()).toBe(true)
    expect(wrapper.find('.post-preview-media-item').exists()).toBe(true)
    expect(wrapper.find('.post-preview-media-item').attributes('fetchpriority')).toBe('auto')
    expect(wrapper.find('.post-preview-media-backdrop').attributes('fetchpriority')).toBe('low')
    expect(wrapper.find('.post-preview-content').text()).toContain('Test post')

    wrapper.unmount()
  })

  it('keeps media section when media exists and thumbnail is used as placeholder', () => {
    previewModalMocks.loadMock.mockReset()
    const wrapper = createWrapper(
      createInitialPost({
        media_count: 2,
        file_count: 2,
      })
    )

    expect(wrapper.find('.post-preview-media').exists()).toBe(true)
    expect(wrapper.find('.post-preview-media-item').exists()).toBe(true)
    expect(wrapper.find('.post-preview-media-item').attributes('fetchpriority')).toBe('auto')
    expect(wrapper.find('.post-preview-media-backdrop').attributes('fetchpriority')).toBe('low')

    wrapper.unmount()
  })
})
