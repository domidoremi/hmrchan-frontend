import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter, createWebHistory, RouterView } from 'vue-router'
import type {
  InboxListResponse,
  InboxMessage,
  InboxMessageActionResponse,
  InboxSummary,
} from '@/api/inboxService'
import { consumeInboxStream, inboxService } from '@/api/inboxService'
import { ApiError } from '@/api/client'
import { discussionService, type Discussion } from '@/api/discussionService'
import { postService, type PostDetailResponse } from '@/api/postService'
import * as cache from '@/utils/cache'
import en from '@/i18n/locales/en.json'
import { journalLegacyView } from '@/features/journal/legacyView'
import { resolveInvalidContractResourceRedirect } from '@/router/routeSecurityPolicy'
import ProfileNotificationsPage from '@/views/ProfileNotificationsPage.vue'
import DiscussionDetailPage from '@/views/DiscussionDetailPage.vue'
import PostDetailPage from '@/views/PostDetailPage.vue'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { useAuthStore } from '@/stores/auth'
import { useDiscussionsStore } from '@/stores/discussions'
import { useNotificationsStore } from '@/stores/notifications'
import { useToastStore } from '@/stores/toast'
import ProfileNotificationsTab from '../ProfileNotificationsTab.vue'

vi.mock('@/api/inboxService', () => ({
  inboxService: {
    getInbox: vi.fn(),
    getInboxSummary: vi.fn(),
    openInboxStreamResponse: vi.fn(),
    markInboxRead: vi.fn(),
    archiveInboxMessage: vi.fn(),
  },
  consumeInboxStream: vi.fn(),
}))

const getInbox = vi.mocked(inboxService.getInbox)
const getInboxSummary = vi.mocked(inboxService.getInboxSummary)
const markInboxRead = vi.mocked(inboxService.markInboxRead)
const archiveInboxMessage = vi.mocked(inboxService.archiveInboxMessage)
const cursor = 'next?offset=+1&key=two'
const apiUnavailable = { status: 503 }

function message(id: string, actionUrl?: string): InboxMessage {
  return {
    id,
    category: 'system',
    event_type: 'system.notice',
    priority: 'normal',
    title: `Notification ${id}`,
    body: null,
    aggregate_count: 1,
    is_read: true,
    ...(actionUrl ? { action_url: actionUrl } : {}),
    first_event_at: '2026-03-30T00:00:00Z',
    last_event_at: '2026-03-30T00:00:00Z',
    created_at: '2026-03-30T00:00:00Z',
    updated_at: '2026-03-30T00:00:00Z',
  }
}

async function renderTab(
  firstPage: InboxListResponse | null = {
    items: [message('old', '/old')],
    has_more: true,
    next_cursor: cursor,
  },
  withStream = false,
  errorHandler?: (error: unknown) => void
) {
  const pinia = createPinia()
  const store = useNotificationsStore(pinia)
  if (firstPage) getInbox.mockResolvedValueOnce(firstPage)
  else getInbox.mockRejectedValueOnce(apiUnavailable)
  if (withStream) await store.initialize()
  else await store.fetchNotifications(true)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: ProfileNotificationsTab },
      { path: '/:pathMatch(.*)*', component: { template: '<div />' } },
    ],
  })
  await router.push('/')
  const wrapper = mount(RouterView, {
    attachTo: document.body,
    global: {
      ...(errorHandler ? { config: { errorHandler } } : {}),
      plugins: [pinia, router, createI18n({ legacy: false, locale: 'en', messages: { en } })],
      stubs: {
        AnimatedIcon: true,
        DiscussionCommentList: true,
        PostActionStrip: true,
        CommentList: true,
      },
    },
  })
  return { wrapper, store, router, pinia, toastStore: useToastStore(pinia) }
}

async function renderStreamingTab(firstPage?: InboxListResponse | null) {
  const count = { count: 0, is_capped: false }
  vi.mocked(inboxService.getInboxSummary).mockResolvedValueOnce({
    total: count,
    categories: { interaction: count, security: count, system: count },
  })
  vi.mocked(inboxService.openInboxStreamResponse).mockResolvedValueOnce(new Response())
  const consume = vi.mocked(consumeInboxStream)
  consume.mockImplementationOnce(
    async (_, { signal }) =>
      new Promise<void>((resolve) =>
        signal?.addEventListener('abort', () => resolve(), { once: true })
      )
  )
  const rendered = await renderTab(firstPage, true)
  const stream = consume.mock.lastCall?.[1]
  if (!stream) throw new Error('Expected the inbox stream to start')
  return { ...rendered, emitStreamEvent: stream.onEvent }
}

enableAutoUnmount(afterEach)
beforeEach(() => {
  getInbox.mockReset()
  getInboxSummary.mockReset()
  markInboxRead.mockReset()
  archiveInboxMessage.mockReset()
  vi.mocked(consumeInboxStream).mockReset()
})

describe('ProfileNotificationsTab', () => {
  it('keeps a notification unread and available for retry when navigation throws', async () => {
    const unread = { ...message('unread', '/target'), is_read: false }
    const onComponentError = vi.fn()
    const { wrapper, router, toastStore } = await renderTab(
      { items: [unread], has_more: false },
      false,
      onComponentError
    )
    const onRouterError = vi.fn()
    router.onError(onRouterError)
    const removeGuard = router.beforeEach(() => {
      throw new Error('Navigation failed')
    })
    await wrapper.get('.notification-item__open').trigger('click')
    await flushPromises()
    expect(onRouterError).toHaveBeenCalledOnce()
    expect(onComponentError).not.toHaveBeenCalled()
    expect(markInboxRead).not.toHaveBeenCalled()
    expect(toastStore.toasts).toMatchObject([
      { type: 'error', title: en.profile.tabs.notifications, message: en.toast.actionFailed },
    ])

    removeGuard()
    await wrapper.get('article').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/target')
    expect(markInboxRead).toHaveBeenCalledOnce()
  })

  it('restores the paged inbox on Back, revalidates reads and starts fresh on a new visit', async () => {
    const frame = document.createElement('iframe')
    frame.src = '/profile/notifications'
    document.body.append(frame)
    const browser = frame.contentWindow!
    vi.stubGlobal('window', browser)
    vi.stubGlobal('history', browser.history)
    vi.stubGlobal('location', browser.location)
    const history = createWebHistory()
    const router = createRouter({
      history,
      routes: [
        { path: '/profile/notifications', component: ProfileNotificationsPage },
        { path: '/detail', component: { template: '<main>Detail</main>' } },
      ],
    })
    const first = Array.from({ length: 20 }, (_, i) => message('first' + i))
    const last = { ...message('last', '/detail'), is_read: false }
    const summaryCount = { count: 0, is_capped: false }
    const summary = {
      total: summaryCount,
      categories: { interaction: summaryCount, security: summaryCount, system: summaryCount },
    }
    const initial = { items: first, has_more: true, next_cursor: 'second' }
    getInbox.mockImplementation(async (query) => {
      if (query?.cursor === 'second') return { items: [last], has_more: false }
      if (query?.limit === 50) return { items: [...first, last], has_more: false }
      return initial
    })
    getInboxSummary.mockResolvedValue(summary)
    markInboxRead.mockResolvedValue({ message: { ...last, is_read: true }, summary })
    vi.mocked(inboxService.openInboxStreamResponse).mockResolvedValue(new Response())
    vi.mocked(consumeInboxStream).mockImplementation(
      async (_, { signal }) =>
        new Promise<void>((resolve) =>
          signal?.addEventListener('abort', () => resolve(), { once: true })
        )
    )
    const pinia = createPinia()
    const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })
    const item = '[data-notification-id="last"]'
    let wrapper: VueWrapper | undefined
    try {
      wrapper = mount(RouterView, {
        attachTo: document.body,
        global: {
          plugins: [pinia, router, i18n],
          stubs: { AnimatedIcon: true, ProfileSubPageHeader: true },
        },
      })
      await router.isReady()
      await flushPromises()
      await wrapper.get('.notifications-load-more button').trigger('click')
      await flushPromises()
      await wrapper.get(item + ' .notification-item__open').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.path).toBe('/detail')
      expect(markInboxRead).toHaveBeenCalledOnce()
      router.back()
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/profile/notifications'))
      await flushPromises()
      expect(wrapper.findAll('[data-notification-id]')).toHaveLength(21)
      expect(wrapper.get(item).classes()).not.toContain('notification-item--unread')
      expect(JSON.stringify(browser.history.state)).not.toContain('Notification last')
      router.forward()
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/detail'))
      router.back()
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/profile/notifications'))
      await flushPromises()
      expect(wrapper.get(item).classes()).not.toContain('notification-item--unread')
      await wrapper.get(item + ' .notification-item__open').trigger('click')
      await flushPromises()
      await router.push('/profile/notifications')
      await flushPromises()
      expect(wrapper.find(item).exists()).toBe(false)
      expect(markInboxRead).toHaveBeenCalledOnce()
      expect(getInbox.mock.calls.map(([query]) => query?.limit)).toEqual([20, 20, 50, 50, 20])
      expect(getInboxSummary).toHaveBeenCalledTimes(5)
    } finally {
      wrapper?.unmount()
      useNotificationsStore(pinia).$dispose()
      history.destroy()
      vi.unstubAllGlobals()
      frame.remove()
      vi.mocked(inboxService.openInboxStreamResponse).mockReset()
    }
  })

  it('leaves the message unread on a missing post even when the fallback keeps the URL', async () => {
    const unread = { ...message('missing', '/post/retired'), is_read: false }
    const { wrapper, router } = await renderTab({ items: [unread], has_more: false })
    const view = { template: '<p />' }
    router.addRoute({ path: '/post/:id', name: 'post-detail', component: view })
    router.addRoute({ path: '/:pathMatch(.*)*', name: 'not-found', component: view })
    router.beforeEach((to) => resolveInvalidContractResourceRedirect(to) ?? true)
    await wrapper.get('.notification-item__open').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value).toMatchObject({
      name: 'not-found',
      fullPath: '/post/retired',
    })
    expect(markInboxRead).not.toHaveBeenCalled()
  })

  it.each(['session-unavailable', 'login'])(
    'keeps the message unread when the route guard opens %s instead',
    async (name) => {
      const unread = { ...message('protected', '/profile/settings'), is_read: false }
      const { wrapper, router } = await renderTab({ items: [unread], has_more: false })
      router.addRoute({ path: '/' + name, name, component: { template: '<p />' } })
      router.beforeEach((to) =>
        to.path === '/profile/settings' ? { name, query: { redirect: to.fullPath } } : true
      )
      await wrapper.get('.notification-item__open').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.name).toBe(name)
      expect(markInboxRead).not.toHaveBeenCalled()
    }
  )

  it('keeps the message unread when a guests-only link sends the reader home', async () => {
    const unread = { ...message('registration', '/register'), is_read: false }
    const { wrapper, router } = await renderTab({ items: [unread], has_more: false })
    router.addRoute({ path: '/home', name: 'home', component: { template: '<p />' } })
    router.addRoute({
      path: '/register',
      meta: { guestOnly: true },
      component: { template: '<p />' },
    })
    router.beforeEach((to) => (to.meta.guestOnly ? { name: 'home' } : true))
    await wrapper.get('.notification-item__open').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('home')
    expect(markInboxRead).not.toHaveBeenCalled()
  })

  it('does not acknowledge the module recovery screen as the requested detail', async () => {
    const unread = { ...message('detail', '/target'), is_read: false }
    const { wrapper, router } = await renderTab({ items: [unread], has_more: false })
    router.addRoute({
      path: '/target',
      component: journalLegacyView(async () => {
        throw new Error('Module unavailable')
      }),
    })
    await wrapper.get('.notification-item__open').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.find('.journal-route-state[data-state="error"]').exists()).toBe(true)
    )
    expect(router.currentRoute.value.fullPath).toBe('/target')
    expect(markInboxRead).not.toHaveBeenCalled()
  })

  describe('opening an inbox detail', () => {
    const id = '019ab001-0000-7000-8000-000000000001'
    const created = '2026-03-30T00:00:00Z'
    const post: PostDetailResponse = {
      id,
      title: 'New post',
      platform: 'twitter',
      view_count: 1,
      like_count: 0,
      comment_count: 0,
      media_count: 0,
      media_files: [],
      external_links: [],
      created_at: created,
    }
    const discussion: Discussion = {
      id,
      title: 'New discussion',
      content: 'Discussion body',
      author: { id, username: 'Reader' },
      category: 'general',
      tags: [],
      view_count: 1,
      likes_count: 0,
      comments_count: 0,
      created_at: created,
    }
    beforeEach(() => {
      vi.spyOn(cache.postCache, 'getPostEntity').mockResolvedValue(undefined)
      vi.spyOn(cache.postCache, 'setPostEntity').mockResolvedValue(undefined)
      vi.spyOn(cache.postCache, 'deletePostEntity').mockResolvedValue(undefined)
      vi.spyOn(cache, 'getPublicSnapshot').mockResolvedValue(null)
      vi.spyOn(cache, 'setPublicSnapshot').mockResolvedValue(undefined)
      vi.spyOn(cache, 'deletePublicSnapshot').mockResolvedValue(undefined)
    })
    afterEach(() => vi.restoreAllMocks())

    async function inbox(path = '/post/' + id) {
      const unread = { ...message('unread', path), is_read: false }
      const count = { count: 0, is_capped: false }
      const summary = {
        total: count,
        categories: { interaction: count, security: count, system: count },
      }
      getInboxSummary.mockResolvedValue(summary)
      const titlesAtRead: (string | undefined)[] = []
      markInboxRead.mockImplementation(async (id) => {
        titlesAtRead.push(
          document.querySelector('.discussion-title, .post-title')?.textContent?.trim()
        )
        return { message: { ...unread, id, is_read: true }, summary }
      })
      const { wrapper, router, store, pinia } = await renderTab({
        items: [unread],
        has_more: false,
      })
      useAuthStore(pinia).isInitialized = true
      store.status = 'unread'
      router.addRoute({ path: '/post/:id', name: 'post-detail', component: PostDetailPage })
      router.addRoute({ path: '/discussions/:id', redirect: { name: 'discussion-detail' } })
      router.addRoute({
        path: '/community/discussions/:id',
        name: 'discussion-detail',
        component: DiscussionDetailPage,
      })
      router.addRoute({
        path: '/:pathMatch(.*)*',
        name: 'not-found',
        component: { template: '<p>Missing</p>' },
      })
      async function open(messageId = unread.id) {
        await wrapper
          .get(`[data-notification-id="${messageId}"] .notification-item__open`)
          .trigger('click')
        await flushPromises()
      }
      await open()
      return { wrapper, router, store, pinia, open, unread, titlesAtRead }
    }

    it.each([404, 410])('keeps a missing post unread on Back after HTTP %i', async (status) => {
      const request = Promise.withResolvers<PostDetailResponse>()
      vi.spyOn(postService, 'getPost').mockReturnValue(request.promise)
      const { router, wrapper } = await inbox()
      expect(router.currentRoute.value.name).toBe('post-detail')
      expect(markInboxRead).not.toHaveBeenCalled()
      request.reject(new ApiError('Removed', status))
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('not-found')
      router.back()
      await flushPromises()
      expect(wrapper.get('article').classes()).toContain('notification-item--unread')
      expect(markInboxRead).not.toHaveBeenCalled()
    })

    it('acknowledges a discussion opened through its old link only after it loads', async () => {
      const request = Promise.withResolvers<Discussion>()
      vi.spyOn(discussionService, 'get').mockReturnValue(request.promise)
      const suffix = id.toUpperCase() + '?from=legacy#thread'
      const { wrapper, router, store, titlesAtRead } = await inbox('/discussions/' + suffix)
      expect(router.currentRoute.value.fullPath).toBe('/community/discussions/' + suffix)
      expect(wrapper.find('.discussion-skeleton').exists()).toBe(true)
      expect(markInboxRead).not.toHaveBeenCalled()
      request.resolve(discussion)
      await flushPromises()
      expect(wrapper.get('.discussion-title').text()).toBe(discussion.title)
      expect(titlesAtRead).toEqual([discussion.title])
      expect(store.items).toHaveLength(0)
    })

    it('recognizes live discussion content even when a comment request uses cached data', async () => {
      const saved = Promise.withResolvers<void>()
      vi.mocked(cache.setPublicSnapshot).mockReturnValueOnce(saved.promise)
      vi.spyOn(discussionService, 'get').mockResolvedValue(discussion)
      vi.spyOn(discussionService, 'getComments').mockRejectedValue(new ApiError('Offline', 503))
      const { pinia, titlesAtRead } = await inbox('/community/discussions/' + id)
      expect(cache.setPublicSnapshot).toHaveBeenCalledOnce()
      expect(markInboxRead).not.toHaveBeenCalled()
      vi.mocked(cache.getPublicSnapshot).mockResolvedValue({ items: [], has_more: false })
      const discussions = useDiscussionsStore(pinia)
      await discussions.fetchComments(id, true)
      expect(discussions.source).toBe('cached')
      saved.resolve()
      await flushPromises()
      expect(titlesAtRead).toEqual([discussion.title])
    })

    it.each(['post', 'discussion'])(
      'acknowledges a %s when retry succeeds in place',
      async (kind) => {
        const denied = new ApiError('Please retry', 401)
        vi.spyOn(postService, 'getPost').mockRejectedValueOnce(denied).mockResolvedValue(post)
        vi.spyOn(discussionService, 'get')
          .mockRejectedValueOnce(denied)
          .mockResolvedValue(discussion)
        const { wrapper, titlesAtRead } = await inbox(
          (kind === 'post' ? '/post/' : '/community/discussions/') + id
        )
        expect(markInboxRead).not.toHaveBeenCalled()
        await wrapper.get('.state-indicator--error button').trigger('click')
        await flushPromises()
        expect(wrapper.text()).toContain(kind === 'post' ? post.title : discussion.title)
        expect(titlesAtRead).toEqual([kind === 'post' ? post.title : discussion.title])
        expect(markInboxRead).toHaveBeenCalledExactlyOnceWith('unread', expect.anything())
      }
    )

    it.each(['post', 'discussion'])(
      'does not acknowledge a stale %s when refresh fails',
      async (kind) => {
        const offline = new ApiError('Offline', 503)
        vi.mocked(cache.postCache.getPostEntity).mockResolvedValue(post)
        vi.mocked(cache.getPublicSnapshot).mockResolvedValue(discussion)
        vi.spyOn(postService, 'getPost').mockRejectedValue(offline)
        vi.spyOn(discussionService, 'get').mockRejectedValue(offline)
        const { wrapper } = await inbox(
          (kind === 'post' ? '/post/' : '/community/discussions/') + id
        )
        expect(wrapper.text()).toContain(kind === 'post' ? post.title : discussion.title)
        expect(markInboxRead).not.toHaveBeenCalled()
      }
    )

    it('waits for the live post even when a cached summary is already visible', async () => {
      vi.mocked(cache.postCache.getPostEntity).mockResolvedValue({ ...post, title: 'Summary' })
      const request = Promise.withResolvers<PostDetailResponse>()
      vi.spyOn(postService, 'getPost').mockReturnValue(request.promise)
      const { wrapper, store, titlesAtRead } = await inbox('/post/' + id.toUpperCase())
      expect(wrapper.text()).toContain('Summary')
      expect(markInboxRead).not.toHaveBeenCalled()
      request.resolve(post)
      await flushPromises()
      expect(wrapper.text()).toContain(post.title)
      expect(titlesAtRead).toEqual([post.title])
      expect(store.items).toHaveLength(0)
    })

    it('only acknowledges the current notification when two link to the same post', async () => {
      const first = Promise.withResolvers<PostDetailResponse>()
      const second = Promise.withResolvers<PostDetailResponse>()
      vi.spyOn(postService, 'getPost')
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
      const { router, store, unread, open, titlesAtRead } = await inbox()
      router.back()
      await flushPromises()
      store.items = [{ ...unread, id: 'second' }, unread]
      await flushPromises()
      await open('second')
      first.resolve(post)
      await flushPromises()
      expect(markInboxRead).not.toHaveBeenCalled()
      second.resolve(post)
      await flushPromises()
      expect(titlesAtRead).toEqual([post.title])
      expect(markInboxRead).toHaveBeenCalledExactlyOnceWith('second', expect.anything())
      expect(store.items).toEqual([unread])
    })

    it.each(['session', 'aggregate', 'visit', 'wrong post'])(
      'does not acknowledge after a change of %s during the detail request',
      async (change) => {
        const request = Promise.withResolvers<PostDetailResponse>()
        vi.spyOn(postService, 'getPost')
          .mockReturnValueOnce(request.promise)
          .mockResolvedValue(post)
        const { router, store, unread } = await inbox()
        if (change === 'session') transitionAuthSessionScope(null)
        if (change === 'aggregate') store.items = [{ ...unread, aggregate_count: 2 }]
        if (change === 'visit') {
          router.back()
          await flushPromises()
          await router.push('/post/' + id)
        }
        request.resolve(change === 'wrong post' ? { ...post, id: id.slice(0, -1) + '2' } : post)
        await flushPromises()
        expect(markInboxRead).not.toHaveBeenCalled()
      }
    )
  })

  it('shares a pending open and leaves the notification unread when a guard cancels it', async () => {
    const unread = { ...message('unread', '/target'), is_read: false }
    const { wrapper, router, toastStore } = await renderTab({ items: [unread], has_more: false })
    const pending = Promise.withResolvers<boolean>()
    const guard = vi.fn(() => pending.promise)
    router.beforeEach(guard)
    await wrapper.get('.notification-item__open').trigger('click')
    await flushPromises()
    await wrapper.get('article').trigger('click')
    await flushPromises()
    expect(guard).toHaveBeenCalledOnce()
    pending.resolve(false)
    await flushPromises()
    expect(markInboxRead).not.toHaveBeenCalled()
    expect(toastStore.toasts).toHaveLength(0)
  })

  it.each(['session', 'aggregate'] as const)(
    'does not acknowledge an old notification after the %s changes during navigation',
    async (change) => {
      const unread = { ...message('unread', '/target'), is_read: false }
      const { wrapper, router, store } = await renderTab({ items: [unread], has_more: false })
      const pending = Promise.withResolvers<boolean>()
      router.beforeEach(() => pending.promise)
      await wrapper.get('.notification-item__open').trigger('click')
      await flushPromises()
      if (change === 'session') transitionAuthSessionScope(null)
      else store.items = [{ ...unread, aggregate_count: 2 }]
      pending.resolve(true)
      await flushPromises()

      expect(router.currentRoute.value.fullPath).toBe('/target')
      expect(markInboxRead).not.toHaveBeenCalled()
    }
  )

  it('ignores a rejected navigation after leaving the inbox', async () => {
    const { wrapper, router, toastStore } = await renderTab()
    const pending = Promise.withResolvers<boolean>()
    const onRouterError = vi.fn()
    router.onError(onRouterError)
    router.beforeEach(() => pending.promise)
    await wrapper.get('.notification-item__open').trigger('click')
    await flushPromises()
    wrapper.unmount()
    pending.reject(new Error('Navigation failed'))
    await flushPromises()
    expect(onRouterError).toHaveBeenCalledOnce()
    expect(toastStore.toasts).toHaveLength(0)
  })

  it('opens a notification without repeating its pending manual read', async () => {
    const unread = { ...message('unread', '/target'), is_read: false }
    const pending = Promise.withResolvers<InboxMessageActionResponse>()
    markInboxRead.mockReturnValueOnce(pending.promise)
    const { wrapper, router, toastStore } = await renderTab({ items: [unread], has_more: false })

    await wrapper.get('.notification-item__actions button').trigger('click')
    await wrapper.get('.notification-item__open').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/target')
    expect(markInboxRead).toHaveBeenCalledOnce()

    pending.reject(apiUnavailable)
    await flushPromises()
    expect(toastStore.toasts).toHaveLength(0)
  })

  it.each(['read', 'archive'] as const)(
    'shows the pending %s after returning to the inbox and allows retry after failure',
    async (action) => {
      const unread = { ...message('unread'), is_read: false }
      const pending = Promise.withResolvers<InboxMessageActionResponse>()
      const operation = action === 'read' ? markInboxRead : archiveInboxMessage
      operation.mockReturnValueOnce(pending.promise).mockRejectedValueOnce(apiUnavailable)
      const { wrapper, router, toastStore } = await renderTab({ items: [unread], has_more: false })
      const selector = action === 'read' ? 'button:first-child' : 'button:last-child'
      const button = () => wrapper.get<HTMLButtonElement>('.notification-item__actions ' + selector)

      await button().trigger('click')
      await router.push('/away')
      await router.push('/')
      await flushPromises()
      expect(button().element.disabled).toBe(true)
      expect(operation).toHaveBeenCalledOnce()

      pending.reject(apiUnavailable)
      await flushPromises()
      expect(toastStore.toasts).toHaveLength(0)
      expect(button().element.disabled).toBe(false)
      await button().trigger('click')
      await flushPromises()
      expect(operation).toHaveBeenCalledTimes(2)
      expect(toastStore.toasts).toHaveLength(1)
    }
  )

  it('lets a new aggregate be read without inheriting the old request or its error', async () => {
    const unread = { ...message('unread'), is_read: false }
    const previous = Promise.withResolvers<InboxMessageActionResponse>()
    const current = Promise.withResolvers<InboxMessageActionResponse>()
    markInboxRead.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
    const { wrapper, store, toastStore } = await renderTab({ items: [unread], has_more: false })
    const button = () => wrapper.get<HTMLButtonElement>('.notification-item__actions button')
    await button().trigger('click')
    store.items = [{ ...unread, aggregate_count: 2 }]
    await flushPromises()
    expect(button().element.disabled).toBe(false)
    await button().trigger('click')
    expect(markInboxRead).toHaveBeenCalledTimes(2)

    previous.reject(apiUnavailable)
    await flushPromises()
    expect(toastStore.toasts).toHaveLength(0)
    expect(button().element.disabled).toBe(true)
    current.reject(apiUnavailable)
    await flushPromises()
    expect(toastStore.toasts).toHaveLength(1)
    expect(button().element.disabled).toBe(false)
  })

  it('navigates without waiting for a mark-as-read summary refresh', async () => {
    const unread = { ...message('unread', '/target'), is_read: false }
    const summary: InboxSummary = {
      total: { count: 0, is_capped: false },
      categories: {
        interaction: { count: 0, is_capped: false },
        security: { count: 0, is_capped: false },
        system: { count: 0, is_capped: false },
      },
    }
    const pendingSummary = Promise.withResolvers<InboxSummary>()
    getInboxSummary.mockReturnValueOnce(pendingSummary.promise)
    markInboxRead.mockResolvedValueOnce({
      message: { ...unread, is_read: true, read_at: unread.updated_at },
      summary,
    })

    const { wrapper, store, router } = await renderTab({ items: [unread], has_more: false })
    await wrapper.get('.notification-item__open').trigger('click')
    await flushPromises()

    expect(markInboxRead).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.fullPath).toBe('/target')
    expect(wrapper.find('.notifications-tab').exists()).toBe(false)

    pendingSummary.resolve(summary)
    await flushPromises()
    store.$dispose()
  })

  it.each(['read', 'archive'] as const)(
    'keeps each %s action loading until its own request settles',
    async (action) => {
      const firstRequest = Promise.withResolvers<InboxMessageActionResponse>()
      const secondRequest = Promise.withResolvers<InboxMessageActionResponse>()
      const firstMessage = { ...message('first'), is_read: false }
      const secondMessage = { ...message('second'), is_read: false }
      const operation = action === 'read' ? markInboxRead : archiveInboxMessage
      operation.mockReturnValueOnce(firstRequest.promise).mockReturnValueOnce(secondRequest.promise)

      const { wrapper, toastStore } = await renderTab({
        items: [firstMessage, secondMessage],
        has_more: false,
      })
      const selector = action === 'read' ? 'button:first-child' : 'button:last-child'
      const actionButton = (id: string) =>
        wrapper.get<HTMLButtonElement>(
          `[data-notification-id="${id}"] .notification-item__actions ${selector}`
        )
      const firstButton = actionButton('first')
      const secondButton = actionButton('second')

      await firstButton.trigger('click')
      await secondButton.trigger('click')
      expect(firstButton.element.disabled).toBe(true)
      expect(secondButton.element.disabled).toBe(true)

      firstRequest.reject(new Error('First action failed'))
      await flushPromises()
      expect(firstButton.element.disabled).toBe(false)
      expect(secondButton.element.disabled).toBe(true)
      expect(toastStore.toasts).toMatchObject([
        {
          type: 'error',
          title: action === 'read' ? en.profile.markAsRead : en.profile.archiveAction,
          message: en.toast.actionFailed,
        },
      ])

      secondRequest.reject(new Error('Second action failed'))
      await flushPromises()
      expect(firstButton.element.disabled).toBe(false)
      expect(secondButton.element.disabled).toBe(false)
      expect(operation).toHaveBeenCalledTimes(2)
      expect(toastStore.toasts).toHaveLength(2)

      const retry = Promise.withResolvers<InboxMessageActionResponse>()
      operation.mockReturnValueOnce(retry.promise)
      await firstButton.trigger('click')
      expect(operation).toHaveBeenCalledTimes(3)
      wrapper.unmount()
      retry.reject(apiUnavailable)
      await flushPromises()
      expect(toastStore.toasts).toHaveLength(2)
    }
  )

  it.each(['read', 'archive'] as const)(
    'does not report a late %s action after the auth session changes',
    async (action) => {
      const pending = Promise.withResolvers<InboxMessageActionResponse>()
      const operation = action === 'read' ? markInboxRead : archiveInboxMessage
      operation.mockReturnValueOnce(pending.promise)
      const { wrapper, store, toastStore } = await renderTab({
        items: [{ ...message('previous-session'), is_read: false }],
        has_more: false,
      })
      const selector = action === 'read' ? 'button:first-child' : 'button:last-child'
      await wrapper.get(`.notification-item__actions ${selector}`).trigger('click')
      expect(operation).toHaveBeenCalledOnce()
      const requestSignal = operation.mock.calls[0]?.[1]?.signal
      expect(requestSignal).toBeInstanceOf(AbortSignal)
      expect(requestSignal?.aborted).toBe(false)

      transitionAuthSessionScope('next-user')
      store.$reset()
      expect(requestSignal?.aborted).toBe(true)
      pending.reject(apiUnavailable)
      await flushPromises()

      expect(toastStore.toasts).toHaveLength(0)
      expect(store.items).toHaveLength(0)
    }
  )

  it('keeps the focused button usable for retry and sends the same cursor after two failures', async () => {
    const { wrapper } = await renderTab()
    const original = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    const live = wrapper.find('[role="status"]')
    const first = Promise.withResolvers<InboxListResponse>()
    getInbox.mockReturnValueOnce(first.promise).mockRejectedValueOnce(apiUnavailable)
    original.element.focus()
    await original.trigger('click')

    expect(original.element.disabled).toBe(false)
    expect(original.attributes('aria-disabled')).toBe('true')
    expect(original.text()).toBe(en.common.loadingMore)
    expect(document.activeElement).toBe(original.element)
    await original.trigger('click')
    expect(getInbox).toHaveBeenCalledTimes(2)

    first.reject(apiUnavailable)
    await flushPromises()
    expect(live.element).toBe(wrapper.get('[role="status"]').element)
    expect(live.text()).toBe(en.notification.error.fetchFailed)
    expect(original.text()).toBe(en.common.retry)
    expect(original.attributes('aria-describedby')).toBe(live.attributes('id'))
    expect(wrapper.get('article').text()).toContain('Notification old')
    expect(document.activeElement).toBe(original.element)

    await original.trigger('click')
    await flushPromises()
    expect(live.text()).toBe(en.notification.error.fetchFailed)
    expect(original.text()).toBe(en.common.retry)
    expect(getInbox.mock.calls.map(([query]) => query?.cursor)).toEqual([null, cursor, cursor])
  })

  it('focuses the first new notification after a terminal page with overlap', async () => {
    const { wrapper } = await renderTab()
    getInbox.mockResolvedValueOnce({
      items: [message('old', '/old'), message('new', '/new')],
      has_more: false,
    })
    const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()

    expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
    expect(wrapper.findAll('article')).toHaveLength(2)
    expect(document.activeElement?.textContent?.trim()).toBe('Notification new')
  })

  it('focuses the newly paginated row rather than an overlapping live notification', async () => {
    const { wrapper, store, emitStreamEvent } = await renderStreamingTab()
    try {
      const pending = Promise.withResolvers<InboxListResponse>()
      getInbox.mockReturnValueOnce(pending.promise)
      const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
      button.element.focus()
      await button.trigger('click')

      const live = {
        ...message('live', '/live'),
        last_event_at: '2026-03-31T00:00:00Z',
        updated_at: '2026-03-31T00:00:00Z',
      }
      await emitStreamEvent({ event: 'message.created', data: live })
      expect(wrapper.get('article').text()).toContain('Notification live')

      pending.resolve({ items: [live, message('page', '/page')], has_more: false })
      await flushPromises()

      expect(wrapper.findAll('article')).toHaveLength(3)
      expect(document.activeElement?.textContent?.trim()).toBe('Notification page')
    } finally {
      store.stopStream()
    }
  })

  it('waits for the last page before showing an empty inbox', async () => {
    const { wrapper } = await renderTab({ items: [], has_more: true, next_cursor: cursor })
    expect(wrapper.text()).not.toContain(en.profile.noNotifications)
    getInbox
      .mockResolvedValueOnce({ items: [message('invalid')], has_more: true, next_cursor: cursor })
      .mockResolvedValueOnce({ items: [], has_more: false })
    const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.find('article').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(en.profile.noNotifications)
    expect(button.text()).toBe(en.common.retry)
    expect(document.activeElement).toBe(button.element)

    await button.trigger('click')
    await flushPromises()
    expect(getInbox.mock.calls.map(([query]) => query?.cursor)).toEqual([null, cursor, cursor])
    expect(wrapper.text()).toContain(en.profile.noNotifications)
    expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('[role="status"]').element)
  })

  it('keeps continuation retry when a stream update removes the last visible row', async () => {
    const { wrapper, store, emitStreamEvent } = await renderStreamingTab()
    try {
      const pending = Promise.withResolvers<InboxListResponse>()
      getInbox.mockReturnValueOnce(pending.promise)
      const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
      button.element.focus()
      await button.trigger('click')

      await emitStreamEvent({
        event: 'message.updated',
        data: {
          ...message('old', '/old'),
          archived_at: '2026-03-31T00:00:00Z',
          updated_at: '2026-03-31T00:00:00Z',
        },
      })
      expect(wrapper.find('article').exists()).toBe(false)
      expect(wrapper.text()).not.toContain(en.profile.noNotifications)
      expect(wrapper.get('.notifications-load-more button').element).toBe(button.element)

      pending.reject(apiUnavailable)
      await flushPromises()
      expect(wrapper.text()).not.toContain(en.profile.noNotifications)
      expect(button.text()).toBe(en.common.retry)
      expect(document.activeElement).toBe(button.element)

      getInbox.mockResolvedValueOnce({ items: [message('recovered')], has_more: false })
      await button.trigger('click')
      await flushPromises()
      expect(getInbox.mock.calls.map(([query]) => query?.cursor)).toEqual([null, cursor, cursor])
      expect(document.activeElement?.textContent?.trim()).toBe('Notification recovered')
    } finally {
      store.stopStream()
    }
  })

  it('focuses the visible completion message after a duplicate-only terminal page', async () => {
    const { wrapper } = await renderTab()
    getInbox.mockResolvedValueOnce({ items: [message('old', '/old')], has_more: false })
    const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()

    const completion = wrapper.get('[role="status"]')
    expect(completion.classes()).not.toContain('sr-only')
    expect(completion.text()).toBe(en.common.noMoreItems)
    expect(document.activeElement).toBe(completion.element)
  })

  it('leaves focus where the reader moved it while a page was pending', async () => {
    const { wrapper } = await renderTab()
    const pending = Promise.withResolvers<InboxListResponse>()
    getInbox.mockReturnValueOnce(pending.promise)
    const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    button.element.focus()
    await button.trigger('click')
    const previousNotification = wrapper.get<HTMLButtonElement>('article button').element
    previousNotification.focus()
    pending.resolve({ items: [message('new', '/new')], has_more: false })
    await flushPromises()

    expect(document.activeElement).toBe(previousNotification)
    expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
  })

  it('focuses the title when the new notification has no action', async () => {
    const { wrapper } = await renderTab()
    getInbox.mockResolvedValueOnce({ items: [message('plain')], has_more: false })
    const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()

    expect(document.activeElement?.textContent?.trim()).toBe('Notification plain')
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1')
  })

  it('does not leave old pagination or move focus after switching filters mid-request', async () => {
    const { wrapper, store } = await renderTab()
    const previousPage = Promise.withResolvers<InboxListResponse>()
    const filteredPage = Promise.withResolvers<InboxListResponse>()
    getInbox.mockReturnValueOnce(previousPage.promise)
    const button = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
    button.element.focus()
    await button.trigger('click')
    const filter = document.createElement('button')
    document.body.append(filter)
    try {
      filter.focus()
      getInbox.mockReturnValueOnce(filteredPage.promise)
      store.setCategory('system')
      await wrapper.vm.$nextTick()
      expect(getInbox.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
      expect(getInbox.mock.calls[2]?.[0]).toMatchObject({ category: 'system', cursor: null })
      expect(wrapper.findAll('article')).toHaveLength(0)
      expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)

      previousPage.resolve({ items: [message('stale')], has_more: false })
      filteredPage.resolve({ items: [message('filtered')], has_more: false })
      await flushPromises()
      expect(wrapper.findAll('article')).toHaveLength(1)
      expect(wrapper.get('article').text()).toContain('Notification filtered')
      expect(wrapper.get('[role="status"]').text()).toBe('')
      expect(document.activeElement).toBe(filter)
    } finally {
      filter.remove()
    }
  })

  it.each(['category', 'status'] as const)(
    'lets the new %s recover while the previous first-page retry is still pending',
    async (filter) => {
      const { wrapper, store } = await renderTab()
      getInbox.mockRejectedValueOnce(apiUnavailable)
      store.setCategory('system')
      await flushPromises()

      const previousRetry = Promise.withResolvers<InboxListResponse>()
      getInbox.mockReturnValueOnce(previousRetry.promise)
      expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
      const previousButton = wrapper.get<HTMLButtonElement>('.state-indicator--error button')
      expect(previousButton.text()).toBe(en.common.retry)
      await previousButton.trigger('click')
      expect(wrapper.find('.notifications-skeleton').exists()).toBe(true)

      const filteredPage = Promise.withResolvers<InboxListResponse>()
      getInbox.mockReturnValueOnce(filteredPage.promise)
      const category = filter === 'category' ? 'security' : 'system'
      if (filter === 'category') store.setCategory(category)
      else store.setStatus('unread')
      await wrapper.vm.$nextTick()

      expect(getInbox.mock.calls[2]?.[1]?.signal?.aborted).toBe(true)
      expect(wrapper.find('.notifications-skeleton').exists()).toBe(true)
      expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)

      filteredPage.reject(apiUnavailable)
      await flushPromises()
      expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
      const retry = wrapper.get<HTMLButtonElement>('.state-indicator--error button')
      expect(retry.text()).toBe(en.common.retry)
      expect(retry.element.disabled).toBe(false)

      const recovered: InboxMessage = { ...message('recovered'), category, is_read: false }
      getInbox.mockResolvedValueOnce({ items: [recovered], has_more: false })
      const filterControl = document.createElement('button')
      document.body.append(filterControl)
      try {
        await retry.trigger('click')
        filterControl.focus()
        await flushPromises()
        expect(getInbox.mock.lastCall?.[0]).toMatchObject({
          category,
          status: filter === 'status' ? 'unread' : 'all',
          cursor: null,
        })
        expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
        expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
        expect(wrapper.get('.notification-item__title').text()).toBe(recovered.title)
        expect(document.activeElement).toBe(filterControl)

        previousRetry.resolve({ items: [message('stale')], has_more: false })
        await flushPromises()
        expect(wrapper.findAll('article')).toHaveLength(1)
        expect(wrapper.get('.notification-item__title').text()).toBe(recovered.title)
        expect(document.activeElement).toBe(filterControl)
      } finally {
        filterControl.remove()
      }
    }
  )

  it('keeps first-page retry available when a live notification arrives after a failure', async () => {
    const { wrapper, store, emitStreamEvent } = await renderStreamingTab()
    try {
      getInbox.mockRejectedValueOnce(apiUnavailable)
      store.setCategory('system')
      await flushPromises()
      expect(wrapper.text()).toContain(en.notification.error.fetchFailed)

      const live = message('live', '/live')
      await emitStreamEvent({ event: 'message.created', data: live })
      expect(wrapper.get('article').text()).toContain(live.title)
      expect(wrapper.get('[role="status"]').text()).toBe(en.notification.error.fetchFailed)
      const retry = wrapper.get<HTMLButtonElement>('.notifications-load-more button')
      expect(retry.text()).toBe(en.common.retry)

      const page = Promise.withResolvers<InboxListResponse>()
      getInbox.mockReturnValueOnce(page.promise)
      retry.element.focus()
      await retry.trigger('click')
      expect(retry.attributes('aria-disabled')).toBe('true')
      await retry.trigger('click')
      expect(getInbox).toHaveBeenCalledTimes(3)
      expect(getInbox.mock.lastCall?.[0]).toMatchObject({ category: 'system', cursor: null })
      page.reject(apiUnavailable)
      await flushPromises()
      expect(wrapper.get('article').text()).toContain(live.title)
      expect(document.activeElement).toBe(retry.element)
      expect(retry.text()).toBe(en.common.retry)

      getInbox.mockResolvedValueOnce({ items: [live, message('older')], has_more: false })
      await retry.trigger('click')
      await flushPromises()
      expect(wrapper.findAll('article')).toHaveLength(2)
      expect(wrapper.text()).not.toContain(en.notification.error.fetchFailed)
      expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
    } finally {
      store.stopStream()
    }
  })

  it('keeps the initial failure on the original reset path', async () => {
    const { wrapper } = await renderTab(null)
    expect(wrapper.text()).toContain(en.notification.error.fetchFailed)
    expect(wrapper.find('.notifications-load-more button').exists()).toBe(false)
    getInbox.mockResolvedValueOnce({ items: [message('recovered')], has_more: false })
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(getInbox.mock.calls.map(([query]) => query?.cursor)).toEqual([null, null])
    expect(wrapper.get('article').text()).toContain('Notification recovered')
  })

  it('offers first-page retry if a live row arrives before the initial list recovers', async () => {
    const { wrapper, store, emitStreamEvent } = await renderStreamingTab(null)
    try {
      const live = message('live')
      await emitStreamEvent({ event: 'message.created', data: live })
      await flushPromises()
      expect(wrapper.get('article').text()).toContain(live.title)
      expect(wrapper.get('[role="status"]').text()).toBe(en.notification.error.fetchFailed)

      getInbox.mockResolvedValueOnce({ items: [live, message('older')], has_more: false })
      await wrapper.get('.notifications-load-more button').trigger('click')
      await flushPromises()
      expect(getInbox.mock.calls.map(([query]) => query?.cursor)).toEqual([null, null])
      expect(wrapper.findAll('article')).toHaveLength(2)
      expect(wrapper.text()).not.toContain(en.notification.error.fetchFailed)
    } finally {
      store.stopStream()
    }
  })
})

describe('ProfileNotificationsTab navigation receipts', () => {
  beforeEach(() => {
    transitionAuthSessionScope('reader')
  })
  afterEach(() => {
    transitionAuthSessionScope(null)
  })

  it.each([true, false])(
    'opens the selected notification without waiting for its read receipt: %s',
    async (result) => {
      const item = { ...message('selected', '/selected'), is_read: false }
      const { wrapper, store, router } = await renderTab({ items: [item], has_more: false })
      const receipt = Promise.withResolvers<boolean>()
      vi.spyOn(store, 'markAsRead').mockReturnValue(receipt.promise)
      await wrapper.get('.notification-item__open').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/selected')
      receipt.resolve(result)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/selected')
    }
  )

  it.each(['older first', 'newer first'] as const)(
    'keeps the latest notification choice when %s finishes',
    async (order) => {
      const items = [
        { ...message('older', '/older'), is_read: false },
        { ...message('newer', '/newer'), is_read: false },
      ]
      const { wrapper, store, router } = await renderTab({ items, has_more: false })
      const first = Promise.withResolvers<void>()
      const second = Promise.withResolvers<void>()
      router.beforeEach((to) => (to.path === '/older' ? first.promise : second.promise))
      const markAsRead = vi.spyOn(store, 'markAsRead').mockResolvedValue(true)
      const choices = wrapper.findAll('.notification-item__open')
      await choices[0]!.trigger('click')
      await flushPromises()
      await choices[1]!.trigger('click')
      await flushPromises()
      if (order === 'older first') first.resolve()
      else second.resolve()
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(order === 'older first' ? '/' : '/newer')
      if (order === 'older first') second.resolve()
      else first.resolve()
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/newer')
      expect(markAsRead).toHaveBeenCalledExactlyOnceWith('newer')
    }
  )

  it.each(['unmount', 'route departure', 'account change'] as const)(
    'does not navigate from a late read receipt after %s',
    async (change) => {
      const item = { ...message('older', '/older'), is_read: false }
      const { wrapper, store, router } = await renderTab({ items: [item], has_more: false })
      const receipt = Promise.withResolvers<boolean>()
      vi.spyOn(store, 'markAsRead').mockReturnValueOnce(receipt.promise)
      await wrapper.get('.notification-item__open').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/older')

      let expectedRoute = '/older'
      if (change === 'unmount') {
        wrapper.unmount()
        expectedRoute = router.currentRoute.value.fullPath
      } else if (change === 'route departure') {
        expectedRoute = '/elsewhere'
        await router.push(expectedRoute)
      } else transitionAuthSessionScope('another-reader')

      receipt.resolve(true)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(expectedRoute)
    }
  )
})
