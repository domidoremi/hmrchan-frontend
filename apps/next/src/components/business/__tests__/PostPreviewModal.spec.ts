import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import PostPreviewModal from '../PostPreviewModal.vue'
import { ApiError, postService, type PostListItem } from '@/api'
import { buildFallbackPostDetail } from '@/fallbacks/postFallback'
import { postCache } from '@/utils/cache'
import * as performanceUtils from '@/utils/performance'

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

function createWrapper(initialPost: PostListItem, postId: string | null = null) {
  const previewProps = {
    isOpen: true,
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
      stubs: {
        teleport: true,
        transition: false,
        X: { template: '<span aria-hidden="true" />' },
        PostActionStrip: {
          props: ['postId', 'externalLinks', 'variant'],
          emits: ['internalNavigate'],
          template:
            '<button class="post-action-strip-stub" :data-links="JSON.stringify(externalLinks)" @click="$emit(\'internalNavigate\', externalLinks[0]?.target_post_id)">linked post</button>',
        },
        VideoPlayer: { template: '<video />' },
      },
    },
  })
}

describe('PostPreviewModal', () => {
  beforeEach(() => {
    vi.spyOn(postCache, 'getPostEntity').mockResolvedValue(undefined)
    vi.spyOn(postCache, 'setPostEntity').mockResolvedValue(undefined)
    vi.spyOn(postService, 'getPost').mockRejectedValue(new Error('offline'))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('opens a preview with one cancellable detail request, including idle work', async () => {
    vi.spyOn(performanceUtils, 'runWhenIdle').mockImplementation((task) => {
      task()
      return () => {}
    })
    const fresh = buildFallbackPostDetail(createInitialPost({ content: 'Current detail' }))
    vi.mocked(postService.getPost).mockResolvedValue(fresh)
    const wrapper = createWrapper(createInitialPost(), 'post-1')
    try {
      await vi.dynamicImportSettled()
      await flushPromises()
      expect(wrapper.get('.post-preview-text').text()).toContain('Current detail')
      expect(postService.getPost).toHaveBeenCalledExactlyOnceWith('post-1', {
        signal: expect.any(AbortSignal),
      })
      expect(postCache.setPostEntity).toHaveBeenCalledExactlyOnceWith('post-1', fresh)
    } finally {
      wrapper.unmount()
    }
  })

  it('aborts the pending preview on close without caching its late result', async () => {
    const detail = buildFallbackPostDetail(createInitialPost())
    let finish!: (post: typeof detail) => void
    vi.mocked(postService.getPost).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const wrapper = createWrapper(createInitialPost(), 'post-1')
    try {
      await flushPromises()
      const signal = vi.mocked(postService.getPost).mock.calls[0]?.[1]?.signal
      expect(signal?.aborted).toBe(false)
      await wrapper.setProps({ isOpen: false })
      expect(signal?.aborted).toBe(true)
      finish(detail)
      await flushPromises()
      expect(postCache.setPostEntity).not.toHaveBeenCalled()
      expect(wrapper.find('.post-preview-overlay').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('restores focus without requesting scroll when the preview closes', async () => {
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

    expect(triggerFocus).toHaveBeenLastCalledWith({ preventScroll: true })

    wrapper.unmount()
    trigger.remove()
  })

  it('closes and releases body scroll before linked-post navigation continues', async () => {
    const targetPostId = '01890f47-6a35-7cc4-8a2d-7f5b56c9e002'
    vi.mocked(postService.getPost).mockResolvedValueOnce({
      ...buildFallbackPostDetail(createInitialPost()),
      description: 'Detail',
      external_links: [
        {
          platform: 'youtube',
          url: 'https://youtu.be/linked',
          target_post_id: targetPostId,
        },
      ],
    })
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

  it.each([false, true])(
    'keeps the initial summary on 404 instead of stale details (cached: %s)',
    async (cached) => {
      if (cached) {
        vi.mocked(postCache.getPostEntity).mockResolvedValue(
          buildFallbackPostDetail(
            createInitialPost({ title: 'Outdated title', content: 'Old body' })
          )
        )
      }
      vi.mocked(postService.getPost).mockRejectedValue(new ApiError('Post not found', 404))
      const wrapper = createWrapper(createInitialPost(), 'post-1')
      try {
        await flushPromises()
        expect(wrapper.find('.post-preview-error').exists()).toBe(false)
        expect(wrapper.get('.post-preview-heading').text()).toContain('Test post')
        expect(wrapper.get('.post-preview-text').text()).toContain('Preview content')
        expect(postCache.setPostEntity).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('revalidates cached summary links with detail and falls back to list links on failure', async () => {
    const listLinks = [{ platform: 'youtube' as const, url: 'https://youtu.be/list' }]
    const detailLinks = [{ platform: 'tiktok' as const, url: 'https://tiktok.com/detail' }]
    vi.mocked(postService.getPost).mockResolvedValueOnce({
      ...buildFallbackPostDetail(createInitialPost()),
      description: 'Detail',
      external_links: detailLinks,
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
    expect(postService.getPost).toHaveBeenCalledWith(
      'post-1',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    detailWrapper.unmount()

    vi.mocked(postCache.getPostEntity).mockResolvedValueOnce(
      buildFallbackPostDetail(createInitialPost({ content: 'Cached summary' }))
    )
    const staleWrapper = createWrapper(createInitialPost({ external_links: listLinks }), 'post-1')
    await vi.waitFor(() =>
      expect(staleWrapper.get('.post-preview-text').text()).toContain('Cached summary')
    )
    expect(postService.getPost).toHaveBeenCalledTimes(2)
    expect(staleWrapper.find('.post-action-strip-stub').attributes('data-links')).toBe(
      JSON.stringify(listLinks)
    )
    staleWrapper.unmount()

    vi.mocked(postService.getPost).mockRejectedValueOnce(new Error('offline'))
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
    vi.mocked(postService.getPost).mockResolvedValueOnce({
      ...buildFallbackPostDetail(createInitialPost()),
      description: 'Detail',
      external_links: [],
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
