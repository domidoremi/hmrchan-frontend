import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { reactive } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { consumeInboxStream, inboxService, type InboxBulkActionResponse } from '@/api/inboxService'
import en from '@/i18n/locales/en.json'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { useToastStore } from '@/stores/toast'
import ProfileNotificationsPage from '@/views/ProfileNotificationsPage.vue'
import ProfileLayout from '../ProfileLayout.vue'

const auth = reactive<{ user: { id: string } | null }>({ user: null })

vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('@/api/inboxService', () => ({
  inboxService: {
    getInbox: vi.fn(),
    getInboxSummary: vi.fn(),
    openInboxStreamResponse: vi.fn(),
    markAllInboxRead: vi.fn(),
  },
  consumeInboxStream: vi.fn(),
}))

enableAutoUnmount(afterEach)

function changeSession(id: string | null) {
  transitionAuthSessionScope(id)
  resetPrivateSessionState()
  auth.user = id ? { id } : null
}

afterEach(() => changeSession(null))

async function openNotifications() {
  vi.clearAllMocks()
  changeSession('alice')
  const pinia = createPinia()
  onTestFinished(() => disposePinia(pinia))
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/profile',
        component: ProfileLayout,
        children: [
          { path: '', name: 'profile', component: { template: '<div>Overview</div>' } },
          { path: 'notifications', name: 'notifications', component: ProfileNotificationsPage },
        ],
      },
      { path: '/login', component: { template: '<div>Login</div>' } },
    ],
  })
  await router.push('/profile/notifications')
  vi.mocked(inboxService.getInbox).mockResolvedValue({ items: [], has_more: false })
  vi.mocked(inboxService.getInboxSummary).mockImplementation(async () => {
    const unread = { count: auth.user?.id === 'alice' ? 2 : 7, is_capped: false }
    const empty = { count: 0, is_capped: false }
    return { total: unread, categories: { interaction: unread, system: empty, security: empty } }
  })
  vi.mocked(inboxService.openInboxStreamResponse).mockResolvedValue(new Response())
  vi.mocked(consumeInboxStream).mockImplementation(
    (_, { signal }) =>
      new Promise<void>((resolve) => {
        signal?.addEventListener('abort', () => resolve(), { once: true })
      })
  )
  const wrapper = mount(RouterView, {
    global: {
      plugins: [pinia, router, createI18n({ legacy: false, locale: 'en', messages: { en } })],
      stubs: { AnimatedIcon: true, transition: false },
    },
  })
  await flushPromises()
  return { wrapper, router, toast: useToastStore(pinia) }
}

describe('ProfileLayout', () => {
  it.each(['alice', 'bob'])('reloads the inbox after starting a new session for %s', async (id) => {
    const { wrapper, toast } = await openNotifications()
    const count = '.notifications-overview__count'
    expect(wrapper.get(count).text()).toBe('2')
    const oldStream = vi.mocked(inboxService.openInboxStreamResponse).mock.lastCall?.[0]?.signal
    const pending = Promise.withResolvers<InboxBulkActionResponse>()
    vi.mocked(inboxService.markAllInboxRead).mockReturnValueOnce(pending.promise)
    await wrapper.get('.notifications-header-actions button:last-child').trigger('click')
    expect(inboxService.markAllInboxRead).toHaveBeenCalledOnce()

    changeSession(id)
    pending.reject(new Error('Cancelled'))
    await flushPromises()
    expect(oldStream?.aborted).toBe(true)
    expect(toast.toasts).toEqual([])
    expect(inboxService.getInbox).toHaveBeenCalledTimes(2)
    expect(inboxService.openInboxStreamResponse).toHaveBeenCalledTimes(2)
    expect(wrapper.get(count).text()).toBe(id === 'alice' ? '2' : '7')
  })

  it('keeps the inbox on a profile refresh and stops the stream on child navigation', async () => {
    const { wrapper, router } = await openNotifications()
    const stream = vi.mocked(inboxService.openInboxStreamResponse).mock.lastCall?.[0]?.signal
    auth.user = { id: 'alice' }
    await router.replace('/profile/notifications?returnTo=/profile')
    expect(inboxService.getInbox).toHaveBeenCalledOnce()
    expect(stream?.aborted).toBe(false)
    await router.push('/profile')
    await vi.waitFor(() => expect(wrapper.text()).toBe('Overview'))
    expect(stream?.aborted).toBe(true)
  })

  it('removes the inbox at logout before navigation completes', async () => {
    const { wrapper, router } = await openNotifications()
    changeSession(null)
    await flushPromises()
    expect(wrapper.findComponent(ProfileNotificationsPage).exists()).toBe(false)
    expect(inboxService.getInbox).toHaveBeenCalledOnce()
    await wrapper.get('a').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value).toMatchObject({
      path: '/login',
      query: { redirect: '/profile/notifications' },
    })
  })
})
