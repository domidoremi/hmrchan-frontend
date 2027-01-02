<template>
  <div
    ref="root"
    class="journal-page"
    :data-journal-page="page"
    :data-testid="page === 'favorites' ? 'profile-section-shell' : undefined"
    :data-profile-section="page === 'favorites' ? 'favorites' : undefined"
    @keydown.enter.capture="guardResultRepeat"
    @click="handleClick"
  >
    <JournalHome
      v-if="page === 'home'"
      :posts="visiblePosts"
      :states="resourceStates"
      :all-posts="posts"
      :events="events"
      :discussions="discussions"
      :saved-posts="savedPosts"
      :reminders="reminders"
      :platform="platform"
      :sort="sort"
      :month="month"
      :schedule-to="route.query['month'] === month ? `/schedule?month=${month}` : '/schedule'"
      v-bind="
        designEdition === 'archive'
          ? { query, layout, hasMore, retry: retryBrowse, loadMore: loadBrowseMore }
          : {}
      "
      v-on="designEdition === 'archive' ? { change, reset: resetFilters } : {}"
      @save="save"
      @open="dialogs.openPost($event)"
      @platform="change('platform', $event)"
      @sort="change('sort', $event)"
      @more="load(true)"
      @retry="retryHome"
    />
    <JournalBrowse
      v-else-if="page === 'explore' || page === 'favorites'"
      :posts="visiblePosts"
      :all-posts="posts"
      :saved-posts="savedPosts"
      :favorites="page === 'favorites'"
      :query="query"
      :platform="platform"
      :sort="sort"
      :content-type="contentType"
      :collection-filter-key="collectionFilterKey"
      :layout="layout"
      :has-more="browseHasMore"
      :loading="loading"
      :state="browseState"
      :retry="retryBrowse"
      :load-more="loadBrowseMore"
      :data-testid="page === 'favorites' ? 'profile-favorites-tab' : undefined"
      @change="change"
      @reset="resetFilters"
      @save="save"
      @open="openCard"
      @explore="router.push('/explore')"
    >
      <template v-if="page === 'favorites' && auth.isAuthenticated && !fixture" #organize>
        <JournalFavoriteFilters
          ref="favoriteControls"
          :folder="favoriteFilters.folder"
          :tag="favoriteFilters.tag"
          @change="change"
        />
        <JournalFavoriteEditor
          v-if="editing"
          :item="editing.item"
          :title="editing.title"
          @refresh-folders="favoriteControls?.refresh()"
          @close="closeEditor"
        />
      </template>
    </JournalBrowse>
    <JournalSchedule
      v-else-if="page === 'schedule'"
      :events="events"
      :month="month"
      :selected-day="param('day')"
      :view="param('calendar')"
      :reminders="reminders"
      :saved-only="param('saved') === '1'"
      :loading="loading"
      :error="error"
      @change="change"
    >
      <template #state>
        <JournalState :loading="false" :error="error" @retry="retrySection" />
      </template>
    </JournalSchedule>
    <JournalCommunity
      v-else
      :discussions="visibleDiscussions"
      :query="query"
      :pagination-key="discussionRevision"
      :category="param('category')"
      :loading="loading"
      :error="error"
      :has-more="hasMore"
      :load-more="loadCommunityMore"
      @search="change('q', $event)"
      @category="change('category', $event)"
      @compose="compose"
    >
      <template #state>
        <JournalState v-if="!hasMore" :loading="loading" :error="error" @retry="retrySection" />
      </template>
    </JournalCommunity>
  </div>
</template>
<script setup lang="ts">
import {
  computed,
  inject,
  provide,
  getCurrentInstance,
  createVNode,
  render,
  ref,
  shallowRef,
  unref,
  useTemplateRef,
  watch,
  nextTick,
  onMounted,
  onBeforeUpdate,
  onBeforeUnmount,
  defineAsyncComponent,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { useSettingsStore } from '@/stores/settings'
import { getAppearancePresetSpec } from '@/config/appearance'
import { createVisibilityObserver } from '@/utils/modernAPIs'
import type { Discussion } from '@/api/discussionService'
import type { FavoriteResponse } from '@/api/favoriteService'
import { isUuidV7String, matchesPublicId, publicIdKey } from '@/types/publicId'
import { designEdition } from '@/config/designEdition'
import EditorialHome from './editions/EditorialHome.vue'
import ArchiveHome from './editions/ArchiveHome.vue'
import JournalState from './JournalState.vue'
import { journalAsyncView, useJournalModuleRecovery } from './asyncView'
import {
  clearExploreAlias,
  journalBrowseFilters,
  journalFavoriteFilters,
  resolveJournalPage,
} from './journalRoute'
import JournalFavoriteFilters from './JournalFavoriteFilters.vue'
import JournalFavoriteEditor from './JournalFavoriteEditor.vue'
import { useJournalData } from './useJournalData'
import { useExploreReturnState } from './exploreReturnState'
import { useFavoriteReturnState } from './favoriteReturnState'
import { pendingSearchKey, type PendingSearch } from './useBrowseSearch'
import { favoriteCardKey, journalSavesKey, useJournal } from './context'
import { journalDialogsKey } from './useJournalDialogs'
import { journalEventsKey } from './useJournalEvents'
import { useJournalDiscussion } from './useJournalDiscussion'
import {
  announceFavorite,
  favoriteForUndo,
  journalFavoriteFeedback,
  notifyFavoriteChange,
  notifyFavoriteStatus,
} from './feedback'
import { useJournalAccount } from './useJournalAccount'
import { discussionModel } from './models'
import type { JournalPost } from './models'
import type { JournalResourceState } from './resourceState'

const { t } = useI18n({ useScope: 'global' })
useJournalModuleRecovery()
const DiscussionComposer = defineAsyncComponent(
  () => import('@/components/community/DiscussionComposer.vue')
)
const JournalHome = designEdition === 'archive' ? ArchiveHome : EditorialHome
const JournalBrowse =
  designEdition === 'archive'
    ? journalAsyncView(() => import('./editions/ArchiveBrowse.vue'))
    : journalAsyncView(() => import('./editions/EditorialBrowse.vue'))
const JournalSchedule =
  designEdition === 'archive'
    ? journalAsyncView(() => import('./editions/ArchiveSchedule.vue'))
    : journalAsyncView(() => import('./editions/EditorialSchedule.vue'))
const JournalCommunity =
  designEdition === 'archive'
    ? journalAsyncView(() => import('./editions/ArchiveCommunity.vue'))
    : journalAsyncView(() => import('./editions/EditorialCommunity.vue'))
const route = useRoute(),
  router = useRouter(),
  auth = useAuthStore(),
  favorites = useFavoritesStore()
const settings = useSettingsStore()
const dialogs = inject(journalDialogsKey)!
const eventDialogs = inject(journalEventsKey)!
const runtime = useJournal(),
  root = ref<HTMLElement>()
const discussionDialog = useJournalDiscussion(runtime)
const appContext = getCurrentInstance()!.appContext
let composerHost: HTMLElement | null = null
function unmountComposer() {
  if (composerHost) render(null, composerHost)
  composerHost = null
}
const page = computed(() => resolveJournalPage(route) ?? 'home')
const favoriteFilters = computed(() => journalFavoriteFilters(route.query))
const collectionFilterKey = computed(() =>
  page.value === 'favorites' &&
  (favoriteFilters.value.folder !== undefined || Boolean(favoriteFilters.value.tag))
    ? JSON.stringify(favoriteFilters.value)
    : ''
)
const favoriteReturn =
  route.name === 'profile-favorites'
    ? useFavoriteReturnState(router, root, () => visiblePosts.value)
    : undefined
const initialFeed =
  route.name === 'explore'
    ? useExploreReturnState(
        router,
        root,
        () => snapshotFeed(),
        () => visiblePosts.value
      )
    : undefined
const {
  posts,
  events,
  eventMonth,
  discussions,
  discussionRevision,
  resourceStates,
  loading,
  error,
  hasMore,
  load,
  snapshotFeed,
  retryHome,
  fixture,
  month,
} = useJournalData(page, initialFeed, favoriteReturn)
const browseState = computed<JournalResourceState>(() =>
  loading.value ? 'loading' : error.value ? 'error' : resourceStates.value.posts
)
// The store keeps the cursor even if the last visible save was removed in the detail.
const browseContinuationStarted = ref(
  Boolean(favoriteReturn?.restored && (favorites.hasPaginationError || favorites.isLoading))
)
const browseHasMore = computed(
  () =>
    hasMore.value &&
    (posts.value.length > 0 || browseState.value === 'ready' || browseContinuationStarted.value)
)
watch(hasMore, (available) => {
  if (!available) browseContinuationStarted.value = false
})
async function retryBrowse() {
  const more = browseHasMore.value
  if (!more && page.value === 'home') await retryHome('posts')
  else await load(more)
}
let retryFocus: Element | undefined
onBeforeUpdate(() => {
  // A blur before Vue removes the focused node means the user already left it.
  if (retryFocus?.isConnected && !retryFocus.matches(':focus')) retryFocus = undefined
})
async function retrySection() {
  if (loading.value || !error.value) return
  const trigger = root.value?.querySelector('.journal-state button:focus')
  const request = load()
  if (!trigger) return request

  const states = resourceStates.value
  const path = route.fullPath
  function transfer(from: Element, selector: string) {
    if (retryFocus !== from) return
    retryFocus = undefined
    if (resourceStates.value !== states || route.fullPath !== path || !root.value?.isConnected)
      return
    // Removing the trigger or loading message returns focus to the document body.
    const { activeElement, body } = from.ownerDocument
    if (activeElement !== from && (from.isConnected || activeElement !== body)) return
    const target = root.value.querySelector<HTMLElement>(selector)
    target?.focus()
    return target
  }

  retryFocus = trigger
  await nextTick()
  const progress = transfer(trigger, '.journal-state p, .empty-state h3')
  if (progress) retryFocus = progress
  await request
  await nextTick()
  if (progress)
    transfer(
      progress,
      '.journal-state button, [data-event], [data-community-row], .empty-state h3, .load-more button'
    )
}
async function loadBrowseMore() {
  const path = route.path
  const query = route.query
  const isFavorites = page.value === 'favorites'
  const account = isFavorites ? auth.user?.id : undefined
  const homeMonth = page.value === 'home' ? month.value : undefined
  browseContinuationStarted.value = true
  await load(true)
  return (
    route.path === path &&
    route.query === query &&
    (!isFavorites || auth.user?.id === account) &&
    (homeMonth === undefined || month.value === homeMonth) &&
    (page.value === 'home' ? resourceStates.value.posts : browseState.value) === 'ready'
  )
}
async function loadCommunityMore() {
  const revision = discussionRevision.value
  const knownIds = new Set(discussions.value.map(({ id }) => id))
  await load(true)
  if (
    page.value !== 'community' ||
    discussionRevision.value !== revision ||
    resourceStates.value.discussions !== 'ready'
  )
    return
  return new Set(discussions.value.filter(({ id }) => !knownIds.has(id)).map(({ id }) => id))
}
const queryDefaults: Readonly<Record<string, string>> = {
  platform: 'all',
  sort: 'latest',
  type: '全部',
  category: '全部',
  day: 'all',
  calendar: 'week',
}
let pendingQueryUpdate:
  | { path: string; hash: string; query: LocationQueryRaw; search: PendingSearch | undefined }
  | undefined
provide(pendingSearchKey, () => pendingQueryUpdate?.search)
watch(
  () => [route.path, route.hash],
  () => {
    pendingQueryUpdate = undefined
  },
  { flush: 'sync' }
)
function replaceQuery(update: (query: LocationQueryRaw) => void) {
  const path = route.path
  const hash = route.hash
  const previous = pendingQueryUpdate
  const base = previous?.path === path && previous.hash === hash ? previous.query : route.query
  const query: LocationQueryRaw = { ...base }
  update(query)
  // A second filter can carry the same search through a superseding navigation.
  const term = query['q']
  const search: PendingSearch | undefined =
    term === base['q'] ? previous?.search : { value: typeof term === 'string' ? term : '' }
  const pending = { path, hash, query, search }
  pendingQueryUpdate = pending
  void Promise.resolve(
    router.replace({
      path,
      query,
      ...(hash ? { hash } : {}),
    })
  ).then(
    (failure) => {
      if (search && (!failure || pendingQueryUpdate === pending)) search.applied = !failure
      if (pendingQueryUpdate === pending) pendingQueryUpdate = undefined
    },
    (error: unknown) => {
      if (pendingQueryUpdate === pending) pendingQueryUpdate = undefined
      throw error
    }
  )
}
function param(key: string) {
  const value = route.query[key]
  return typeof value === 'string' ? value : (queryDefaults[key] ?? '')
}
const browseFilters = computed(() => journalBrowseFilters(route.query, page.value))
const query = computed(() => param('q').trim()),
  platform = computed(() => browseFilters.value.platform),
  sort = computed(() => browseFilters.value.sort)
const layout = computed(
  () =>
    browseFilters.value.layout ??
    getAppearancePresetSpec(settings.settings.appearancePreset).browseLayout
)
const contentType = computed(() => param('type'))
const visiblePosts = computed(() => {
  const values = posts.value.filter(
    (post) =>
      (platform.value === 'all' || post.platform === platform.value) &&
      (contentType.value === '全部' || post.type === contentType.value) &&
      (!(fixture.value || page.value === 'favorites') ||
        !query.value ||
        `${post.title} ${post.text} ${post.author} ${post.tags.join(' ')}`
          .toLowerCase()
          .includes(query.value.toLowerCase()))
  )
  return sort.value === 'popular'
    ? values.toSorted((a, b) => (b.likes ?? 0) - (a.likes ?? 0))
    : values
})
const visibleDiscussions = computed(() =>
  discussions.value.filter(
    (item) =>
      (param('category') === '全部' || item.category === param('category')) &&
      (!fixture.value ||
        !query.value ||
        `${item.title} ${item.text}`.toLowerCase().includes(query.value.toLowerCase()))
  )
)
const confirmedSaves = ref(new Map<string, boolean>())
const favoriteKeys = computed(
  () => new Set(favorites.items.map(({ post_id }) => publicIdKey(post_id)))
)
function isCardSaved(key: string) {
  return confirmedSaves.value.get(key) ?? favoriteKeys.value.has(key)
}
const savedPosts = computed(() => {
  // Both editions look up the original ID rendered on each card or preview.
  const saved = new Set<string>()
  for (const { id } of posts.value) {
    if (isCardSaved(publicIdKey(id))) saved.add(id)
  }
  return saved
})
const saves = inject(journalSavesKey)
if (!saves) throw new Error('Journal save scope is required')
const { pending: pendingSaves, capture: captureSaveSession, latestChanges, announceUndo } = saves
const favoriteControls =
  useTemplateRef<InstanceType<typeof JournalFavoriteFilters>>('favoriteControls')
const editing = shallowRef<{
  item: FavoriteResponse
  title: string
  trigger: HTMLElement
  index: number
}>()
watch([() => route.fullPath, () => auth.isAuthenticated, fixture], () => {
  editing.value = undefined
})
function editFavorite(trigger: HTMLElement) {
  const id = trigger.dataset['favoriteId']
  if (!isUuidV7String(id) || !favoriteControls.value || editing.value) return
  const item = favorites.items.find((row) => matchesPublicId(row.id, id))
  if (!item || pendingSaves.has(publicIdKey(item.post_id))) return
  const index = visiblePosts.value.findIndex(
    (row) => matchesPublicId(row.favoriteId, id) && matchesPublicId(row.id, item.post_id)
  )
  const post = visiblePosts.value[index]
  if (post) editing.value = { item, title: post.title, trigger, index }
}
async function closeEditor() {
  const editor = editing.value
  editing.value = undefined
  if (!editor) return
  await nextTick()
  const { trigger, item, index } = editor
  if (!root.value || !favoriteControls.value || editing.value) return
  const { activeElement, body } = trigger.ownerDocument
  if (activeElement !== trigger && activeElement !== body) return
  if (
    trigger.isConnected &&
    visiblePosts.value.some((post) => matchesPublicId(post.favoriteId, item.id))
  ) {
    trigger.focus({ preventScroll: true })
  } else {
    // Moving a result out of the active folder can also remove the dialog opener.
    const buttons = root.value.querySelectorAll<HTMLElement>(
      '.post-card:not(.preview-face) .journal-favorite-edit'
    )
    const next =
      root.value.querySelector<HTMLElement>('.archive-result-row[aria-pressed="true"]') ??
      buttons[Math.min(index, buttons.length - 1)] ??
      root.value.querySelector<HTMLElement>('.load-more button, .browse-state-action') ??
      root.value.querySelector<HTMLElement>('#explore-input')
    next?.focus()
  }
}
watch(
  favoriteKeys,
  (current, previous) => {
    for (const key of current) {
      if (previous.has(key)) continue
      if (confirmedSaves.value.get(key) === false) confirmedSaves.value.delete(key)
      saves.invalidateRemoval(key)
    }
  },
  { flush: 'sync' }
)
const favoriteButton = '.post-save, .preview-actions button[aria-pressed]'
const removedFavorites = new WeakMap<Element, { container: HTMLElement; index?: number }>()
const saveCards = new Map<Element, string>()
const saveSession = ref(0)
let saveObserver: IntersectionObserver | undefined
const checkingSaves = new Set<string>()
const operations = useJournalAccount(runtime, 'page', () => {
  editing.value = undefined
  checkingSaves.clear()
  confirmedSaves.value.clear()
  saveSession.value++
})
const reminders = computed(() => {
  const ids = new Map([...eventDialogs.reminders.value].map((id) => [publicIdKey(id), id]))
  for (const { id } of events.value) {
    const key = publicIdKey(id)
    if (ids.has(key)) ids.set(key, id)
  }
  return new Set(ids.values())
})
watch(reminders, async (saved) => {
  const list = root.value
  if (!list || page.value !== 'schedule' || param('saved') !== '1') return
  const action = list.querySelector<HTMLButtonElement>(
    'button[data-remind]:focus, button[data-event]:focus'
  )
  if (!action) return
  const id = action.dataset['remind'] ?? action.dataset['event']
  if (!id || saved.has(id)) return

  // The two calendars can group the same events differently. Follow the visible button order.
  const filters = route.query
  const selector = action.hasAttribute('data-remind') ? 'button[data-remind]' : 'button[data-event]'
  const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>(selector))
  const index = buttons.indexOf(action)
  await nextTick()
  const { activeElement, body } = list.ownerDocument
  if (!list.isConnected || action.isConnected || activeElement !== body || filters !== route.query)
    return
  const target =
    buttons.slice(index + 1).find((button) => button.isConnected) ??
    buttons.slice(0, index).findLast((button) => button.isConnected) ??
    list.querySelector<HTMLElement>('.empty-state h3')
  target?.focus()
})
watch(
  () => auth.user?.id,
  () => {
    confirmedSaves.value = new Map()
    unmountComposer()
  },
  { immediate: true }
)
function change(key: string, value: string) {
  replaceQuery((query) => {
    if (page.value === 'explore') clearExploreAlias(query, key)
    if (key === 'folder') delete query['uncategorized']
    if (key === 'uncategorized') delete query['folder']
    if (!value || value === queryDefaults[key]) delete query[key]
    else query[key] = value
    if (key === 'day' && query['day']) query['month'] = month.value
    if (key === 'month') delete query['day']
  })
}
function resetFilters() {
  replaceQuery((query) => {
    if (page.value === 'explore') clearExploreAlias(query, 'platform')
    for (const key of [
      'q',
      'platform',
      'type',
      'collection',
      'sort',
      'folder',
      'uncategorized',
      'tag',
    ])
      delete query[key]
  })
}
const requireAccount = () => operations.requireAccount(() => Boolean(root.value))
function guardResultRepeat(event: KeyboardEvent) {
  // Pagination and removal can move focus while Enter is still held.
  const { target } = event
  if (!event.repeat || !(target instanceof HTMLButtonElement)) return
  if (
    target.matches(
      '.load-more button, [data-community-row], [data-select-post], .editorial-grid [data-open], [data-remind]'
    ) ||
    (page.value === 'favorites' &&
      target.matches(`${favoriteButton}, .journal-favorite-edit, .browse-state-action`))
  ) {
    event.preventDefault()
    event.stopPropagation()
  }
}
function favoriteRemovalFocus(button: Element | null) {
  if (page.value !== 'favorites' || !button?.matches(':focus')) return
  const filters = route.query
  const view = layout.value
  return () => {
    const removed = removedFavorites.get(button)
    // A leaving preview can still own focus until its exit transition ends.
    const { activeElement, body } = button.ownerDocument
    if (
      !removed?.container.isConnected ||
      page.value !== 'favorites' ||
      route.query !== filters ||
      layout.value !== view ||
      activeElement !== (button.isConnected ? button : body)
    )
      return
    const { container, index } = removed
    const neighbor =
      index === undefined
        ? container.querySelector<HTMLButtonElement>('.archive-result-row[aria-pressed="true"]')
        : (
            container.children[index] ?? container.lastElementChild
          )?.querySelector<HTMLButtonElement>('.post-save')
    const target =
      neighbor ??
      root.value?.querySelector<HTMLButtonElement>('.load-more button, .browse-state-action')
    target?.focus()
  }
}
async function save(post: JournalPost, event: MouseEvent) {
  const key = publicIdKey(post.id)
  if (pendingSaves.has(key)) return
  if (!isUuidV7String(post.id)) {
    runtime.value?.UI.toast(t('journal.toast.favoriteUnavailable'), undefined, { type: 'error' })
    return
  }
  const button =
    event.currentTarget instanceof Element
      ? event.currentTarget
      : event.target instanceof Element
        ? event.target.closest('button')
        : null
  const pressed = button?.getAttribute('aria-pressed')
  const requested =
    pressed === null || pressed === undefined ? !isCardSaved(key) : pressed !== 'true'
  const changeAtClick = latestChanges.get(key)
  const restoreFocus = requested ? undefined : favoriteRemovalFocus(button)
  const currentPage = await requireAccount()
  if (!currentPage?.() || pendingSaves.has(key) || latestChanges.get(key) !== changeAtClick) return
  const currentSession = captureSaveSession()
  pendingSaves.add(key)
  try {
    const wasSaved = await favorites.getFavoriteStatus(post.id)
    if (!currentPage() || latestChanges.get(key) !== changeAtClick) return
    if (wasSaved === undefined) {
      runtime.value?.UI.toast(t('journal.toast.saveFailed'), undefined, { type: 'error' })
      return
    }
    if (wasSaved === requested) {
      notifyFavoriteChange(post.id, wasSaved)
      return
    }
    const originalPosition = favorites.items.findIndex((item) =>
      matchesPublicId(item.post_id, post.id)
    )
    const cached = favorites.items[originalPosition]
    const result = wasSaved
      ? await favorites.removeFavoriteByPostId(post.id, journalFavoriteFeedback)
      : await favorites.addFavorite(post.id, undefined, journalFavoriteFeedback)
    if (!currentSession() || latestChanges.get(key) !== changeAtClick) return
    if (!result.success) {
      runtime.value?.UI.toast(t('journal.toast.saveFailed'), undefined, { type: 'error' })
      return
    }
    const change = announceFavorite(post.id, requested)
    const receipt = result.data
    if (
      !wasSaved &&
      (!matchesPublicId(receipt?.post_id, post.id) || !isUuidV7String(receipt?.id))
    ) {
      runtime.value?.UI.toast(t('journal.toast.favoriteAdded'), undefined, { type: 'success' })
      return
    }
    if (receipt && button && currentPage())
      runtime.value?.Experience.savedFeedback(button, post.id, requested)
    if (restoreFocus && currentPage()) {
      // The undo action captures its return target when the toast is queued.
      await nextTick()
      if (currentPage()) restoreFocus()
      if (!currentSession() || latestChanges.get(key) !== change) return
    }
    if (receipt) {
      runtime.value?.UI.toast(
        t(wasSaved ? 'journal.toast.favoriteRemoved' : 'journal.toast.favoriteAdded'),
        {
          label: t('spatial.undo'),
          favoritePostId: post.id,
          run: async () => {
            if (!currentSession() || latestChanges.get(key) !== change) return
            if (pendingSaves.has(key)) throw new Error('journal-action-busy')
            pendingSaves.add(key)
            try {
              const restored = wasSaved
                ? await favorites.restoreFavorite(
                    favoriteForUndo(receipt, cached),
                    Math.max(0, originalPosition),
                    journalFavoriteFeedback
                  )
                : await favorites.removeFavoriteByPostId(
                    post.id,
                    journalFavoriteFeedback,
                    receipt.id
                  )
              if (!currentSession() || latestChanges.get(key) !== change) return
              if (!restored.success) throw new Error('journal-action-failed')
              announceUndo(change)
            } finally {
              if (currentSession()) pendingSaves.delete(key)
            }
          },
        },
        { type: 'success' }
      )
    }
  } finally {
    if (currentSession()) pendingSaves.delete(key)
  }
}
function openCard(post: JournalPost) {
  if (route.name === 'explore' || route.name === 'profile-favorites') {
    const { position } = router.options.history.state
    if (typeof position === 'number')
      return dialogs.openPost(
        post,
        route.name === 'explore' ? { exploreFrom: position } : { favoriteFrom: position }
      )
  }
  return dialogs.openPost(post)
}
function handleClick(event: MouseEvent) {
  const target =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>(
          '[data-open],[data-author-id],[data-author-query],[data-event],[data-remind],[data-discussion],[data-action],[data-save-id],[data-real-gallery]'
        )
      : null
  if (!target) return
  const data = target.dataset
  if (data['action'] === 'edit-favorite') editFavorite(target)
  if (data['open'] && (fixture.value || isUuidV7String(data['open']))) {
    const post = posts.value.find((item) => item.id === data['open'])
    if (post) void openCard(post)
  }
  if (data['discussion']) {
    const item = discussions.value.find((entry) => entry.id === data['discussion'])
    if (item) {
      discussionDialog.open(item, (replies) => {
        item.replies = replies
      })
    }
  }
  if (data['action'] === 'compose') void compose()
}
function documentClick(event: MouseEvent) {
  if (!(event.target instanceof Node) || root.value?.contains(event.target)) return
  handleClick(event)
}
async function compose() {
  if (!fixture.value) {
    const currentSession = await requireAccount()
    if (!currentSession?.()) return
  }
  renderComposer()
}
function renderComposer() {
  if (!runtime.value) return
  runtime.value.UI.openDialog('<div id="journal-composer-root"></div>', 'compose-dialog', {
    key: 'compose',
    labelKey: 'journal.community.draft',
    // The editor restores its own draft. Its DOM may still show the just-published text.
    restoreFields: false,
    render: renderComposer,
  })
  composerHost = document.querySelector('#journal-composer-root')
  if (!composerHost) return
  const vnode = createVNode(DiscussionComposer, { journal: true, onCreated: created })
  vnode.appContext = appContext
  render(vnode, composerHost)
}
async function created(item: Discussion, action?: 'keep-editing') {
  const refreshCommunity = page.value === 'community' && !fixture.value
  if (action === 'keep-editing') {
    if (refreshCommunity) await load()
    return
  }
  const discussion = discussionModel(item)
  if (!refreshCommunity) return discussionDialog.open(discussion)

  // The server owns visibility and ordering. Open immediately, even if the list is slow.
  const refresh = load()
  const states = resourceStates.value
  let latestReplies: number | undefined
  function syncReplies(replies: number) {
    if (resourceStates.value !== states) return
    latestReplies = replies
    const row = discussions.value.find((entry) => entry.id === item.id)
    if (row) row.replies = replies
  }
  discussionDialog.open(discussion, syncReplies)
  await refresh
  if (latestReplies !== undefined) syncReplies(latestReplies)
}
function favoriteChanged(event: Event) {
  const value = (event as CustomEvent<{ id: string; saved: boolean }>).detail
  if (!isUuidV7String(value?.id) || typeof value.saved !== 'boolean') return
  confirmedSaves.value.set(publicIdKey(value.id), value.saved)
}
provide(favoriteCardKey, {
  mounted(card, { value }) {
    saveCards.set(card, value)
    saveObserver?.observe(card)
  },
  updated(card, { value, oldValue }) {
    if (value === oldValue) return
    saveCards.set(card, value)
    saveObserver?.unobserve(card)
    saveObserver?.observe(card)
  },
  beforeUnmount(card, { value }) {
    // The store can remove a card before the save request resolves. Only follow its focused button.
    const parent = card.parentElement
    if (parent && pendingSaves.has(publicIdKey(value))) {
      const button = card.querySelector(favoriteButton)
      if (button?.matches(':focus')) {
        const list = card.closest<HTMLElement>('.next-index-browser')
        removedFavorites.set(
          button,
          list
            ? { container: list }
            : { container: parent, index: Array.from(parent.children).indexOf(card) }
        )
      }
    }
    saveCards.delete(card)
    saveObserver?.unobserve(card)
  },
})
watch(
  [saveSession, () => auth.isAuthenticated, fixture],
  (_value, _previous, onCleanup) => {
    if (!auth.isAuthenticated || fixture.value) return
    const currentSession = operations.capture()
    const observer = createVisibilityObserver(
      (entries) => {
        if (!currentSession() || saveObserver !== observer) return
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const id = saveCards.get(entry.target)
          observer.unobserve(entry.target)
          if (!id || !isUuidV7String(id)) continue
          const key = publicIdKey(id)
          if (confirmedSaves.value.has(key) || checkingSaves.has(key)) continue
          checkingSaves.add(key)
          void favorites
            .getFavoriteStatus(id)
            .then((saved) => {
              if (currentSession() && saved !== undefined && !confirmedSaves.value.has(key))
                notifyFavoriteStatus(id, saved)
            })
            .finally(() => {
              if (currentSession()) checkingSaves.delete(key)
            })
        }
      },
      { rootMargin: '100px' }
    )
    saveObserver = observer
    onCleanup(() => {
      observer.disconnect()
      saveObserver = undefined
    })
    for (const card of saveCards.keys()) observer.observe(card)
  },
  { immediate: true, flush: 'post' }
)
watch(events, (items, _, onCleanup) => eventDialogs.remember(items, onCleanup, unref(eventMonth)), {
  immediate: true,
})
watch(
  () => [runtime.value, posts.value, events.value, discussions.value, route.query],
  async () => {
    dialogs.remember(posts.value)
    await nextTick()
    if (root.value) runtime.value?.mount(root.value)
  },
  { immediate: Boolean(initialFeed) }
)
onMounted(() => {
  document.addEventListener('click', documentClick)
  document.addEventListener('dialogwillchange', unmountComposer)
  document.addEventListener('dialogclosed', unmountComposer)
  document.addEventListener('journalfavoritechange', favoriteChanged)
})
onBeforeUnmount(() => {
  unmountComposer()
  document.removeEventListener('click', documentClick)
  document.removeEventListener('dialogwillchange', unmountComposer)
  document.removeEventListener('dialogclosed', unmountComposer)
  document.removeEventListener('journalfavoritechange', favoriteChanged)
})
</script>

<style scoped>
.journal-page :deep(:is(.post-save, .preview-actions button)[aria-busy='true']) {
  cursor: progress;
  opacity: 0.65;
}
</style>
