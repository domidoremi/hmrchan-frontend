import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { defineComponent, h, KeepAlive, nextTick, ref, type Ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useAuthStore, useToastStore } from '@/stores'
import PostActionStrip from '../PostActionStrip.vue'

const copyToClipboardMock = vi.hoisted(() =>
  vi.fn<(text: string, signal?: AbortSignal) => Promise<boolean>>()
)
vi.mock('@/utils/modernAPIs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/modernAPIs')>()),
  copyToClipboard: copyToClipboardMock,
}))

enableAutoUnmount(afterEach)

const CURRENT_POST_ID = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'
const TARGET_POST_ID = '01890f47-6a35-7cc4-8a2d-7f5b56c9e002'

function shareSignal(call = 0): AbortSignal {
  const signal = copyToClipboardMock.mock.calls[call]?.[1]
  if (!signal) throw new Error('Expected a cancellable share')
  return signal
}

async function mountStrip(
  externalLinks: unknown,
  variant: 'default' | 'compact' = 'compact',
  options: {
    active?: Ref<boolean>
    showFavorite?: boolean
    replaceLinkedNavigation?: boolean
  } = {}
) {
  const pinia = createPinia()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/post/:id', component: { template: '<div />' } },
    ],
  })
  await router.push('/')
  await router.isReady()

  const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: {
      'zh-CN': {
        common: { error: '错误' },
        comment: { shareSuccess: '已分享' },
        post: {
          favorite: '收藏',
          unfavorite: '取消收藏',
          share: '分享',
          subtitlesAvailable: '字幕可用',
          viewOnTikTok: '在 TikTok 查看',
          viewOnYouTube: '在 YouTube 查看',
          viewLinkedPost: '查看关联 HMRChan 帖子',
        },
      },
    },
  })

  const stripProps = {
    postId: CURRENT_POST_ID,
    externalLinks,
    variant,
    showFavorite: options.showFavorite ?? true,
    replaceLinkedNavigation: options.replaceLinkedNavigation ?? false,
  }
  const active = options.active
  const component = active
    ? defineComponent({
        setup: () => () =>
          h(KeepAlive, null, {
            default: () => (active.value ? h(PostActionStrip, stripProps) : null),
          }),
      })
    : PostActionStrip

  return {
    wrapper: mount(component, {
      ...(active ? {} : { props: stripProps }),
      global: {
        plugins: [pinia, router, i18n],
        stubs: {
          AnimatedIcon: { template: '<span class="animated-icon-stub" />' },
        },
      },
    }),
    router,
    authStore: useAuthStore(pinia),
    toastStore: useToastStore(pinia),
  }
}

describe('PostActionStrip', () => {
  beforeEach(() => {
    copyToClipboardMock.mockReset().mockResolvedValue(true)
  })

  it.each([true, false])('reports the current share result (copied: %s)', async (copied) => {
    copyToClipboardMock.mockResolvedValueOnce(copied)
    const { wrapper, toastStore } = await mountStrip([])

    await wrapper.get('button[aria-label="分享"]').trigger('click')
    await flushPromises()

    expect(copyToClipboardMock).toHaveBeenCalledExactlyOnceWith(
      new URL(`/post/${CURRENT_POST_ID}`, window.location.origin).toString(),
      expect.any(AbortSignal)
    )
    expect(toastStore.toasts.map(({ message }) => message)).toEqual([copied ? '已分享' : '错误'])
  })

  it.each(['post change', 'account change', 'unmount', 'deactivation'] as const)(
    'cancels a pending share after %s without showing a stale result',
    async (lifecycle) => {
      const pendingCopy = Promise.withResolvers<boolean>()
      copyToClipboardMock.mockReturnValueOnce(pendingCopy.promise)
      const active = ref(true)
      const { wrapper, authStore, toastStore } = await mountStrip([], 'compact', {
        showFavorite: false,
        ...(lifecycle === 'deactivation' ? { active } : {}),
      })
      const owner = {
        id: 'owner-a',
        username: 'owner',
        email: 'owner@example.test',
        created_at: '',
      }
      authStore.user = owner

      await wrapper.get('button[aria-label="分享"]').trigger('click')
      const signal = shareSignal()
      expect(signal.aborted).toBe(false)

      if (lifecycle === 'post change') {
        await wrapper.setProps({ postId: TARGET_POST_ID })
      } else if (lifecycle === 'account change') {
        authStore.user = { ...owner, id: 'owner-b' }
        await nextTick()
      } else if (lifecycle === 'unmount') {
        wrapper.unmount()
      } else {
        active.value = false
        await nextTick()
      }

      expect(signal.aborted).toBe(true)
      pendingCopy.resolve(false)
      await flushPromises()
      expect(toastStore.toasts).toHaveLength(0)
    }
  )

  it.each([true, false])(
    'keeps only the latest share result when an earlier copy returns %s',
    async (firstCopied) => {
      const firstCopy = Promise.withResolvers<boolean>()
      const latestCopy = Promise.withResolvers<boolean>()
      copyToClipboardMock
        .mockReturnValueOnce(firstCopy.promise)
        .mockReturnValueOnce(latestCopy.promise)
      const { wrapper, toastStore } = await mountStrip([])
      const shareButton = wrapper.get('button[aria-label="分享"]')

      await shareButton.trigger('click')
      const firstSignal = shareSignal()
      await shareButton.trigger('click')
      const latestSignal = shareSignal(1)

      expect(firstSignal.aborted).toBe(true)
      expect(latestSignal.aborted).toBe(false)
      firstCopy.resolve(firstCopied)
      await flushPromises()
      expect(toastStore.toasts).toHaveLength(0)
      expect(latestSignal.aborted).toBe(false)

      latestCopy.resolve(true)
      await flushPromises()
      expect(toastStore.toasts.map(({ message }) => message)).toEqual(['已分享'])
    }
  )

  it('does not cancel sharing when only favorite visibility changes', async () => {
    const pendingCopy = Promise.withResolvers<boolean>()
    copyToClipboardMock.mockReturnValueOnce(pendingCopy.promise)
    const { wrapper, toastStore } = await mountStrip([])

    await wrapper.get('button[aria-label="分享"]').trigger('click')
    const signal = shareSignal()
    await wrapper.setProps({ showFavorite: false })

    expect(signal.aborted).toBe(false)
    pendingCopy.resolve(true)
    await flushPromises()
    expect(toastStore.toasts.map(({ message }) => message)).toEqual(['已分享'])
  })

  it('renders secure external actions and a sibling linked-post action in compact mode', async () => {
    const { wrapper, router } = await mountStrip([
      {
        platform: 'tiktok',
        url: 'https://www.tiktok.com/@creator/video/1',
        target_post_id: TARGET_POST_ID,
      },
      { platform: 'youtube', url: 'https://youtu.be/video' },
    ])

    const external = wrapper.findAll('a[target="_blank"]')
    expect(external).toHaveLength(2)
    expect(external[0]?.text()).toContain('在 TikTok 查看')
    expect(external[1]?.text()).toContain('在 YouTube 查看')
    expect(external[0]?.attributes()).toMatchObject({
      href: 'https://www.tiktok.com/@creator/video/1',
      target: '_blank',
      rel: 'noopener noreferrer',
    })

    const linkedPost = wrapper.find(`a[href="/post/${TARGET_POST_ID}"]`)
    expect(linkedPost.exists()).toBe(true)
    expect(linkedPost.text()).toContain('查看关联 HMRChan 帖子')
    expect(linkedPost.element.closest('button')).toBeNull()
    await linkedPost.trigger('click')
    expect(wrapper.emitted('internalNavigate')).toEqual([[TARGET_POST_ID]])
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe(`/post/${TARGET_POST_ID}`))
    expect(wrapper.findAll('button')).toHaveLength(2)
    expect(wrapper.findAll('button a, a button, a a')).toHaveLength(0)
  })

  it('drops unsafe links and suppresses a self-target without dropping its external action', async () => {
    const { wrapper } = await mountStrip([
      {
        platform: 'youtube',
        url: 'https://youtu.be/video',
        target_post_id: CURRENT_POST_ID,
      },
      { platform: 'youtube', url: 'https://youtube.com.evil.test/video' },
    ])

    expect(wrapper.findAll('a[target="_blank"]')).toHaveLength(1)
    expect(wrapper.find(`a[href="/post/${CURRENT_POST_ID}"]`).exists()).toBe(false)
  })

  it('replaces the current entry when linked navigation must consume a modal entry', async () => {
    const { wrapper, router } = await mountStrip(
      [
        {
          platform: 'youtube',
          url: 'https://youtu.be/linked',
          target_post_id: TARGET_POST_ID,
        },
      ],
      'compact',
      { replaceLinkedNavigation: true }
    )
    const push = vi.spyOn(router, 'push')
    const replace = vi.spyOn(router, 'replace')

    await wrapper.find(`a[href="/post/${TARGET_POST_ID}"]`).trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe(`/post/${TARGET_POST_ID}`))

    expect(replace).toHaveBeenCalledExactlyOnceWith(`/post/${TARGET_POST_ID}`)
    expect(push).not.toHaveBeenCalled()
  })
})
