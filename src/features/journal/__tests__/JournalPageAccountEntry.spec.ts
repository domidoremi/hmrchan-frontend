import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, provide, reactive, ref, shallowRef } from 'vue'
import { decodeDiscussionDraft } from '@/composables/useDiscussionDraft'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { getActiveUpdateBlockerIds } from '@/utils/app-update/updateBlockers'
import JournalPage from '../JournalPage.vue'
import { journalKey, journalSavesKey, useJournalSaveScope } from '../context'
import { journalDialogsKey } from '../useJournalDialogs'
import { journalEventsKey } from '../useJournalEvents'
import type { JournalRuntime, JournalToastAction } from '../runtime'
import { journalFavoriteFeedback } from '../feedback'
import { createJournalTestI18n } from './journalTestI18n'

const mocks = vi.hoisted(() => ({
  auth: {
    user: { id: 'account-a' } as { id: string } | undefined,
    isAuthenticated: true,
  },
  ensureAccount: vi.fn<() => Promise<void>>(),
  getFavoriteStatus: vi.fn<() => Promise<boolean | undefined>>(),
  favorites: [] as { post_id: string; notes?: string }[],
  addFavorite: vi.fn(),
  removeFavoriteByPostId: vi.fn(),
  restoreFavorite: vi.fn(),
  dismissFavorite: vi.fn(),
  push: vi.fn(),
  toast: vi.fn(),
  openDialog: vi.fn(),
  create: vi.fn(),
  addDiscussion: vi.fn(),
}))

vi.mock('@/api', () => ({ discussionService: { create: mocks.create }, searchService: {} }))
vi.mock('@/config/designEdition', () => ({ designEdition: 'editorial' }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ name: 'home', path: '/', fullPath: '/', query: {}, matched: [] }),
  useRouter: () => ({ push: mocks.push }),
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useToastStore: () => ({ success: mocks.toast, error: mocks.toast }),
  useFavoritesStore: () => ({
    items: mocks.favorites,
    getFavoriteStatus: mocks.getFavoriteStatus,
    addFavorite: mocks.addFavorite,
    removeFavoriteByPostId: mocks.removeFavoriteByPostId,
    restoreFavorite: mocks.restoreFavorite,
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
  mocks.favorites = reactive([])
  mocks.getFavoriteStatus.mockResolvedValue(false)
  mocks.addFavorite.mockResolvedValue({
    success: true,
    data: {
      id: '019ab001-0000-7000-8000-000000000002',
      post_id: '019ab001-0000-7000-8000-000000000001',
    },
  })
  mocks.removeFavoriteByPostId.mockImplementation(async (post_id: string) => ({
    success: true,
    data: { post_id },
  }))
  mocks.restoreFavorite.mockResolvedValue({ success: true })
  const runtime = {
    UI: { toast: mocks.toast, openDialog: mocks.openDialog },
    Experience: { savedFeedback: vi.fn() },
    mount: vi.fn(),
  } as unknown as JournalRuntime
  const Host = defineComponent({
    setup() {
      provide(
        journalSavesKey,
        useJournalSaveScope(() => mocks.auth.user?.id, mocks.dismissFavorite)
      )
      return () => h(JournalPage)
    },
  })
  wrapper = mount(Host, {
    attachTo: document.body,
    global: {
      plugins: [createJournalTestI18n('en')],
      provide: {
        [journalKey as symbol]: shallowRef(runtime),
        [journalDialogsKey as symbol]: { remember: vi.fn() },
        [journalEventsKey as symbol]: { remember: vi.fn(), reminders: ref(new Set<string>()) },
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

it('does not write on unknown favorite status and allows a retry', async () => {
  const button = wrapper!.get('[data-save]')
  mocks.getFavoriteStatus.mockResolvedValueOnce(undefined)
  await button.trigger('click')
  await flushPromises()

  expect(mocks.addFavorite).not.toHaveBeenCalled()
  expect(mocks.removeFavoriteByPostId).not.toHaveBeenCalled()
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(
    createJournalTestI18n('en').global.t('journal.toast.saveFailed'),
    undefined,
    { type: 'error' }
  )

  mocks.getFavoriteStatus.mockResolvedValue(true)
  await button.trigger('click')
  await flushPromises()
  expect(mocks.removeFavoriteByPostId).not.toHaveBeenCalled()
  expect(mocks.addFavorite).not.toHaveBeenCalled()
  expect(mocks.toast).toHaveBeenCalledOnce()

  await button.trigger('click')
  await flushPromises()
  expect(mocks.removeFavoriteByPostId).toHaveBeenCalledOnce()
})

it('does not reverse an Add click if the list updates while the account loads', async () => {
  const account = Promise.withResolvers<void>()
  mocks.ensureAccount.mockReturnValueOnce(account.promise)
  mocks.getFavoriteStatus.mockResolvedValueOnce(true)
  await wrapper!.get('[data-save]').trigger('click')
  mocks.favorites.push({ post_id: '019AB001-0000-7000-8000-000000000001' })
  account.resolve()
  await flushPromises()

  expect(mocks.getFavoriteStatus).toHaveBeenCalledOnce()
  expect(mocks.removeFavoriteByPostId).not.toHaveBeenCalled()
  expect(mocks.addFavorite).not.toHaveBeenCalled()
  expect(mocks.toast).not.toHaveBeenCalled()
})

it('does not reverse a Remove click if the post is already absent on recheck', async () => {
  mocks.favorites.push({ post_id: '019AB001-0000-7000-8000-000000000001' })
  const button = wrapper!.get('[data-save]')
  await button.trigger('click')
  await flushPromises()
  expect(mocks.addFavorite).not.toHaveBeenCalled()
  expect(mocks.removeFavoriteByPostId).not.toHaveBeenCalled()
  expect(mocks.toast).not.toHaveBeenCalled()

  await button.trigger('click')
  await flushPromises()
  expect(mocks.addFavorite).toHaveBeenCalledOnce()
})

describe('favorite undo', () => {
  const id = '019ab001-0000-7000-8000-000000000001'

  async function toggle(saved: boolean): Promise<JournalToastAction> {
    mocks.getFavoriteStatus.mockResolvedValueOnce(saved)
    if (!wrapper) throw new Error('Expected a mounted journal page')
    await wrapper.get('[data-save]').trigger('click')
    await flushPromises()
    const action: JournalToastAction | undefined = mocks.toast.mock.calls.at(-1)?.[1]
    if (!action) throw new Error('Expected an Undo action')
    return action
  }

  it('keeps Undo usable when a second Add click finishes loading the account late', async () => {
    const account = Promise.withResolvers<void>()
    mocks.ensureAccount.mockResolvedValueOnce(undefined).mockReturnValueOnce(account.promise)
    mocks.getFavoriteStatus.mockResolvedValueOnce(false).mockResolvedValue(true)
    if (!wrapper) throw new Error('Expected a mounted journal page')
    const button = wrapper.get('[data-save]')
    await Promise.all([button.trigger('click'), button.trigger('click')])
    await flushPromises()
    const undo: JournalToastAction | undefined = mocks.toast.mock.calls[0]?.[1]
    if (!undo) throw new Error('Expected an Undo action')

    account.resolve()
    await flushPromises()
    expect(mocks.addFavorite).toHaveBeenCalledOnce()
    expect(mocks.removeFavoriteByPostId).not.toHaveBeenCalled()
    expect(mocks.toast).toHaveBeenCalledOnce()
    await undo.run()
    expect(mocks.removeFavoriteByPostId).toHaveBeenCalledOnce()
  })

  it('drops an outdated card click if a dialog changes the same post during recheck', async () => {
    const status = Promise.withResolvers<boolean>()
    mocks.getFavoriteStatus.mockReturnValueOnce(status.promise)
    await wrapper!.get('[data-save]').trigger('click')
    await flushPromises()
    expect(mocks.getFavoriteStatus).toHaveBeenCalledOnce()
    for (const saved of [true, false]) {
      document.dispatchEvent(
        new CustomEvent('journalfavoritechange', { detail: { id: id.toUpperCase(), saved } })
      )
    }
    status.resolve(false)
    await flushPromises()
    expect(mocks.addFavorite).not.toHaveBeenCalled()
    expect(mocks.removeFavoriteByPostId).not.toHaveBeenCalled()
    expect(mocks.toast).not.toHaveBeenCalled()
  })

  it('does not undo a later save even when the post is saved again', async () => {
    const first = await toggle(false)
    await toggle(true)
    const last = await toggle(false)
    expect(mocks.removeFavoriteByPostId).toHaveBeenCalledOnce()

    await first.run()
    expect(mocks.removeFavoriteByPostId).toHaveBeenCalledOnce()
    await last.run()
    expect(mocks.removeFavoriteByPostId).toHaveBeenCalledTimes(2)
  })

  it('keeps a failed undo retryable but consumes it on success', async () => {
    const undo = await toggle(false)
    mocks.removeFavoriteByPostId.mockResolvedValueOnce({ success: false })
    await expect(undo.run()).rejects.toThrow('journal-action-failed')
    await undo.run()
    await undo.run()
    expect(mocks.removeFavoriteByPostId).toHaveBeenCalledTimes(2)
  })

  it('does not restore obsolete metadata over a reappearing favorite', async () => {
    mocks.favorites.push({ post_id: id, notes: 'Old notes' })
    mocks.removeFavoriteByPostId.mockImplementationOnce(async () => {
      const [removed] = mocks.favorites.splice(0, 1)
      return { success: true, data: removed }
    })
    const undo = await toggle(true)
    mocks.dismissFavorite.mockClear()
    mocks.favorites.push({ post_id: id.toUpperCase(), notes: 'New notes' })
    await flushPromises()

    expect(mocks.dismissFavorite).toHaveBeenCalledExactlyOnceWith(id)
    await undo.run()
    expect(mocks.restoreFavorite).not.toHaveBeenCalled()
  })

  it('announces a local undo when its row returns before the restore finishes', async () => {
    const original = { post_id: id, notes: 'Original notes' }
    mocks.favorites.push(original)
    mocks.removeFavoriteByPostId.mockImplementationOnce(async () => {
      mocks.favorites.splice(0, 1)
      return { success: true, data: original }
    })
    const undo = await toggle(true)
    mocks.dismissFavorite.mockClear()
    mocks.restoreFavorite.mockImplementationOnce(async () => {
      mocks.favorites.push(original)
      return { success: true }
    })
    const changed = vi.fn()
    document.addEventListener('journalfavoritechange', changed)
    try {
      await undo.run()
      expect(mocks.dismissFavorite).not.toHaveBeenCalled()
      expect(changed).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ detail: { id, saved: true } })
      )
    } finally {
      document.removeEventListener('journalfavoritechange', changed)
    }
  })

  it('restores the deleted folder, tags and notes when the favorite was not loaded locally', async () => {
    const removed = {
      id: '019ab001-0000-7000-8000-000000000002',
      post_id: id,
      folder_name: 'Reading',
      tags: ['live', 'archive'],
      notes: 'Keep my notes',
    }
    document.dispatchEvent(
      new CustomEvent('journalfavoritechange', { detail: { id, saved: true } })
    )
    mocks.removeFavoriteByPostId.mockResolvedValueOnce({ success: true, data: removed })
    expect(mocks.favorites).toEqual([])
    const undo = await toggle(true)
    await undo.run()

    expect(mocks.restoreFavorite).toHaveBeenCalledExactlyOnceWith(
      removed,
      0,
      journalFavoriteFeedback
    )
    expect(mocks.addFavorite).not.toHaveBeenCalled()
  })

  it('does not copy stale notes onto a different favorite for the same post', async () => {
    const cached = { id: '019ab001-0000-7000-8000-000000000002', post_id: id, notes: 'Stale' }
    const removed = { id: '019ab001-0000-7000-8000-000000000003', post_id: id, tags: ['new'] }
    mocks.favorites.push(cached)
    mocks.removeFavoriteByPostId.mockResolvedValueOnce({ success: true, data: removed })

    const undo = await toggle(true)
    await undo.run()
    expect(mocks.restoreFavorite).toHaveBeenCalledExactlyOnceWith(
      removed,
      0,
      journalFavoriteFeedback
    )
  })

  it('does not offer to recreate a favorite already missing from the server', async () => {
    mocks.favorites.push({ post_id: id, notes: 'Stale' })
    mocks.getFavoriteStatus.mockResolvedValueOnce(true)
    mocks.removeFavoriteByPostId.mockResolvedValueOnce({ success: true })
    await wrapper!.get('[data-save]').trigger('click')
    await flushPromises()

    expect(mocks.removeFavoriteByPostId).toHaveBeenCalledOnce()
    expect(mocks.toast).not.toHaveBeenCalled()
    await toggle(false)
    expect(mocks.addFavorite).toHaveBeenCalledOnce()
  })

  it('restores the original metadata and position for an equivalent UUID', async () => {
    const original = {
      id: '019ab001-0000-7000-8000-000000000002',
      post_id: id.toUpperCase(),
      notes: 'Keep these notes',
    }
    mocks.removeFavoriteByPostId.mockResolvedValueOnce({
      success: true,
      data: { id: original.id, post_id: original.post_id },
    })
    mocks.favorites.push({ post_id: 'another-post' }, original)
    const undo = await toggle(true)
    await undo.run()

    expect(mocks.restoreFavorite).toHaveBeenCalledExactlyOnceWith(
      original,
      1,
      journalFavoriteFeedback
    )
    expect(mocks.addFavorite).not.toHaveBeenCalled()
  })

  it.each([true, false])('scopes dialog changes to the same post: %s', async (samePost) => {
    const undo = await toggle(false)
    const changedId = samePost ? id.toUpperCase() : '019ab001-0000-7000-8000-000000000002'
    document.dispatchEvent(
      new CustomEvent('journalfavoritechange', { detail: { id: changedId, saved: false } })
    )
    await undo.run()
    expect(mocks.removeFavoriteByPostId).toHaveBeenCalledTimes(samePost ? 0 : 1)
  })
})

it.each([true, false])(
  'preserves a pending draft on native close and clears only a confirmed publication (%s)',
  async (published) => {
    const request = Promise.withResolvers<{ id: string }>()
    mocks.create.mockReturnValueOnce(request.promise)
    mocks.openDialog.mockImplementationOnce((html: string) => {
      document.body.insertAdjacentHTML('beforeend', html)
    })
    await wrapper!.get('[data-action="compose"]').trigger('click')
    await flushPromises()
    await vi.dynamicImportSettled()
    const form = new DOMWrapper(document.body).get<HTMLFormElement>('#discussion-form')
    await form.get('input').setValue('My title')
    await form.get('textarea').setValue('My unfinished discussion')
    await form.trigger('submit')
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'My title', content: 'My unfinished discussion' }),
      { skipErrorToast: true }
    )
    expect(getActiveUpdateBlockerIds()).toContain('discussion-composer:create')

    document.dispatchEvent(new Event('dialogclosed'))

    expect(document.querySelector('#discussion-form')).toBeNull()
    expect(getActiveUpdateBlockerIds()).not.toContain('discussion-composer:create')
    expect(
      decodeDiscussionDraft(localStorage.getItem('momichan:discussion-draft:v1:account-a'))
    ).toMatchObject({ title: 'My title', content: 'My unfinished discussion' })
    if (published) request.resolve({ id: 'late-discussion' })
    else request.reject(new Error('Offline'))
    await flushPromises()
    expect(mocks.addDiscussion).not.toHaveBeenCalled()
    expect(mocks.toast).not.toHaveBeenCalled()
    const remainingDraft = decodeDiscussionDraft(
      localStorage.getItem('momichan:discussion-draft:v1:account-a')
    )
    const unpublishedDraft = expect.objectContaining({
      title: 'My title',
      content: 'My unfinished discussion',
    })
    expect(remainingDraft).toEqual(published ? null : unpublishedDraft)
  }
)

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

      expect(mocks.getFavoriteStatus).not.toHaveBeenCalled()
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
