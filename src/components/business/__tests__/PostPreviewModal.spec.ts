import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import PostPreviewModal from '../PostPreviewModal.vue'
import Dialog from '@/components/ui/Dialog.vue'
import { ApiError, postService, type PostDetailResponse, type PostListItem } from '@/api'
import vClickOutside from '@/directives/clickOutside'
import en from '@/i18n/locales/en.json'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'
import { postCache } from '@/utils/cache'
import { prefetchPostDetail } from '@/utils/prefetch'

vi.mock('@/utils/cache', () => ({
  postCache: {
    getPostEntity: vi.fn(),
    setPostEntity: vi.fn(),
    deletePostEntity: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('@/utils/prefetch', () => ({
  prefetchPostDetail: vi.fn(),
}))

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api')
  return {
    ...actual,
    postService: { ...actual.postService, getPost: vi.fn() },
  }
})

const getPost = vi.mocked(postService.getPost)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      video: en.video,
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

function createDetail(overrides: Partial<PostDetailResponse> = {}): PostDetailResponse {
  return {
    id: 'post-1',
    platform: 'twitter',
    description: 'Detail',
    created_at: '',
    view_count: 100,
    like_count: 10,
    comment_count: 5,
    media_count: 0,
    external_links: [],
    ...overrides,
  }
}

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

  return mount(PostPreviewModal, {
    attachTo: document.body,
    props,
    global: {
      plugins: [i18n],
      directives: { 'click-outside': vClickOutside },
      stubs: {
        teleport: true,
        transition: false,
        X: { template: '<span aria-hidden="true" />' },
        PostActionStrip: {
          props: ['postId', 'externalLinks', 'variant', 'shareMedia'],
          emits: ['internalNavigate'],
          template:
            '<button class="post-action-strip-stub" :data-media="shareMedia?.id" :data-links="JSON.stringify(externalLinks)" @click="$emit(\'internalNavigate\', externalLinks[0]?.target_post_id)">linked post</button>',
        },
      },
    },
  })
}

async function dispatchHandlePointer(
  handle: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  clientY = 100,
  pointerId = 1
) {
  const event = new MouseEvent(type, { bubbles: true, clientY })
  Object.defineProperties(event, {
    pointerId: { value: pointerId },
    pointerType: { value: 'touch' },
  })
  handle.dispatchEvent(event)
  await nextTick()
}

describe('PostPreviewModal', () => {
  beforeEach(() => {
    getPost.mockReset().mockResolvedValue(createDetail())
    vi.mocked(postCache.getPostEntity).mockReset()
  })

  it('shows cached detail and media before the refresh finishes, then applies live detail', async () => {
    const pending = Promise.withResolvers<PostDetailResponse>()
    getPost.mockReturnValueOnce(pending.promise)
    const listLinks = [{ platform: 'youtube' as const, url: 'https://youtu.be/list' }]
    const firstMediaId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    const secondMediaId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
    const mediaFiles = [firstMediaId, secondMediaId].map((id) => ({
      id,
      file_type: 'image' as const,
      file_path: `${id}.jpg`,
      is_downloaded: true,
      created_at: '',
    }))
    vi.mocked(postCache.getPostEntity).mockResolvedValueOnce(
      createDetail({
        title: 'Cached post',
        description: 'Cached detail',
        media_count: 2,
        media_files: mediaFiles,
      })
    )
    const wrapper = createWrapper(createInitialPost({ external_links: listLinks }), 'post-1')

    try {
      await flushPromises()
      expect(getPost).toHaveBeenCalledOnce()
      expect(wrapper.get('.post-preview-heading').text()).toBe('Cached post')
      expect(wrapper.get('.post-preview-text').text()).toBe('Cached detail')
      expect(wrapper.findAll('.post-preview-thumb')).toHaveLength(2)
      await wrapper.get('.post-preview-thumb:nth-child(2)').trigger('click')
      expect(wrapper.get('.post-preview-media-item').attributes('src')).toContain(secondMediaId)
      expect(wrapper.get('.post-action-strip-stub').attributes('data-links')).toBe(
        JSON.stringify(listLinks)
      )

      pending.resolve(
        createDetail({
          title: 'Updated post',
          description: 'Updated detail',
          media_count: 1,
          media_files: mediaFiles.slice(0, 1),
        })
      )
      await flushPromises()
      expect(wrapper.get('.post-preview-heading').text()).toBe('Updated post')
      expect(wrapper.get('.post-preview-text').text()).toBe('Updated detail')
      expect(wrapper.find('.post-preview-thumbs').exists()).toBe(false)
      expect(wrapper.get('.post-preview-media-item').attributes('src')).toContain(firstMediaId)
      expect(wrapper.get('.post-action-strip-stub').attributes('data-links')).toBe('[]')
    } finally {
      wrapper.unmount()
      pending.resolve(createDetail())
    }
  })

  it('keeps the selected media when live detail reorders the cached preview', async () => {
    const pending = Promise.withResolvers<PostDetailResponse>()
    getPost.mockReturnValueOnce(pending.promise)
    const firstId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    const selectedId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
    const mediaFiles = [firstId, selectedId].map((id) => ({
      id,
      file_type: 'image' as const,
      file_path: id + '.jpg',
      is_downloaded: true,
      created_at: '',
    }))
    vi.mocked(postCache.getPostEntity).mockResolvedValueOnce(
      createDetail({ media_count: 2, media_files: mediaFiles })
    )
    const wrapper = createWrapper(createInitialPost(), 'post-1')

    try {
      await flushPromises()
      await wrapper.get('.post-preview-thumb:nth-child(2)').trigger('click')
      expect(wrapper.get('.post-preview-media-item').attributes('src')).toContain(selectedId)
      expect(wrapper.get('.post-action-strip-stub').attributes('data-media')).toBe(selectedId)

      pending.resolve(createDetail({ media_count: 2, media_files: [...mediaFiles].reverse() }))
      await flushPromises()

      expect(wrapper.get('.post-preview-media-item').attributes('src')).toContain(selectedId)
      expect(wrapper.get('.post-action-strip-stub').attributes('data-media')).toBe(selectedId)
      expect(wrapper.get('.post-preview-thumb:nth-child(1)').attributes('aria-pressed')).toBe(
        'true'
      )
      expect(wrapper.get('.post-preview-thumb:nth-child(2)').attributes('aria-pressed')).toBe(
        'false'
      )
    } finally {
      wrapper.unmount()
      pending.resolve(createDetail())
    }
  })

  it('does not show delayed loading for a cached post without body text', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const pending = Promise.withResolvers<PostDetailResponse>()
    getPost.mockReturnValueOnce(pending.promise)
    vi.mocked(postCache.getPostEntity).mockResolvedValueOnce(
      createDetail({ title: 'Cached empty post', description: '' })
    )
    const wrapper = createWrapper(createInitialPost(), 'post-1')

    try {
      await flushPromises()
      await vi.advanceTimersByTimeAsync(250)
      expect(wrapper.find('.post-preview-skeleton').exists()).toBe(false)
      expect(wrapper.get('.post-preview-heading').text()).toBe('Cached empty post')
    } finally {
      wrapper.unmount()
      pending.resolve(createDetail())
      vi.useRealTimers()
    }
  })

  it('starts only one cancellable detail load per preview and cancels on switch or close', async () => {
    const pending = Promise.withResolvers<PostDetailResponse>()
    getPost.mockReturnValue(pending.promise)
    vi.mocked(prefetchPostDetail).mockClear()
    const wrapper = createWrapper(createInitialPost(), 'post-1')

    try {
      await flushPromises()
      await wrapper.setProps({ postId: 'post-2' })
      await flushPromises()
      expect(getPost.mock.calls.map(([id]) => id)).toEqual(['post-1', 'post-2'])
      const signals = getPost.mock.calls.map(([, config]) => config?.signal)
      expect(signals.map((signal) => signal?.aborted)).toEqual([true, false])
      await wrapper.setProps({ isOpen: false })
      expect(signals.map((signal) => signal?.aborted)).toEqual([true, true])
      expect(prefetchPostDetail).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
      pending.resolve(createDetail())
    }
  })

  it('lets the video settings panel consume Escape before dismissing the preview', async () => {
    getPost.mockResolvedValueOnce(
      createDetail({
        media_count: 1,
        media_files: [
          {
            id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a336',
            file_type: 'video',
            file_path: 'video.mp4',
            is_downloaded: true,
            created_at: '',
          },
        ],
      })
    )
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const wrapper = createWrapper(createInitialPost(), 'post-1')

    try {
      const settings = await vi.waitFor(() =>
        wrapper.get<HTMLButtonElement>(`[aria-label="${en.video.settings}"]`)
      )
      settings.element.focus()
      await settings.trigger('click')
      expect(settings.attributes('aria-expanded')).toBe('true')

      await settings.trigger('keydown', { key: 'Escape' })
      expect(settings.attributes('aria-expanded')).toBe('false')
      expect(back).not.toHaveBeenCalled()
      expect(wrapper.emitted('update:isOpen')).toBeUndefined()

      await settings.trigger('keydown', { key: 'Escape' })
      expect(back).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
      back.mockRestore()
    }
  })

  it('ignores composing, modified and repeated Escape events', () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const wrapper = createWrapper(createInitialPost())

    try {
      for (const options of [
        { isComposing: true },
        { keyCode: 229 },
        { repeat: true },
        { ctrlKey: true },
        { metaKey: true },
        { altKey: true },
        { shiftKey: true },
      ]) {
        const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, ...options })
        window.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(false)
      }
      expect(back).not.toHaveBeenCalled()
      expect(wrapper.emitted('update:isOpen')).toBeUndefined()
    } finally {
      wrapper.unmount()
      back.mockRestore()
    }
  })

  it('requests a single history step until the preview closes and can close again on reopen', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const wrapper = createWrapper(createInitialPost())

    try {
      const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
      window.dispatchEvent(escape)
      await wrapper.get('.post-preview-close-icon').trigger('click')
      expect(back).toHaveBeenCalledTimes(1)
      expect(escape.defaultPrevented).toBe(true)
      expect(wrapper.emitted('update:isOpen')).toBeUndefined()

      window.dispatchEvent(new PopStateEvent('popstate'))
      expect(wrapper.emitted('update:isOpen')).toEqual([[false]])
      await wrapper.setProps({ isOpen: false })
      await wrapper.setProps({ isOpen: true })
      await wrapper.get('.post-preview-close-icon').trigger('click')
      expect(back).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
      back.mockRestore()
    }
  })

  it('keeps handle tap-to-close available when the pointer does not drag', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const wrapper = createWrapper(createInitialPost())

    try {
      const handle = wrapper.get('.post-preview-handle')
      await dispatchHandlePointer(handle.element, 'pointerdown')
      await dispatchHandlePointer(handle.element, 'pointerup')
      handle.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      expect(back).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
      back.mockRestore()
    }
  })

  it.each(['pointerdown', 'pointercancel'] as const)(
    'keeps the current drag when another pointer sends %s',
    async (type) => {
      const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
      const wrapper = createWrapper(createInitialPost())

      try {
        const handle = wrapper.get('.post-preview-handle').element
        const sheet = wrapper.get('.post-preview-sheet')
        await dispatchHandlePointer(handle, 'pointerdown')
        await dispatchHandlePointer(handle, 'pointermove', 120)
        await dispatchHandlePointer(handle, type, 300, 2)
        expect(sheet.classes()).toContain('is-dragging')
        expect(sheet.attributes('style')).toContain('--sheet-drag-y: 20px')

        await dispatchHandlePointer(handle, 'pointermove', 450, 2)
        await dispatchHandlePointer(handle, 'pointerup', 450, 2)
        expect(sheet.attributes('style')).toContain('--sheet-drag-y: 20px')
        expect(back).not.toHaveBeenCalled()

        await dispatchHandlePointer(handle, 'pointermove', 400)
        expect(sheet.attributes('style')).toContain('--sheet-drag-y: 300px')
        await dispatchHandlePointer(handle, 'pointerup', 400)
        expect(back).toHaveBeenCalledOnce()
      } finally {
        wrapper.unmount()
        back.mockRestore()
      }
    }
  )

  it.each(['pointer click', 'no click', 'pointer cancel'] as const)(
    'allows keyboard activation of the handle after a short drag with %s',
    async (completion) => {
      const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
      const wrapper = createWrapper(createInitialPost())

      try {
        const handle = wrapper.get('.post-preview-handle')
        await dispatchHandlePointer(handle.element, 'pointerdown')
        await dispatchHandlePointer(handle.element, 'pointermove', 120)
        expect(wrapper.get('.post-preview-sheet').attributes('style')).toContain(
          '--sheet-drag-y: 20px'
        )
        await dispatchHandlePointer(
          handle.element,
          completion === 'pointer cancel' ? 'pointercancel' : 'pointerup'
        )
        expect(wrapper.get('.post-preview-sheet').attributes('style')).toContain(
          '--sheet-drag-y: 0px'
        )
        if (completion === 'pointer click') {
          handle.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
        }
        expect(back).not.toHaveBeenCalled()

        handle.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
        expect(back).toHaveBeenCalledOnce()
      } finally {
        wrapper.unmount()
        back.mockRestore()
      }
    }
  )

  it('allows keyboard handle activation after reopening a dragged-closed preview', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const wrapper = createWrapper(createInitialPost())

    try {
      const handle = wrapper.get('.post-preview-handle')
      await dispatchHandlePointer(handle.element, 'pointerdown')
      await dispatchHandlePointer(handle.element, 'pointermove', 400)
      await dispatchHandlePointer(handle.element, 'pointerup')
      expect(back).toHaveBeenCalledOnce()
      window.dispatchEvent(new PopStateEvent('popstate'))
      await wrapper.setProps({ isOpen: false })
      await wrapper.setProps({ isOpen: true })

      wrapper
        .get('.post-preview-handle')
        .element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
      expect(back).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
      back.mockRestore()
    }
  })

  it('does not release another dialog scroll lock when mounted and unmounted closed', () => {
    lockBodyScroll()
    const wrapper = createWrapper(createInitialPost(), null, false)

    try {
      expect(document.body.style.position).toBe('fixed')
      wrapper.unmount()
      expect(document.body.style.position).toBe('fixed')
    } finally {
      wrapper.unmount()
      unlockBodyScroll()
    }
    expect(document.body.style.position).toBe('')
  })

  it.each([false, true])(
    'releases only its own scroll lock on unmount (closed first: %s)',
    async (closeFirst) => {
      lockBodyScroll()
      const wrapper = createWrapper(createInitialPost())

      try {
        if (closeFirst) await wrapper.setProps({ isOpen: false })
        expect(document.body.style.position).toBe('fixed')

        wrapper.unmount()
        expect(document.body.style.position).toBe('fixed')
      } finally {
        wrapper.unmount()
        unlockBodyScroll()
      }
      expect(document.body.style.position).toBe('')
    }
  )

  describe('keyboard focus', () => {
    let wrapper: ReturnType<typeof createWrapper> | undefined
    let trigger: HTMLButtonElement

    beforeEach(() => {
      vi.useFakeTimers()
      vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
        window.setTimeout(() => callback(performance.now()), 16)
      )
      vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
      vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body)
      trigger = document.createElement('button')
      document.body.appendChild(trigger)
      trigger.focus()
    })

    afterEach(() => {
      wrapper?.unmount()
      wrapper = undefined
      trigger.remove()
      vi.clearAllTimers()
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    })

    async function openPreview() {
      wrapper = createWrapper(createInitialPost(), 'post-1')
      await nextTick()
      await vi.advanceTimersByTimeAsync(32)
      return wrapper
    }

    it('wraps Tab and Shift+Tab within the preview', async () => {
      const preview = await openPreview()
      expect(document.activeElement).toBe(preview.get('.post-preview-panel').element)
      const first = preview.get<HTMLButtonElement>('.post-preview-handle').element
      const last = preview.get<HTMLButtonElement>('.post-preview-cta').element
      last.focus()
      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      last.dispatchEvent(tab)
      expect(tab.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(first)

      const shiftTab = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
      first.dispatchEvent(shiftTab)
      expect(shiftTab.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(last)
    })

    it.each(['close', 'unmount'] as const)(
      'restores focus without requesting scroll on %s',
      async (action) => {
        const triggerFocus = vi.spyOn(trigger, 'focus')
        const preview = await openPreview()
        triggerFocus.mockClear()
        if (action === 'close') await preview.setProps({ isOpen: false })
        else preview.unmount()
        await vi.advanceTimersByTimeAsync(32)

        expect(document.activeElement).toBe(trigger)
        expect(triggerFocus).toHaveBeenLastCalledWith({ preventScroll: true })
      }
    )

    it('keeps the original opener when the displayed post changes', async () => {
      const preview = await openPreview()
      preview.get<HTMLButtonElement>('.post-preview-close-icon').element.focus()
      await preview.setProps({ postId: 'post-2' })
      await vi.advanceTimersByTimeAsync(32)
      await preview.setProps({ isOpen: false })
      await vi.advanceTimersByTimeAsync(32)
      expect(document.activeElement).toBe(trigger)
    })

    it('preserves focus already moved to the destination on unmount', async () => {
      const preview = await openPreview()
      const destination = document.createElement('button')
      document.body.appendChild(destination)
      try {
        destination.focus()
        preview.unmount()
        await vi.advanceTimersByTimeAsync(32)
        expect(document.activeElement).toBe(destination)
      } finally {
        destination.remove()
      }
    })

    it('leaves Escape to a covering dialog until it closes', async () => {
      const preview = await openPreview()
      const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
      const coveringDialog = mount(Dialog, {
        attachTo: document.body,
        props: { isOpen: true, closeOnEscape: false },
        global: {
          plugins: [i18n],
          stubs: { teleport: true, transition: false, AnimatedIcon: true },
        },
      })
      try {
        await vi.advanceTimersByTimeAsync(32)
        const close = coveringDialog.get<HTMLButtonElement>('.ui-dialog__close').element
        close.focus()
        close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        expect(back).not.toHaveBeenCalled()
        expect(preview.emitted('update:isOpen')).toBeUndefined()

        coveringDialog.unmount()
        await vi.advanceTimersByTimeAsync(32)
        preview
          .get('.post-preview-panel')
          .element.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
          )
        expect(back).toHaveBeenCalledOnce()
      } finally {
        coveringDialog.unmount()
      }
    })
  })

  it('closes and releases body scroll before linked-post navigation continues', async () => {
    const targetPostId = '01890f47-6a35-7cc4-8a2d-7f5b56c9e002'
    getPost.mockResolvedValueOnce(
      createDetail({
        external_links: [
          {
            platform: 'youtube',
            url: 'https://youtu.be/linked',
            target_post_id: targetPostId,
          },
        ],
      })
    )
    const wrapper = createWrapper(createInitialPost(), 'post-1')
    await vi.waitFor(() =>
      expect(wrapper.find('.post-action-strip-stub').attributes('data-links')).toContain(
        targetPostId
      )
    )
    expect(document.body.style.position).toBe('fixed')

    await wrapper.find('.post-action-strip-stub').trigger('click')
    await wrapper.setProps({ isOpen: false })
    await nextTick()

    expect(wrapper.emitted('update:isOpen')).toEqual([[false]])
    expect(document.body.style.position).toBe('')
    expect(document.documentElement.style.overflow).toBe('')
    wrapper.unmount()
  })

  it('preserves another dialog lock after linked navigation, closure, and unmount', async () => {
    lockBodyScroll()
    const wrapper = createWrapper(
      createInitialPost({
        external_links: [{ platform: 'youtube', url: 'https://youtu.be/linked' }],
      }),
      'post-1'
    )

    try {
      await vi.waitFor(() => expect(wrapper.find('.post-action-strip-stub').exists()).toBe(true))
      await wrapper.find('.post-action-strip-stub').trigger('click')
      await wrapper.setProps({ isOpen: false })
      expect(document.body.style.position).toBe('fixed')

      wrapper.unmount()
      expect(document.body.style.position).toBe('fixed')
    } finally {
      wrapper.unmount()
      unlockBodyScroll()
    }
    expect(document.body.style.position).toBe('')
  })

  it.each([
    [404, false, 'Test post', 'Preview content'],
    [404, true, 'Test post', 'Preview content'],
    [503, true, 'Cached post', 'Cached detail'],
  ] as const)(
    'shows the right summary after HTTP %i (cached: %s)',
    async (status, cached, title, content) => {
      if (cached) {
        vi.mocked(postCache.getPostEntity).mockResolvedValueOnce(
          createDetail({ title: 'Cached post', description: 'Cached detail' })
        )
      }
      getPost.mockRejectedValueOnce(new ApiError('Detail unavailable', status))
      const wrapper = createWrapper(createInitialPost(), 'post-1')

      try {
        await flushPromises()
        expect(getPost).toHaveBeenCalledOnce()
        expect(wrapper.find('.post-preview-error').exists()).toBe(false)
        expect(wrapper.get('.post-preview-heading').text()).toBe(title)
        expect(wrapper.get('.post-preview-text').text()).toBe(content)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('revalidates cached summary links with detail and falls back to list links on failure', async () => {
    const listLinks = [{ platform: 'youtube' as const, url: 'https://youtu.be/list' }]
    const detailLinks = [{ platform: 'tiktok' as const, url: 'https://tiktok.com/detail' }]
    getPost.mockResolvedValueOnce(createDetail({ external_links: detailLinks }))

    const detailWrapper = createWrapper(createInitialPost({ external_links: listLinks }), 'post-1')
    expect(detailWrapper.find('.post-action-strip-stub').attributes('data-links')).toBe(
      JSON.stringify(listLinks)
    )
    await vi.waitFor(() =>
      expect(detailWrapper.find('.post-action-strip-stub').attributes('data-links')).toBe(
        JSON.stringify(detailLinks)
      )
    )
    expect(getPost).toHaveBeenCalledWith(
      'post-1',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    detailWrapper.unmount()

    vi.mocked(postCache.getPostEntity).mockResolvedValueOnce(
      createDetail({ description: 'Cached summary' })
    )
    getPost.mockRejectedValueOnce(new Error('offline'))
    const staleWrapper = createWrapper(createInitialPost({ external_links: listLinks }), 'post-1')
    await flushPromises()
    expect(getPost).toHaveBeenCalledTimes(2)
    expect(staleWrapper.get('.post-preview-text').text()).toBe('Cached summary')
    expect(staleWrapper.find('.post-action-strip-stub').attributes('data-links')).toBe(
      JSON.stringify(listLinks)
    )
    staleWrapper.unmount()

    getPost.mockRejectedValueOnce(new Error('offline'))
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
