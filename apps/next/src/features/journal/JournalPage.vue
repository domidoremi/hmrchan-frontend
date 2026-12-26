<template>
  <div
    ref="root"
    class="journal-page"
    :data-journal-page="page"
    :data-testid="page === 'favorites' ? 'profile-section-shell' : undefined"
    :data-profile-section="page === 'favorites' ? 'favorites' : undefined"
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
      v-bind="
        designEdition === 'archive'
          ? { query, layout, hasMore, retry: () => retryHome('posts'), loadMore: loadBrowseMore }
          : {}
      "
      v-on="designEdition === 'archive' ? { change } : {}"
      @reset="resetFilters"
      @save="save"
      @open="dialogs.openPost($event)"
      @platform="change('platform', $event)"
      @sort="change('sort', $event)"
      @more="load(true)"
      @retry="retryHome"
    />
    <JournalBrowse
      v-else-if="page === 'explore' || page === 'favorites'"
      :key="page === 'favorites' ? (auth.user?.id ?? 'guest') : 'explore'"
      :posts="visiblePosts"
      :all-posts="posts"
      :saved-posts="savedPosts"
      :favorites="page === 'favorites'"
      :query="query"
      :platform="platform"
      :sort="sort"
      :content-type="contentType"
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
      @open="dialogs.openPost($event)"
      @explore="router.push('/explore')"
    />
    <JournalSchedule
      v-else-if="page === 'schedule'"
      :events="events"
      :month="month"
      :selected-day="selectedDay"
      :view="param('calendar')"
      :reminders="reminders"
      :saved-only="param('saved') === '1'"
      :loading="loading"
      :failed="Boolean(error)"
      @change="change"
      ><template #state><JournalState :loading="false" :error="error" @retry="load()" /></template
    ></JournalSchedule>
    <JournalCommunity
      v-else
      :discussions="visibleDiscussions"
      :category="selectedCategory"
      :loading="loading"
      :error="error"
      :has-more="hasMore"
      :load-more="loadCommunityMore"
      @category="change('category', $event)"
      @compose="compose"
      ><template #state
        ><JournalState v-if="!hasMore" :loading="loading" :error="error" @retry="load()" />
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
  watch,
  nextTick,
  onMounted,
  onBeforeUnmount,
  defineAsyncComponent,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { useSettingsStore } from '@/stores/settings'
import { getAppearancePresetSpec } from '@/config/appearance'
import { ensureAuthStoreLoaded } from '@/services/authSurface'
import { createVisibilityObserver } from '@/utils/modernAPIs'
import type { Discussion } from '@/api/discussionService'
import { isUuidV7String, matchesPublicId, publicIdKey } from '@/types/publicId'
import { designEdition } from '@/config/designEdition'
import EditorialHome from './editions/EditorialHome.vue'
import ArchiveHome from './editions/ArchiveHome.vue'
import JournalState from './JournalState.vue'
import { journalAsyncView, useJournalModuleRecovery } from './asyncView'
import { useJournalData } from './useJournalData'
import { journalSaveTargetKey, useJournal } from './context'
import { journalSearchNavigationKey, type SearchSubmission } from './useBrowseSearch'
import { journalDialogsKey } from './useJournalDialogs'
import { journalEventsKey } from './useJournalEvents'
import { readJournalReminders } from './journalReminders'
import { useJournalDiscussion } from './useJournalDiscussion'
import { journalFavoriteFeedback } from './feedback'
import { useJournalOperationScope } from './useJournalOperationScope'
import { discussionCategories, type JournalPost } from './models'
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
let disposed = false
let composerHost: HTMLElement | null = null
function unmountComposer() {
  if (composerHost) render(null, composerHost)
  composerHost = null
}
const page = computed(() =>
  import.meta.env.DEV && route.path.startsWith('/__journal/')
    ? String(route.params['page'])
    : ((
        {
          home: 'home',
          explore: 'explore',
          schedule: 'schedule',
          community: 'community',
          'profile-favorites': 'favorites',
        } as Record<string, string>
      )[String(route.name)] ?? 'home')
)
const {
  posts,
  events,
  discussions,
  addDiscussion,
  resourceStates,
  loading,
  error,
  hasMore,
  load,
  retryHome,
  fixture,
  month,
} = useJournalData(page)
const browseState = computed<JournalResourceState>(() =>
  loading.value ? 'loading' : error.value ? 'error' : resourceStates.value.posts
)
const browseContinuationStarted = ref(false)
const browseHasMore = computed(
  () =>
    hasMore.value &&
    (posts.value.length > 0 || browseState.value === 'ready' || browseContinuationStarted.value)
)
watch(hasMore, (available) => {
  if (!available) browseContinuationStarted.value = false
})
async function retryBrowse() {
  await load(posts.value.length > 0 && hasMore.value)
}
async function loadBrowseMore() {
  const path = route.path
  const query = route.query
  const isFavorites = page.value === 'favorites'
  const account = isFavorites ? auth.user?.id : undefined
  browseContinuationStarted.value = true
  await load(true)
  return (
    route.path === path &&
    route.query === query &&
    (!isFavorites || auth.user?.id === account) &&
    resourceStates.value.posts === 'ready'
  )
}
async function loadCommunityMore() {
  const knownIds = new Set(discussions.value.map(({ id }) => id))
  const requestedMonth = month.value
  await load(true)
  if (
    page.value !== 'community' ||
    month.value !== requestedMonth ||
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
function param(key: string) {
  const value = route.query[key]
  return typeof value === 'string' ? value : (queryDefaults[key] ?? '')
}
const selectedDay = computed(() => {
  const value = param('day')
  if (!/^\d{1,2}$/.test(value)) return 'all'
  const day = new Date(`${month.value}-${value.padStart(2, '0')}`).getUTCDate()
  return day === Number(value) ? String(day) : 'all'
})
const query = computed(() => param('q').trim()),
  platform = computed(() => param('platform')),
  sort = computed(() => param('sort'))
const defaultLayout = computed(
  () => getAppearancePresetSpec(settings.settings.appearancePreset).browseLayout
)
const contentType = computed(() => param('type')),
  layout = computed(() =>
    ['grid', 'list', 'wall'].includes(param('view')) ? param('view') : defaultLayout.value
  )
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
const selectedCategory = computed(() => {
  const category = param('category')
  return discussionCategories.get(category) ?? category
})
const visibleDiscussions = computed(() =>
  discussions.value.filter(
    (item) =>
      (selectedCategory.value === '全部' || item.category === selectedCategory.value) &&
      (!query.value ||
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
const pendingSaves = new Set<string>()
type FavoriteChange = { id: string; saved: boolean }
// A queued Undo belongs to one change, even if a later toggle restores the same state.
const latestChanges = new Map<string, FavoriteChange>()
watch(
  favoriteKeys,
  (current, previous) => {
    for (const key of current) {
      if (previous.has(key) || confirmedSaves.value.get(key) !== false) continue
      confirmedSaves.value.delete(key)
      // A local Undo can reinsert its own row before its request resolves.
      if (!pendingSaves.has(key)) latestChanges.delete(key)
    }
  },
  { flush: 'sync' }
)
const saveSession = ref(0)
const saveTargets = new Map<Element, string>()
let saveObserver: IntersectionObserver | undefined
const operations = useJournalOperationScope(
  () => auth.user?.id,
  () => {
    pendingSaves.clear()
    latestChanges.clear()
    confirmedSaves.value.clear()
    saveSession.value++
  }
)
const reminderIds = ref(new Map<string, string>())
const reminders = computed(() => {
  // The cards use the IDs from the current month; the count also includes other months.
  const ids = new Map(reminderIds.value)
  for (const { id } of events.value) {
    const key = publicIdKey(id)
    if (ids.has(key)) ids.set(key, id)
  }
  return new Set(ids.values())
})
const reminderKey = computed(() => `momichan-journal:reminders:${auth.user?.id ?? 'guest'}`)
function readReminders() {
  reminderIds.value = readJournalReminders(reminderKey.value) ?? new Map()
}
watch(
  reminderKey,
  () => {
    confirmedSaves.value = new Map()
    readReminders()
    unmountComposer()
  },
  { immediate: true }
)
const pendingFilters = shallowRef<{
  query: LocationQueryRaw
  search: SearchSubmission | undefined
}>()
let appliedSearch: SearchSubmission | undefined
provide(journalSearchNavigationKey, {
  pending: () => pendingFilters.value?.search,
  applied: () => appliedSearch,
})
watch(
  () => route.fullPath,
  () => {
    // Keep the submitted value for this route update, not for later history navigation.
    appliedSearch = pendingFilters.value?.search
    pendingFilters.value = undefined
  },
  { flush: 'sync' }
)
async function replaceFilters(query: LocationQueryRaw, search?: SearchSubmission) {
  pendingFilters.value = { query, search }
  try {
    await router.replace({ path: route.path, query })
  } finally {
    if (pendingFilters.value?.query === query) pendingFilters.value = undefined
  }
}
function change(key: string, input: string) {
  const next: LocationQueryRaw = { ...(pendingFilters.value?.query ?? route.query) }
  const value = key === 'q' ? input.trim() : input
  if (!value || value === queryDefaults[key]) delete next[key]
  else next[key] = value
  if (key === 'month') delete next['day']
  void replaceFilters(next, key === 'q' ? { value } : pendingFilters.value?.search)
}
function resetFilters() {
  const next: LocationQueryRaw = { ...(pendingFilters.value?.query ?? route.query) }
  for (const key of ['q', 'platform', 'type', 'collection', 'sort']) delete next[key]
  void replaceFilters(next, { value: '' })
}
async function requireAccount() {
  const user = auth.user?.id
  const currentSession = operations.capture()
  const isCurrent = () => !disposed && (!user || currentSession())
  try {
    await ensureAuthStoreLoaded({ initialize: true })
  } catch {
    if (isCurrent())
      runtime.value?.UI.toast(t('journal.toast.connectFailed'), undefined, { type: 'error' })
    return null
  }
  if (!isCurrent()) return null
  if (auth.isAuthenticated) return user ? currentSession : operations.capture()
  void router.push({ path: '/login', query: { redirect: route.fullPath } })
  return null
}
function announceFavorite(id: string, saved: boolean) {
  const detail = { id, saved }
  document.dispatchEvent(new CustomEvent('journalfavoritechange', { detail }))
  return detail
}
async function save({ id }: JournalPost, event: MouseEvent) {
  if (!isUuidV7String(id)) {
    runtime.value?.UI.toast(t('journal.toast.favoriteUnavailable'), undefined, { type: 'error' })
    return
  }
  const key = id.toLowerCase()
  const savedAtClick = isCardSaved(key)
  const changeAtClick = latestChanges.get(key)
  const button =
    event.currentTarget instanceof Element
      ? event.currentTarget
      : event.target instanceof Element
        ? event.target.closest('button')
        : null
  const currentSession = await requireAccount()
  if (!currentSession?.() || pendingSaves.has(key) || latestChanges.get(key) !== changeAtClick)
    return
  pendingSaves.add(key)
  try {
    const wasSaved = await favorites.readFavoriteStatus(id)
    if (!currentSession() || latestChanges.get(key) !== changeAtClick) return
    if (wasSaved === undefined) {
      runtime.value?.UI.toast(t('journal.toast.saveFailed'), undefined, { type: 'error' })
      return
    }
    if (wasSaved !== savedAtClick) {
      // The requested state is already in effect. Refresh the controls without reversing it.
      announceFavorite(id, wasSaved)
      return
    }
    const originalPosition = favorites.items.findIndex((item) => matchesPublicId(item.post_id, id))
    const cached = favorites.items[originalPosition]
    const result = wasSaved
      ? await favorites.removeFavoriteByPostId(id, journalFavoriteFeedback)
      : await favorites.addFavorite(id, undefined, journalFavoriteFeedback)
    if (!currentSession()) return
    if (!result.success) {
      runtime.value?.UI.toast(t('journal.toast.saveFailed'), undefined, { type: 'error' })
      return
    }
    const change = announceFavorite(id, !wasSaved)
    // A stale card can already be absent on the server. There is nothing to undo then.
    const removed = 'removed' in result ? result.removed : null
    if (wasSaved && !removed) return
    const original =
      removed && cached && matchesPublicId(cached.id, removed.id)
        ? { ...cached, ...removed }
        : removed
    if (button) runtime.value?.Experience.savedFeedback(button, id, !wasSaved)
    runtime.value?.UI.toast(
      t(wasSaved ? 'journal.toast.favoriteRemoved' : 'journal.toast.favoriteAdded'),
      {
        label: t('spatial.undo'),
        run: async () => {
          if (!currentSession() || latestChanges.get(key) !== change) return
          if (pendingSaves.has(key)) throw new Error('journal-action-busy')
          pendingSaves.add(key)
          try {
            const restored = original
              ? await favorites.restoreFavorite(
                  original,
                  Math.max(0, originalPosition),
                  journalFavoriteFeedback
                )
              : await favorites.removeFavoriteByPostId(id, journalFavoriteFeedback)
            if (!currentSession() || latestChanges.get(key) !== change) return
            if (!restored.success) throw new Error('journal-action-failed')
            announceFavorite(id, wasSaved)
          } finally {
            if (currentSession()) pendingSaves.delete(key)
          }
        },
      },
      { type: 'success' }
    )
  } finally {
    if (currentSession()) pendingSaves.delete(key)
  }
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
  if (data['open'] && (fixture.value || isUuidV7String(data['open']))) {
    const post = posts.value.find((item) => item.id === data['open'])
    if (post) void dialogs.openPost(post)
  }
  if (data['discussion']) {
    const item = discussions.value.find((entry) => entry.id === data['discussion'])
    if (item) discussionDialog.open(item)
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
  if (!runtime.value) return
  renderComposer()
}
function renderComposer() {
  if (!runtime.value) return
  runtime.value.UI.openDialog('<div id="journal-composer-root"></div>', 'compose-dialog', {
    key: 'compose',
    labelKey: 'journal.community.draft',
    render: renderComposer,
  })
  composerHost = document.querySelector('#journal-composer-root')
  if (!composerHost) return
  const vnode = createVNode(DiscussionComposer, { journal: true, onCreated: created })
  vnode.appContext = appContext
  render(vnode, composerHost)
}
function created(item: Discussion) {
  discussionDialog.open(addDiscussion(item))
}
function favoriteChanged(event: Event) {
  const value = (event as CustomEvent<FavoriteChange>).detail
  if (!isUuidV7String(value?.id) || typeof value.saved !== 'boolean') return
  const key = value.id.toLowerCase()
  latestChanges.set(key, value)
  confirmedSaves.value.set(key, value.saved)
}
function storage(event: StorageEvent) {
  if (event.storageArea === localStorage && (event.key === null || event.key === reminderKey.value))
    readReminders()
}
// Async views and the archive preview can change cards without changing visiblePosts.
provide(journalSaveTargetKey, {
  mounted(card, { value }) {
    saveTargets.set(card, value)
    saveObserver?.observe(card)
  },
  updated(card, { value, oldValue }) {
    if (value === oldValue) return
    saveTargets.set(card, value)
    saveObserver?.unobserve(card)
    saveObserver?.observe(card)
  },
  beforeUnmount(card) {
    saveTargets.delete(card)
    saveObserver?.unobserve(card)
  },
})
watch(
  [saveSession, () => auth.isAuthenticated, fixture],
  (_value, _previous, onCleanup) => {
    if (!auth.isAuthenticated || fixture.value) return
    const currentSession = operations.capture()
    const checkingSaves = new Set<string>()
    const observer = createVisibilityObserver(
      (entries) => {
        if (!currentSession() || saveObserver !== observer) return
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const id = saveTargets.get(entry.target)
          observer.unobserve(entry.target)
          if (!isUuidV7String(id)) continue
          const key = id.toLowerCase()
          if (confirmedSaves.value.has(key) || checkingSaves.has(key)) continue
          checkingSaves.add(key)
          void favorites
            .readFavoriteStatus(id)
            .then((saved) => {
              if (
                saved === undefined ||
                !currentSession() ||
                saveObserver !== observer ||
                confirmedSaves.value.has(key)
              )
                return
              confirmedSaves.value.set(key, saved)
            })
            .finally(() => {
              checkingSaves.delete(key)
            })
        }
      },
      { rootMargin: '100px' }
    )
    saveObserver = observer
    for (const card of saveTargets.keys()) observer.observe(card)
    onCleanup(() => {
      observer.disconnect()
      saveObserver = undefined
    })
  },
  { immediate: true }
)
watch(events, (items, _, onCleanup) => eventDialogs.remember(items, onCleanup), {
  immediate: true,
})
watch(
  () => [runtime.value, posts.value, events.value, discussions.value, route.query],
  async () => {
    dialogs.remember(posts.value)
    await nextTick()
    if (root.value) runtime.value?.mount(root.value)
  },
  { deep: false }
)
onMounted(() => {
  document.addEventListener('click', documentClick)
  document.addEventListener('dialogwillchange', unmountComposer)
  document.addEventListener('dialogclosed', unmountComposer)
  window.addEventListener('storage', storage)
  document.addEventListener('journalreminderschange', readReminders)
  document.addEventListener('journalfavoritechange', favoriteChanged)
})
onBeforeUnmount(() => {
  disposed = true
  unmountComposer()
  document.removeEventListener('click', documentClick)
  document.removeEventListener('dialogwillchange', unmountComposer)
  document.removeEventListener('dialogclosed', unmountComposer)
  window.removeEventListener('storage', storage)
  document.removeEventListener('journalreminderschange', readReminders)
  document.removeEventListener('journalfavoritechange', favoriteChanged)
})
</script>
