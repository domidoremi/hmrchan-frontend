import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { h, provide, shallowRef } from 'vue'
import { createRouter, createWebHistory, RouterView } from 'vue-router'
import { expect, it, onTestFinished, vi } from 'vitest'
import { searchService } from '@/api/searchService'
import { postService, type PostListItem } from '@/api/postService'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { invalidatePostEntityRefresh } from '@/utils/cache/postEntityRefresh'
import JournalPage from '../JournalPage.vue'
import { journalKey, journalSavesKey, useJournalSaveScope } from '../context'
import { journalDialogsKey } from '../useJournalDialogs'
import { journalEventsKey } from '../useJournalEvents'
import { createJournalTestI18n } from './journalTestI18n'

vi.mock('@/config/designEdition', () => ({ designEdition: 'archive' }))

function page(ids: string[], next: string | null = null) {
  return {
    items: ids.map((id): PostListItem => ({
      id,
      title: 'Post ' + id,
      platform: 'twitter',
      content: id,
      author_name: 'Author',
      published_at: '2026-11-30T00:00:00Z',
      view_count: 0,
      like_count: 0,
      comment_count: 0,
      media_count: 0,
    })),
    has_more: next !== null,
    next_cursor: next,
  }
}

const list = '/explore?view=list&platform=twitter&q=summer#results'
const detail = '/post/second?mediaId=picture'
async function render(path: string) {
  const previous = { state: window.history.state, url: location.href }
  window.history.replaceState(null, '', path)
  const history = createWebHistory()
  const router = createRouter({
    history,
    routes: [
      { path: '/explore', name: 'explore', component: JournalPage },
      { path: '/post/:id', name: 'post-detail', component: { template: '<main>Detail</main>' } },
    ],
  })
  const remember = vi.fn()
  const wrapper = mount(
    {
      setup() {
        provide(
          journalSavesKey,
          useJournalSaveScope(() => undefined)
        )
        return () => h(RouterView)
      },
    },
    {
      attachTo: document.body,
      global: {
        plugins: [router, createPinia(), createJournalTestI18n('en')],
        provide: {
          [journalKey as symbol]: shallowRef(null),
          [journalDialogsKey as symbol]: { remember, openPost: vi.fn() },
          [journalEventsKey as symbol]: { remember: vi.fn(), reminders: shallowRef(new Set()) },
        },
        stubs: { JournalIcon: true, JournalImage: true },
      },
    }
  )
  onTestFinished(() => {
    wrapper.unmount()
    history.destroy()
    window.history.replaceState(previous.state, '', previous.url)
    resetPrivateSessionState()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })
  await router.isReady()
  await vi.dynamicImportSettled()
  await flushPromises()
  async function traverse(target: string, delta: number) {
    router.go(delta)
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(target))
    await vi.dynamicImportSettled()
    await flushPromises()
  }
  async function more() {
    await wrapper.get('.load-more button').trigger('click')
    await flushPromises()
  }
  return {
    router,
    wrapper,
    remember,
    back: (target = path) => traverse(target, -1),
    forward: (target: string) => traverse(target, 1),
    more,
  }
}

it('restores the original Explore entry, selection and cursor before requesting more search results', async () => {
  const search = vi
    .spyOn(searchService, 'searchPosts')
    .mockResolvedValueOnce(page(['first'], 'next+/='))
    .mockResolvedValueOnce(page(['second', 'third'], 'final'))
    .mockResolvedValueOnce(page(['third', 'fourth']))
  const { router, wrapper, remember, back, more } = await render(list)
  await more()
  await wrapper.get('[data-select-post="third"]').trigger('click')
  wrapper.get('.archive-result-list').element.scrollTop = 260
  await wrapper.get('input[type="search"]').setValue('unfinished')
  await router.push(detail)
  expect(wrapper.find('.archive-result-list').exists()).toBe(false)
  expect(JSON.stringify(history.state)).not.toContain('next+/=')
  remember.mockClear()
  await back()
  expect(search).toHaveBeenCalledTimes(2)
  expect(JSON.stringify(history.state)).not.toContain('final')
  expect(wrapper.get<HTMLInputElement>('input[type="search"]').element.value).toBe('summer')
  expect(wrapper.get('.archive-result-row[aria-pressed="true"]').attributes('data-post')).toBe(
    'third'
  )
  expect(wrapper.get('.preview-face').attributes('data-post')).toBe('third')
  expect(wrapper.get('.archive-result-list').element.scrollTop).toBe(260)
  expect(remember).toHaveBeenCalledWith(
    expect.arrayContaining([expect.objectContaining({ id: 'second' })])
  )
  await more()
  expect(search.mock.calls[2]?.[0]).toEqual({
    q: 'summer',
    platform: 'twitter',
    cursor: 'final',
    limit: 24,
  })
  expect(wrapper.findAll('[data-select-post]').map((row) => row.attributes('data-post'))).toEqual([
    'first',
    'second',
    'third',
    'fourth',
  ])
})

it('starts a fresh search without the old cursor when filters change after Back', async () => {
  const search = vi
    .spyOn(searchService, 'searchPosts')
    .mockResolvedValueOnce(page(['second'], 'next'))
    .mockResolvedValueOnce(page(['new-result'], 'next'))
    .mockResolvedValueOnce(page(['another-result']))
  const { router, wrapper, back, more } = await render(list)
  await router.push(detail)
  await back()
  await router.replace('/explore?view=list&q=winter')
  await flushPromises()
  expect(wrapper.get('[data-select-post]').attributes('data-post')).toBe('new-result')
  await more()
  expect(search.mock.calls.map(([params]) => [params.q, params.cursor])).toEqual([
    ['summer', null],
    ['winter', null],
    ['winter', 'next'],
  ])
  expect(wrapper.find('[data-select-post="another-result"]').exists()).toBe(true)
})

it('ignores a late continuation and allows retry at the old cursor after Back', async () => {
  const late = Promise.withResolvers<ReturnType<typeof page>>()
  const listPosts = vi
    .spyOn(postService, 'listPosts')
    .mockResolvedValueOnce(page(['first'], 'cursor'))
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(page(['second']))
  const { router, wrapper, back, more } = await render('/explore?view=grid')
  await more()
  await router.push('/post/first')
  await back()
  late.resolve(page(['obsolete']))
  await flushPromises()
  expect(listPosts).toHaveBeenCalledTimes(2)
  await more()
  expect(listPosts.mock.calls[2]?.[0]).toMatchObject({ cursor: 'cursor' })
  expect(wrapper.findAll('.next-gallery-card').map((row) => row.attributes('data-post'))).toEqual([
    'first',
    'second',
  ])
})

it('retains the retry action and rejects an earlier page cursor even after returning', async () => {
  const search = vi
    .spyOn(searchService, 'searchPosts')
    .mockResolvedValueOnce(page(['first'], 'next'))
    .mockResolvedValueOnce(page(['second'], 'last'))
    .mockRejectedValueOnce(new Error('Failed page'))
    .mockResolvedValueOnce(page(['unexpected'], 'next'))
    .mockResolvedValueOnce(page(['last']))
  const { router, wrapper, back, more } = await render(list)
  await more()
  await more()
  await router.push(detail)
  await back()
  expect(wrapper.find('.journal-browse-state[data-state="error"]').exists()).toBe(true)
  await more()
  expect(wrapper.find('[data-select-post="unexpected"]').exists()).toBe(false)
  expect(wrapper.find('.journal-browse-state[data-state="error"]').exists()).toBe(true)
  await more()
  expect(search.mock.calls.map(([params]) => params.cursor)).toEqual([
    null,
    'next',
    'last',
    'last',
    'last',
  ])
  expect(wrapper.find('[data-select-post="last"]').exists()).toBe(true)
})

it('does not give a previous entry the results from a newer visit at the same URL', async () => {
  const search = vi
    .spyOn(searchService, 'searchPosts')
    .mockResolvedValueOnce(page(['first']))
    .mockResolvedValueOnce(page(['unrelated'], 'another-page'))
    .mockResolvedValueOnce(page(['fresh']))
  const { router, wrapper, back } = await render(list)
  await router.push(detail)
  await router.push(list)
  await vi.dynamicImportSettled()
  await flushPromises()
  expect(wrapper.get('[data-select-post]').attributes('data-post')).toBe('unrelated')
  await back(detail)
  await back()
  expect(wrapper.get('[data-select-post]').attributes('data-post')).toBe('fresh')
  expect(search).toHaveBeenCalledTimes(3)
})

it('keeps new pages after a view change followed by Forward and Back', async () => {
  const search = vi
    .spyOn(searchService, 'searchPosts')
    .mockResolvedValueOnce(page(['first'], 'next'))
    .mockResolvedValueOnce(page(['second']))
    .mockResolvedValueOnce(page(['fresh']))
  const { router, wrapper, back, forward, more } = await render(list.replace('#results', ''))
  await router.push(list)
  await flushPromises()
  await router.push(detail)
  await back(list)
  const grid = list.replace('view=list', 'view=grid')
  await router.replace(grid)
  await more()
  await forward(detail)
  await back(grid)
  expect(search).toHaveBeenCalledTimes(2)
  expect(wrapper.findAll('.next-gallery-card').map((row) => row.attributes('data-post'))).toEqual([
    'first',
    'second',
  ])
})

it.each(['account change', 'session reset'])(
  'keeps public results visible on %s but never saves them for another session',
  async (change) => {
    const search = vi
      .spyOn(searchService, 'searchPosts')
      .mockResolvedValueOnce(page(['first'], 'next'))
      .mockResolvedValueOnce(page(['second'], 'old-cursor'))
      .mockResolvedValueOnce(page(['fresh']))
    const { router, wrapper, more, back } = await render(list)
    await more()
    if (change === 'session reset') resetPrivateSessionState()
    else {
      transitionAuthSessionScope('other')
      onTestFinished(() => {
        transitionAuthSessionScope(null)
      })
    }
    await flushPromises()
    expect(search).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-select-post="second"]').exists()).toBe(true)
    await router.push(detail)
    await back()
    expect(search.mock.calls.map(([params]) => params.cursor)).toEqual([null, 'next', null])
    expect(wrapper.get('[data-select-post]').attributes('data-post')).toBe('fresh')
  }
)

it.each(['session reset', 'unavailable result'])(
  'can resume a new search after a %s',
  async (reason) => {
    const search = vi
      .spyOn(searchService, 'searchPosts')
      .mockResolvedValueOnce(page(['first']))
      .mockResolvedValueOnce(page(['second']))
    const { router, wrapper, back } = await render(list)
    if (reason === 'session reset') resetPrivateSessionState()
    else invalidatePostEntityRefresh('first')
    const winter = list.replace('summer', 'winter')
    await router.replace(winter)
    await flushPromises()
    await router.push(detail)
    await back(winter)
    expect(search).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-select-post]').attributes('data-post')).toBe('second')
  }
)

it.each([true, false])(
  'checks invalidations while Explore is still open (affected post in results: %s)',
  async (affected) => {
    const id = '019ab001-0000-7000-8000-000000000001'
    const search = vi
      .spyOn(searchService, 'searchPosts')
      .mockResolvedValueOnce(page([affected ? id : 'other'], 'next'))
      .mockResolvedValueOnce(page(['second']))
      .mockResolvedValueOnce(page(['fresh']))
    const { router, wrapper, more, back } = await render(list)
    invalidatePostEntityRefresh(id.toUpperCase())
    await more()
    await router.push(detail)
    await back()
    expect(search).toHaveBeenCalledTimes(affected ? 3 : 2)
    expect(wrapper.get('[data-select-post]').attributes('data-post')).toBe(
      affected ? 'fresh' : 'other'
    )
  }
)

it.each([true, false])(
  'checks cache invalidation across nested details (affected post in results: %s)',
  async (affected) => {
    const id = '019ab001-0000-7000-8000-000000000001'
    const search = vi
      .spyOn(searchService, 'searchPosts')
      .mockResolvedValueOnce(page([affected ? id : 'other', 'second']))
      .mockResolvedValueOnce(page(['fresh']))
    const { router, wrapper, back } = await render(list)
    await router.push(detail)
    await router.push('/post/' + id)
    invalidatePostEntityRefresh(id.toUpperCase())
    await back(detail)
    await back()
    expect(search).toHaveBeenCalledTimes(affected ? 2 : 1)
    expect(wrapper.get('[data-select-post]').attributes('data-post')).toBe(
      affected ? 'fresh' : 'other'
    )
  }
)

it.each(['new visit', 'session reset', 'account change', 'expired', 'unavailable post'])(
  'reloads on %s instead of reusing a previous result',
  async (reason) => {
    const search = vi
      .spyOn(searchService, 'searchPosts')
      .mockResolvedValueOnce(page(['second']))
      .mockResolvedValueOnce(page(['fresh']))
    const { router, wrapper, back } = await render(list)
    await router.push(detail)
    if (reason === 'unavailable post') invalidatePostEntityRefresh('second')
    if (reason === 'session reset') resetPrivateSessionState()
    if (reason === 'account change') {
      transitionAuthSessionScope('other')
      onTestFinished(() => {
        transitionAuthSessionScope(null)
      })
    }
    if (reason === 'expired') vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 30 * 60 * 1000)
    if (reason === 'new visit') {
      await router.push(list)
      await vi.dynamicImportSettled()
      await flushPromises()
    } else await back()
    expect(search).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-select-post]').attributes('data-post')).toBe('fresh')
  }
)
