<template>
  <section
    :ref="setCollection"
    class="next-collection"
    :class="{ 'is-index': view === 'list', compact }"
    :aria-labelledby="headingId"
    tabindex="-1"
  >
    <header class="next-collection-heading">
      <div>
        <h2 :id="headingId">
          {{
            heading ||
            t(
              favorites
                ? 'journal.nav.collection'
                : view === 'list'
                  ? 'journal.next.index'
                  : 'journal.next.gallery'
            )
          }}
          <span class="meta-count" aria-hidden="true">
            {{ countUnknown ? '—' : posts.length }}
          </span>
        </h2>
      </div>
      <div class="next-collection-tools">
        <slot name="search" />
        <div
          class="next-view-toggle"
          role="group"
          data-indicator
          :aria-label="t('journal.next.view')"
        >
          <button
            type="button"
            :class="{ active: view === 'grid' }"
            :aria-pressed="view === 'grid'"
            :aria-label="t('journal.next.gallery')"
            :title="t('journal.next.gallery')"
            @click="changeView('grid')"
          >
            <JournalIcon name="grid" />
          </button>
          <button
            type="button"
            :class="{ active: view === 'list' }"
            :aria-pressed="view === 'list'"
            :aria-label="t('journal.next.index')"
            :title="t('journal.next.index')"
            @click="changeView('list')"
          >
            <JournalIcon name="list" />
          </button>
        </div>
      </div>
    </header>
    <p
      class="collection-count sr-only"
      :role="readState === 'ready' && posts.length ? 'status' : undefined"
    >
      {{
        countUnknown
          ? t('journal.browse.countUnknown')
          : t('journal.browse.count', { count: posts.length })
      }}
    </p>
    <div class="next-collection-filters">
      <div
        class="stream-tabs chips"
        role="group"
        data-indicator
        :aria-label="t('journal.filters.source')"
      >
        <button
          class="chip"
          :class="{ active: platform === 'all' }"
          :aria-pressed="platform === 'all'"
          @click="$emit('change', 'platform', 'all')"
        >
          {{ t('journal.home.allSources') }}
        </button>
        <button
          v-for="source in sources"
          :key="source.key"
          class="chip"
          :class="{ active: platform === source.key }"
          :aria-pressed="platform === source.key"
          @click="$emit('change', 'platform', source.key)"
        >
          {{ journalSourceLabel(source.key, source.label, t) }}
        </button>
      </div>
      <div class="next-filter-selects archive-querybar">
        <label v-if="showType">
          <span class="sr-only">{{ t('journal.filters.contentType') }}</span>
          <select
            :value="contentType"
            @change="$emit('change', 'type', ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="type in ['全部', '写真', '文字', '节目']" :key="type" :value="type">
              {{ journalContentTypeLabel(type, t) }}
            </option>
          </select>
        </label>
        <label>
          <span class="sr-only">{{ t('explore.sortBy') }}</span>
          <select
            :value="sort"
            @change="$emit('change', 'sort', ($event.target as HTMLSelectElement).value)"
          >
            <option value="latest">{{ t('explore.newest') }}</option>
            <option value="popular">{{ t('journal.filters.mostLiked') }}</option>
          </select>
        </label>
        <button v-if="hasFilters" class="text-button" @click="$emit('reset', $event)">
          {{ t('common.clear') }}<JournalIcon name="x" />
        </button>
      </div>
    </div>
    <div
      v-if="activeFilters.length"
      class="next-filter-summary active-query-summary"
      :aria-label="t('journal.filters.active')"
    >
      <button
        v-for="filter in activeFilters"
        :key="filter.key"
        class="chip"
        :aria-label="t('journal.filters.remove', { filter: filter.label })"
        @click="$emit('change', filter.key, filter.reset, $event)"
      >
        {{ filter.label }}<JournalIcon name="x" />
      </button>
    </div>
    <p
      v-if="explore && query && sort === 'popular' && hasMore && posts.length"
      class="browse-more-hint"
      role="status"
    >
      {{ t('journal.browse.loadedSortHint') }}
    </p>
    <div
      v-if="view === 'grid'"
      ref="gallery"
      class="next-gallery"
      :aria-busy="readState === 'loading'"
    >
      <article
        v-for="(post, index) in posts"
        :key="post.id"
        v-favorite-card="post.id"
        class="post-card next-gallery-card"
        data-reveal
        :class="{ 'next-gallery-text': !post.image }"
        :data-post="post.id"
      >
        <button
          class="next-gallery-media"
          aria-haspopup="dialog"
          :data-open="post.id"
          :data-select-post="post.id"
          @focus="choosePost(post.id)"
        >
          <JournalImage
            v-if="post.image"
            :src="post.image"
            :original-src="post.originalImage"
            alt=""
            width="640"
            height="760"
            :loading="eagerFirstImage && index === 0 ? 'eager' : 'lazy'"
          />
          <span v-else class="next-gallery-quote"
            ><span>{{ post.title }}</span></span
          >
          <span class="next-gallery-caption">
            <small>
              <span>{{
                journalSourceLabel(post.platform, platforms[post.platform] || post.platform, t)
              }}</span>
              <span v-if="post.author">{{ post.author }}</span>
              <time :datetime="post.publishedAt">{{ journalPostTimeLabel(post, t, locale) }}</time>
            </small>
            <b v-if="post.image">{{ post.title }}</b>
          </span>
        </button>
        <button
          class="icon-button post-save"
          v-bind="saveButtonState(post.id)"
          :class="{ saved: savedPosts.has(post.id) }"
          :aria-pressed="savedPosts.has(post.id)"
          :aria-label="
            t(
              savedPosts.has(post.id)
                ? 'journal.actions.removeFavorite'
                : 'journal.actions.addFavorite',
              { title: post.title }
            )
          "
          @click="$emit('save', post, $event)"
        >
          <JournalIcon name="bookmark" />
        </button>
        <JournalFavoriteEditButton v-if="post.favoriteId" :post="post" />
      </article>
    </div>
    <div
      v-else-if="posts.length || !loadMore || !hasMore"
      class="next-index-browser"
      @keydown="browseByKey"
    >
      <section class="archive-results">
        <ArchiveNavigationHint
          v-if="posts.length"
          :index="index"
          :total="posts.length"
          :preview-id="previewId"
          :title="selected?.title"
          :state="readState"
        />
        <div ref="resultList" class="archive-result-list" :aria-busy="readState === 'loading'">
          <button
            v-for="(post, postIndex) in posts"
            :key="post.id"
            class="archive-result-row"
            :class="{ selected: selectedId === post.id }"
            :data-post="post.id"
            :data-index="postIndex"
            :data-select-post="post.id"
            :aria-pressed="selectedId === post.id"
            :aria-controls="previewId"
            :aria-describedby="`${previewId}-hint`"
            :tabindex="selectedId === post.id ? 0 : -1"
            @click="choosePost(post.id)"
          >
            <JournalImage
              v-if="post.image"
              :src="post.image"
              :original-src="post.originalImage"
              alt=""
              width="50"
              height="62"
              loading="lazy"
              :upgrade="false"
            />
            <span v-else class="result-text-icon"><JournalIcon name="messages" /></span>
            <span class="result-title"
              ><b>{{ post.title }}</b>
              <span class="result-byline">
                <span v-if="post.author">{{ post.author }}</span>
                <span>{{
                  journalSourceLabel(post.platform, platforms[post.platform] || post.platform, t)
                }}</span>
                <time>{{ journalPostTimeLabel(post, t, locale) }}</time>
              </span>
            </span>
            <JournalIcon name="chevron" />
          </button>
        </div>
      </section>
      <aside
        :id="previewId"
        :ref="setPreview"
        class="archive-inspector liquid-surface"
        :aria-label="t('post.preview')"
      >
        <div class="inspector-heading">
          <span>{{ t('post.preview') }}</span>
          <span class="next-preview-position" v-if="selected">
            {{ String(index + 1).padStart(2, '0') }} / {{ String(posts.length).padStart(2, '0') }}
          </span>
          <button
            class="text-button"
            :disabled="!selected"
            :data-open="selected?.id"
            data-preview-open
          >
            {{ t('journal.actions.open') }}<JournalIcon name="arrow-up-right" />
          </button>
        </div>
        <ArchivePreview
          :post="selected"
          :state="readState"
          :following-scroll="Boolean(selectedId && selectedId === scrollSelection)"
          :saved="Boolean(selected && savedPosts.has(selected.id))"
          @preview-enter="previewEnter"
          @save="(post, event) => $emit('save', post, event)"
        />
      </aside>
    </div>
    <template v-if="$slots['empty'] && $slots['state']">
      <slot v-if="!posts.length && readState === 'ready'" name="empty" /><slot name="state" />
    </template>
    <slot v-else-if="!posts.length && readState === 'ready' && $slots['empty']" name="empty" />
    <slot v-else-if="readState !== 'ready' && $slots['state']" name="state" />
    <JournalBrowseState
      v-else
      :key="`state:${exploreKey}`"
      :state="readState"
      :has-posts="posts.length > 0"
      :has-any-posts="allPosts.length > 0"
      :has-filters="hasFilters"
      :favorites="favorites"
      :continuation="Boolean(loadMore && hasMore)"
      v-bind="retry ? { retry } : {}"
      @retry="$emit('retry')"
      @adjust="$emit('adjust')"
      @explore="$emit('explore')"
      @reset="$emit('reset', $event)"
      @settled="focusResults"
    />
    <JournalBrowsePagination
      v-if="loadMore"
      :key="`more:${exploreKey || query}`"
      :has-more="hasMore"
      :state="readState"
      :posts="posts"
      :label="t('common.loadMore')"
      :load-more="loadMore"
      :focus-post="focusPost"
    />
    <div v-else-if="hasMore" class="load-more">
      <button class="button" :disabled="loading" @click="$emit('more')">
        {{ t(loading ? 'common.loading' : 'common.loadMore') }}<JournalIcon name="plus" />
      </button>
    </div>
    <ArchiveSelectionDock
      v-if="view === 'list'"
      :post="selected"
      :index="index"
      :total="posts.length"
      :visible="rootVisible && !previewVisible"
      @step="stepPost"
      @preview="showPreview"
    />
  </section>
</template>

<script setup lang="ts">
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { matchesPublicId } from '@/types/publicId'
import { journalKey, useFavoriteCard, useSaveButtonState } from '../context'
import { journalContentTypeLabel, journalSourceLabel } from '../controlLabels'
import { useJournalPostTime } from '../useJournalPostTime'
import { collectionSources } from '../presentation'
import { exploreFeedKey } from '../journalRoute'
import { listPositionKey } from '../listReturnState'
import { platforms, type JournalPost } from '../models'
import type { JournalResourceState } from '../resourceState'
import { currentArchiveDensity } from '../displayPreferences'
import JournalIcon from '../JournalIcon.vue'
import JournalImage from '../JournalImage.vue'
import JournalFavoriteEditButton from '../JournalFavoriteEditButton.vue'
import JournalBrowseState from '../JournalBrowseState.vue'
import JournalBrowsePagination from '../JournalBrowsePagination.vue'
import ArchivePreview from './ArchivePreview.vue'
import ArchiveNavigationHint from './ArchiveNavigationHint.vue'
import ArchiveSelectionDock from './ArchiveSelectionDock.vue'
import { useArchiveNavigation } from './useArchiveNavigation'
import { useCollectionScroll } from './useCollectionScroll'
import { usePhotoMasonry } from './usePhotoMasonry'

const props = withDefaults(
  defineProps<{
    posts: JournalPost[]
    allPosts: JournalPost[]
    savedPosts: Set<string>
    platform: string
    sort: string
    layout?: string | undefined
    query?: string
    contentType?: string
    collectionFilterKey?: string | undefined
    showType?: boolean
    explore?: boolean
    heading?: string
    favorites?: boolean
    eagerFirstImage?: boolean
    loading?: boolean
    hasMore?: boolean
    state?: JournalResourceState | undefined
    retry?: (() => Promise<void>) | undefined
    loadMore?: () => Promise<boolean>
  }>(),
  {
    layout: 'grid',
    query: '',
    contentType: '全部',
    showType: false,
    explore: false,
    favorites: false,
    eagerFirstImage: false,
    loading: false,
    hasMore: false,
    state: 'ready',
  }
)
const emit = defineEmits<{
  change: [key: string, value: string, event?: MouseEvent]
  reset: [event?: MouseEvent]
  retry: []
  more: []
  explore: []
  adjust: []
  open: [post: JournalPost]
  save: [post: JournalPost, event: MouseEvent]
}>()
const { locale, t } = useI18n({ useScope: 'global' })
const { timeLabel: journalPostTimeLabel } = useJournalPostTime()
const headingId = useId()
const runtime = inject(journalKey, shallowRef(null))
const vFavoriteCard = useFavoriteCard()
const saveButtonState = useSaveButtonState()
const collection = ref<HTMLElement>()
usePhotoMasonry(useTemplateRef<HTMLElement>('gallery'), () => props.posts)
const view = ref(props.layout === 'list' ? 'list' : 'grid')
const compact = ref(currentArchiveDensity() === 'compact')
const sources = computed(() => collectionSources(props.allPosts, props.platform, props.explore))
const exploreKey = computed(() =>
  props.explore ? exploreFeedKey(props.query, props.platform, props.sort) : ''
)
const readState = computed(() => (props.loading ? 'loading' : props.state))
const countUnknown = computed(() => !props.allPosts.length && readState.value !== 'ready')
const activeFilters = computed(() => [
  ...(props.query
    ? [{ key: 'q', label: t('journal.filters.querySummary', { query: props.query }), reset: '' }]
    : []),
  ...(props.platform !== 'all'
    ? [
        {
          key: 'platform',
          label: t('journal.filters.sourceSummary', {
            source: journalSourceLabel(
              props.platform,
              platforms[props.platform] || props.platform,
              t
            ),
          }),
          reset: 'all',
        },
      ]
    : []),
  ...(props.contentType !== '全部'
    ? [
        {
          key: 'type',
          label: t('journal.filters.typeSummary', {
            type: journalContentTypeLabel(props.contentType, t),
          }),
          reset: '全部',
        },
      ]
    : []),
  ...(props.sort !== 'latest'
    ? [
        {
          key: 'sort',
          label: t('journal.filters.sortSummary', { sort: t('journal.filters.mostLiked') }),
          reset: 'latest',
        },
      ]
    : []),
])
const hasFilters = computed(
  () => Boolean(props.collectionFilterKey) || activeFilters.value.length > 0
)
const {
  selected,
  selectedId,
  previewId,
  index,
  step,
  setRoot,
  setPreview,
  rootVisible,
  previewVisible,
  select,
  keydown,
  showPreview,
} = useArchiveNavigation(
  computed(() => props.posts),
  (post) => emit('open', post),
  () =>
    props.favorites && view.value === 'list'
      ? { scope: props.collectionFilterKey ?? '', allPosts: props.allPosts }
      : undefined
)
const resultList = useTemplateRef<HTMLElement>('resultList')
const position = inject(listPositionKey, null)
let cancelRestore: (() => void) | undefined
if (position && view.value === 'list' && (props.explore || props.favorites)) {
  const isOriginal = (post: JournalPost) => matchesPublicId(post.id, position.selectedId)
  const match = props.posts.find(isOriginal)
  const scroll = () => {
    if (resultList.value) resultList.value.scrollTop = position.scrollTop
  }
  // Earlier favorites may also have been removed, moving the next row up.
  const row =
    match ??
    (props.favorites
      ? (props.posts.find((post) => matchesPublicId(post.id, position.nextId)) ??
        props.posts[Math.min(position.index, props.posts.length - 1)])
      : undefined)
  if (row) {
    select(row.id)
    onMounted(scroll)
  }
  if (props.favorites && !match && props.allPosts.some(isOriginal)) {
    // Search may only match the detail body. Wait for that row to hydrate, but
    // never override a selection or filter change made since returning.
    const filters = activeFilters.value
    const scope = props.collectionFilterKey
    cancelRestore = watch(
      () => {
        if (
          view.value !== 'list' ||
          filters !== activeFilters.value ||
          scope !== props.collectionFilterKey ||
          !props.allPosts.some(isOriginal)
        )
          return false
        return props.posts.find(isOriginal)?.id
      },
      (id) => {
        if (!id) return
        select(id)
        scroll()
      },
      { once: true, flush: 'post' }
    )
  }
}
const scrollSelection = ref<string>()
function choosePost(id: string) {
  cancelRestore?.()
  scrollSelection.value = undefined
  select(id)
}
function stepPost(delta: number) {
  cancelRestore?.()
  step(delta)
}
function focusPost(id: string) {
  const button = Array.from(
    collection.value?.querySelectorAll<HTMLButtonElement>('button[data-select-post]') ?? []
  ).find((candidate) => candidate.dataset['selectPost'] === id)
  if (!button) return false
  choosePost(id)
  button.focus()
  return button.ownerDocument.activeElement === button
}
function browseByKey(event: KeyboardEvent) {
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) scrollSelection.value = undefined
  void keydown(event)
  if (event.defaultPrevented) cancelRestore?.()
}
useCollectionScroll(
  collection,
  index,
  () => props.posts.length,
  (next, followingScroll) => {
    const post = props.posts[next]
    if (!post) return
    cancelRestore?.()
    scrollSelection.value = followingScroll ? post.id : undefined
    select(post.id)
  }
)
function previewEnter(face: Element) {
  if (view.value !== 'list' || face.getAttribute('data-post') !== selectedId.value) return
  if (selectedId.value && scrollSelection.value === selectedId.value) return
  const thumbnail = collection.value?.querySelector<HTMLImageElement>(
    '.archive-result-row.selected img'
  )
  runtime.value?.SpatialMotion.preview?.(thumbnail, face.querySelector('.preview-media img'))
}
watch([selectedId, view], () => runtime.value?.SpatialMotion.stopPreview?.(), { flush: 'sync' })
onBeforeUnmount(() => runtime.value?.SpatialMotion.stopPreview?.())
function setCollection(element: unknown) {
  collection.value = element instanceof HTMLElement ? element : undefined
  setRoot(element)
}
async function animateLayout(update: () => void) {
  const root = collection.value
  const change = async () => {
    update()
    await nextTick()
  }
  if (root && runtime.value) await runtime.value.SpatialMotion.layout(root, change)
  else await change()
}
function changeView(next: string) {
  if (next === view.value) return
  void animateLayout(() => {
    view.value = next
    emit('change', 'view', next)
  })
}
watch(
  () => props.layout,
  (next) => {
    const mode = next === 'list' ? 'list' : 'grid'
    if (mode !== view.value)
      void animateLayout(() => {
        view.value = mode
      })
  }
)
watch(
  () => props.posts,
  () => {
    void animateLayout(() => {})
  },
  { flush: 'pre' }
)
function syncDensity() {
  compact.value = currentArchiveDensity() === 'compact'
}
async function focusResults(trigger: HTMLButtonElement) {
  await nextTick()
  if (
    !collection.value?.isConnected ||
    (document.activeElement !== trigger && document.activeElement !== document.body)
  )
    return
  if (!props.posts.length) {
    collection.value.querySelector<HTMLButtonElement>('.load-more button')?.focus()
    return
  }
  collection.value
    .querySelector<HTMLButtonElement>(
      view.value === 'list' ? '[data-select-post][aria-pressed="true"]' : '[data-select-post]'
    )
    ?.focus({ preventScroll: true })
}
onMounted(() => document.addEventListener('journaldisplaychange', syncDensity))
onBeforeUnmount(() => document.removeEventListener('journaldisplaychange', syncDensity))
</script>
