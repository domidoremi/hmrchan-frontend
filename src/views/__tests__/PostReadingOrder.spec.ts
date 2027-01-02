import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { createRouter, createWebHistory, RouterView } from 'vue-router'
import { expect, it, onTestFinished, vi } from 'vitest'
import { useSettingsStore } from '@/stores'
import { clearPostNavigationContext } from '@/utils/postNavigation'
import PostDetailPage from '../PostDetailPage.vue'
import SearchPage from '../SearchPage.vue'

const shared = '01950000-0000-7000-8000-000000000001'
const next = '01950000-0000-7000-8000-000000000002'
const other = '01950000-0000-7000-8000-000000000003'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  apiClient: {
    async get(endpoint: string) {
      const { pathname, searchParams } = new URL(endpoint, 'https://fixture.invalid')
      const page = { has_more: false, next_cursor: null }
      if (pathname === '/search/authors') return { ...page, items: [] }
      if (pathname !== '/search/posts') throw new Error('Unexpected request: ' + endpoint)
      const ids = [shared, searchParams.get('q') === 'first' ? next : other]
      return { ...page, items: ids.map((id) => ({ id, platform: 'twitter', title: id })) }
    },
  },
}))
vi.mock('@/composables/useCachedPosts', () => ({
  shouldUseStalePostDetailOnError: vi.fn(),
  useCachedPost: () => ({
    load: async (id: string) => ({
      data: {
        id,
        title: id,
        platform: 'twitter',
        media_files: [],
        media_count: 0,
        external_links: [],
      },
      fromCache: false,
    }),
  }),
}))
vi.mock('@/components/business/PostCard.vue', () => ({
  default: {
    props: ['post'],
    emits: ['click'],
    template: `<button class="result" @click="$emit('click', post.id, null)">{{ post.title }}</button>`,
  },
}))

async function openFirstResult() {
  const previous = { state: history.state, url: location.href }
  history.replaceState(null, '', '/search?q=first')
  const webHistory = createWebHistory()
  const router = createRouter({
    history: webHistory,
    routes: [
      { path: '/search', name: 'search', component: SearchPage },
      { path: '/post/:id', name: 'post-detail', component: PostDetailPage },
      { path: '/', name: 'home', component: { template: '<main>Home</main>' } },
    ],
  })
  const pinia = createPinia()
  useSettingsStore(pinia).settings.enableSwipeNavigation = true
  const i18n = createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false })
  const wrapper = mount(RouterView, {
    global: {
      plugins: [router, pinia, i18n],
      stubs: { PostActionStrip: true, CommentList: true, AnimatedIcon: true },
    },
  })
  onTestFinished(() => {
    wrapper.unmount()
    webHistory.destroy()
    history.replaceState(previous.state, '', previous.url)
    clearPostNavigationContext()
    disposePinia(pinia)
  })
  async function open() {
    await flushPromises()
    await wrapper.get('.result').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/post/' + shared)
    expect(wrapper.find('.post-stage').exists()).toBe(true)
  }
  function wheel() {
    const event = new WheelEvent('wheel', { deltaX: 160, cancelable: true })
    wrapper.get('.post-stage').element.dispatchEvent(event)
    return event.defaultPrevented
  }
  await router.isReady()
  await open()
  return { router, open, wheel, wrapper }
}

it('returns to the original search order through two identical detail URLs in browser history', async () => {
  const { router, open, wheel } = await openFirstResult()
  const first = history.state
  expect(JSON.stringify(first)).not.toContain(next)
  await router.push('/search?q=second')
  await open()
  router.go(-2)
  await vi.waitFor(() => expect(history.state.position).toBe(first.position))
  await flushPromises()
  wheel()
  wheel()
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/post/' + next)
  expect(first.postList).toEqual(expect.any(String))
  expect(history.state.postList).toBe(first.postList)
  expect(JSON.stringify(history.state)).not.toContain(other)
})

it('requires a new confirmation after going forward to the same post in another search', async () => {
  const { router, open, wheel } = await openFirstResult()
  const first = history.state.postList
  await router.push('/search?q=second')
  await open()
  const second = history.state.postList
  expect(second).not.toBe(first)
  router.go(-2)
  await vi.waitFor(() => expect(history.state.postList).toBe(first))
  expect(wheel()).toBe(true)
  router.go(2)
  await vi.waitFor(() => expect(history.state.postList).toBe(second))
  expect(wheel()).toBe(true)
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/post/' + shared)
  expect(wheel()).toBe(true)
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/post/' + other)
  expect(history.state.postList).toBe(second)
})

it('stops at a separate media link and resumes only on returning to the list-owned detail', async () => {
  const { router, wheel } = await openFirstResult()
  await router.push('/post/' + shared + '?mediaId=photo')
  await flushPromises()
  expect(wheel()).toBe(false)
  expect(wheel()).toBe(false)
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/post/' + shared))
  wheel()
  wheel()
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/post/' + next)
})

it('does not borrow the most recent search order when opening the same post from home', async () => {
  const { router, wheel } = await openFirstResult()
  await router.push('/')
  await router.push('/post/' + shared)
  await flushPromises()
  expect(wheel()).toBe(false)
  expect(wheel()).toBe(false)
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/post/' + shared)
})

it('keeps the four visited lists when opening a fifth result is cancelled', async () => {
  const { router, open, wheel, wrapper } = await openFirstResult()
  const first = history.state
  for (let n = 2; n <= 4; n++) {
    await router.push('/search?q=search' + n)
    await open()
  }
  await router.push('/search?q=fifth')
  await flushPromises()
  const allow = router.beforeEach((to) => to.name !== 'post-detail')
  await wrapper.get('.result').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/search?q=fifth')
  allow()
  router.go(first.position - history.state.position)
  await vi.waitFor(() => expect(history.state.postList).toBe(first.postList))
  await flushPromises()
  wheel()
  wheel()
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/post/' + next)
})
