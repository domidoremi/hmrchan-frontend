import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { h, provide, shallowRef } from 'vue'
import { createRouter, createWebHistory, RouterView } from 'vue-router'
import { expect, onTestFinished, vi } from 'vitest'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import JournalPage from '../JournalPage.vue'
import { journalKey, journalSavesKey, useJournalSaveScope } from '../context'
import { journalDialogsKey, type useJournalDialogs } from '../useJournalDialogs'
import { journalEventsKey } from '../useJournalEvents'
import { createJournalTestI18n } from './journalTestI18n'

export async function renderJournalList(path: string, initialize?: () => void) {
  const pinia = createPinia()
  const previous = { state: window.history.state, url: location.href }
  window.history.replaceState(null, '', path)
  const history = createWebHistory()
  const router = createRouter({
    history,
    routes: [
      { path: '/profile/favorites', name: 'profile-favorites', component: JournalPage },
      { path: '/explore', name: 'explore', component: JournalPage },
      { path: '/post/:id', name: 'post-detail', component: { template: '<main>Detail</main>' } },
    ],
  })
  const remember = vi.fn<ReturnType<typeof useJournalDialogs>['remember']>()
  const openPost = vi.fn<ReturnType<typeof useJournalDialogs>['openPost']>()
  const wrapper = mount(
    {
      setup() {
        initialize?.()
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
        plugins: [router, pinia, createJournalTestI18n('en')],
        provide: {
          [journalKey as symbol]: shallowRef(null),
          [journalDialogsKey as symbol]: { remember, openPost },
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
    disposePinia(pinia)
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
    pinia,
    router,
    wrapper,
    remember,
    openPost,
    traverse,
    back: (target = path) => traverse(target, -1),
    forward: (target: string) => traverse(target, 1),
    more,
  }
}
