import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, shallowRef } from 'vue'
import { decodeDiscussionDraft } from '@/composables/useDiscussionDraft'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { getActiveUpdateBlockerIds } from '@/utils/app-update/updateBlockers'
import JournalPage from '../JournalPage.vue'
import { journalKey } from '../context'
import { journalDialogsKey } from '../useJournalDialogs'
import { journalEventsKey } from '../useJournalEvents'
import type { JournalRuntime } from '../runtime'
import { createJournalTestI18n } from './journalTestI18n'

const mocks = vi.hoisted(() => ({
  auth: {
    user: { id: 'account-a' } as { id: string } | undefined,
    isAuthenticated: true,
  },
  ensureAccount: vi.fn<() => Promise<void>>(),
  checkFavorited: vi.fn<() => Promise<boolean>>(),
  addFavorite: vi.fn<() => Promise<{ success: boolean }>>(),
  push: vi.fn(),
  toast: vi.fn(),
  openDialog: vi.fn(),
  create: vi.fn(),
  addDiscussion: vi.fn(),
}))

vi.mock('@/api', () => ({ discussionService: { create: mocks.create }, searchService: {} }))
vi.mock('@/config/designEdition', () => ({ designEdition: 'editorial' }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ name: 'home', path: '/', fullPath: '/', query: {} }),
  useRouter: () => ({ push: mocks.push }),
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useToastStore: () => ({ success: mocks.toast, error: mocks.toast }),
  useFavoritesStore: () => ({
    items: [],
    checkFavorited: mocks.checkFavorited,
    addFavorite: mocks.addFavorite,
  }),
}))
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ settings: { appearancePreset: 'fluent-workspace' } }),
}))
vi.mock('@/services/authSurface', () => ({ ensureAuthStoreLoaded: mocks.ensureAccount }))
vi.mock('@/utils/modernAPIs', () => ({
  createVisibilityObserver: () => ({ observe: vi.fn(), disconnect: vi.fn() }),
}))
vi.mock('../useJournalDialogs', () => ({ journalDialogsKey: Symbol('dialogs') }))
vi.mock('../useJournalEvents', () => ({ journalEventsKey: Symbol('events') }))
vi.mock('../useJournalDiscussion', () => ({
  useJournalDiscussion: () => ({ open: vi.fn() }),
}))
vi.mock('../useJournalData', async () => {
  const { ref } = await import('vue')
  return {
    useJournalData: () => ({
      posts: ref([]),
      events: ref([]),
      discussions: ref([]),
      addDiscussion: mocks.addDiscussion,
      resourceStates: ref({ posts: 'ready', events: 'ready', discussions: 'ready' }),
      loading: ref(false),
      error: ref(''),
      hasMore: ref(false),
      load: vi.fn(),
      fixture: ref(false),
      month: ref('2026-12'),
    }),
  }
})
vi.mock('../asyncView', async () => {
  const { defineComponent } = await import('vue')
  return {
    journalAsyncView: () => defineComponent({ render: () => null }),
    useJournalModuleRecovery: () => undefined,
  }
})
vi.mock('../editions/EditorialHome.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      emits: ['save'],
      setup(_props, { emit }) {
        return () =>
          h('div', [
            h(
              'button',
              {
                'data-save': '',
                onClick: (event: MouseEvent) =>
                  emit('save', { id: '019ab001-0000-7000-8000-000000000001' }, event),
              },
              'Save'
            ),
            h('button', { 'data-action': 'compose' }, 'Compose'),
          ])
      },
    }),
  }
})

let wrapper: VueWrapper | undefined

beforeEach(async () => {
  vi.resetAllMocks()
  mocks.auth = reactive({ user: { id: 'account-a' }, isAuthenticated: true })
  mocks.ensureAccount.mockResolvedValue(undefined)
  mocks.checkFavorited.mockResolvedValue(false)
  mocks.addFavorite.mockResolvedValue({ success: true })
  const runtime = {
    UI: { toast: mocks.toast, openDialog: mocks.openDialog },
    Experience: { savedFeedback: vi.fn() },
    mount: vi.fn(),
  } as unknown as JournalRuntime
  wrapper = mount(JournalPage, {
    attachTo: document.body,
    global: {
      plugins: [createJournalTestI18n('en')],
      provide: {
        [journalKey as symbol]: shallowRef(runtime),
        [journalDialogsKey as symbol]: { remember: vi.fn() },
        [journalEventsKey as symbol]: { remember: vi.fn() },
      },
    },
  })
  await flushPromises()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  document.body.innerHTML = ''
  localStorage.removeItem('momichan:discussion-draft:v1:account-a')
})

it('saves the draft and cancels the pending publish on native dialog close', async () => {
  const request = Promise.withResolvers<{ id: string }>()
  mocks.create.mockReturnValueOnce(request.promise)
  mocks.openDialog.mockImplementationOnce((html: string) => {
    document.body.insertAdjacentHTML('beforeend', html)
  })
  await wrapper!.get('[data-action="compose"]').trigger('click')
  await vi.waitFor(() => expect(document.querySelector('#discussion-form')).not.toBeNull())
  const form = new DOMWrapper(document.querySelector<HTMLFormElement>('#discussion-form')!)
  await form.get('input').setValue('My title')
  await form.get('textarea').setValue('My unfinished discussion')
  await form.trigger('submit')
  const signal = mocks.create.mock.calls[0]![1].signal as AbortSignal
  expect(signal.aborted).toBe(false)
  expect(getActiveUpdateBlockerIds()).toContain('discussion-composer:create')

  document.dispatchEvent(new Event('dialogclosed'))

  expect(signal.aborted).toBe(true)
  expect(document.querySelector('#discussion-form')).toBeNull()
  expect(getActiveUpdateBlockerIds()).not.toContain('discussion-composer:create')
  request.resolve({ id: 'late-discussion' })
  await flushPromises()
  expect(mocks.addDiscussion).not.toHaveBeenCalled()
  expect(mocks.toast).not.toHaveBeenCalled()
  expect(
    decodeDiscussionDraft(localStorage.getItem('momichan:discussion-draft:v1:account-a'))
  ).toMatchObject({ title: 'My title', content: 'My unfinished discussion' })
})

describe.each(['save', 'compose'] as const)('Journal page %s account entry', (action) => {
  const selector = action === 'save' ? '[data-save]' : '[data-action="compose"]'
  const performed = () => (action === 'save' ? mocks.addFavorite : mocks.openDialog)

  it.each(['account change', 'session reset', 'unmount'] as const)(
    'ignores an authenticated entry invalidated by %s',
    async (invalidation) => {
      const account = Promise.withResolvers<void>()
      mocks.ensureAccount.mockReturnValueOnce(account.promise)
      await wrapper!.get(selector).trigger('click')
      expect(mocks.ensureAccount).toHaveBeenCalledOnce()

      if (invalidation === 'account change') mocks.auth.user = { id: 'account-b' }
      else if (invalidation === 'session reset') resetPrivateSessionState()
      else {
        wrapper!.unmount()
        wrapper = undefined
      }
      account.resolve()
      await flushPromises()

      expect(mocks.checkFavorited).not.toHaveBeenCalled()
      expect(performed()).not.toHaveBeenCalled()
      expect(mocks.toast).not.toHaveBeenCalled()
      expect(mocks.push).not.toHaveBeenCalled()
    }
  )

  it('allows the current authenticated entry', async () => {
    await wrapper!.get(selector).trigger('click')
    await flushPromises()

    expect(performed()).toHaveBeenCalledOnce()
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('allows a guest entry to restore its initial account', async () => {
    mocks.auth.user = undefined
    mocks.auth.isAuthenticated = false
    const account = Promise.withResolvers<void>()
    mocks.ensureAccount.mockReturnValueOnce(account.promise)
    await wrapper!.get(selector).trigger('click')
    resetPrivateSessionState()
    mocks.auth.user = { id: 'restored-account' }
    mocks.auth.isAuthenticated = true
    account.resolve()
    await flushPromises()

    expect(performed()).toHaveBeenCalledOnce()
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('ignores an account initialization failure after unmount', async () => {
    const account = Promise.withResolvers<void>()
    mocks.ensureAccount.mockReturnValueOnce(account.promise)
    await wrapper!.get(selector).trigger('click')
    wrapper!.unmount()
    wrapper = undefined
    account.reject(new Error('Account temporarily unavailable'))
    await flushPromises()

    expect(performed()).not.toHaveBeenCalled()
    expect(mocks.toast).not.toHaveBeenCalled()
    expect(mocks.push).not.toHaveBeenCalled()
  })
})
