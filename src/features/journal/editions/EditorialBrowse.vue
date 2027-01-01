<template>
  <div class="editorial-page editorial-browse">
    <header class="editorial-page-heading" data-reveal>
      <div>
        <h1>
          {{ t(favorites ? 'nav.favorites' : 'journal.nav.posts')
          }}<em
            :aria-label="
              countUnknown
                ? t('journal.browse.countUnknown')
                : t('journal.browse.count', { count: posts.length })
            "
          >
            {{ countUnknown ? '—' : String(posts.length).padStart(2, '0') }}
          </em>
        </h1>
        <JournalIcon :name="favorites ? 'bookmark' : 'compass'" />
      </div>
    </header>
    <slot name="organize" />
    <div class="editorial-browse-toolbar" data-reveal>
      <form class="explore-search" @submit.prevent="commitSearch">
        <JournalIcon name="search" /><input
          id="explore-input"
          ref="searchInput"
          v-model="search"
          type="search"
          :placeholder="t('search.placeholder')"
          :aria-label="t('journal.search.inputLabel')"
          v-on="searchEvents"
        /><button type="submit" class="icon-button" :aria-label="t('common.search')">
          <JournalIcon name="arrow" />
        </button>
      </form>
      <div class="browse-views" role="group" :aria-label="t('settings.display')">
        <button
          v-for="view in views"
          :key="view.key"
          :class="{ active: layout === view.key }"
          :aria-pressed="layout === view.key"
          :aria-label="t(view.labelKey)"
          @click="$emit('change', 'view', view.key)"
        >
          <JournalIcon :name="view.icon" />
        </button>
      </div>
    </div>
    <div class="browse-filter-row">
      <div class="chips">
        <button
          v-for="[key, label] in sourceOptions"
          :key="key"
          class="chip"
          :class="{ active: platform === key }"
          :aria-pressed="platform === key"
          @click="$emit('change', 'platform', key)"
        >
          {{ label }}
        </button>
      </div>
      <label
        ><span class="sr-only">{{ t('journal.filters.contentType') }}</span
        ><select
          :value="contentType"
          @change="$emit('change', 'type', ($event.target as HTMLSelectElement).value)"
        >
          <option v-for="type in ['全部', '写真', '文字', '节目']" :key="type" :value="type">
            {{ journalContentTypeLabel(type, t) }}
          </option>
        </select></label
      ><label
        ><span class="sr-only">{{ t('explore.sortBy') }}</span
        ><select
          :value="sort"
          @change="$emit('change', 'sort', ($event.target as HTMLSelectElement).value)"
        >
          <option value="latest">{{ t('explore.newest') }}</option>
          <option value="popular">{{ t('journal.filters.mostLiked') }}</option>
        </select></label
      ><button v-if="hasFilters" class="text-button" @click="resetFilters">
        {{ t('common.clear') }} <JournalIcon name="x" />
      </button>
    </div>
    <p
      v-if="!favorites && query && sort === 'popular' && hasMore && posts.length"
      class="browse-more-hint"
      role="status"
    >
      {{ t('journal.browse.loadedSortHint') }}
    </p>
    <div
      ref="grid"
      class="editorial-gallery editorial-grid"
      :class="`layout-${layout}`"
      :aria-busy="readState === 'loading'"
    >
      <JournalPostCard
        v-for="post in posts"
        :key="post.id"
        :post="post"
        :saved="savedPosts.has(post.id)"
        data-reveal
        @save="savePost"
      />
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
      @adjust="searchInput?.focus()"
      @explore="$emit('explore')"
      @reset="resetFilters"
      @settled="focusResults"
    />
    <JournalBrowsePagination
      v-if="loadMore"
      :key="`more:${exploreKey || query}`"
      :has-more="hasMore"
      :state="readState"
      :posts="posts"
      :label="t('journal.browse.continue')"
      outline
      :load-more="loadMore"
      :focus-post="focusPost"
    />
    <div v-else-if="hasMore" class="load-more">
      <button class="button button-outline" :disabled="loading" @click="$emit('more')">
        {{ t(loading ? 'common.loading' : 'journal.browse.continue') }}<JournalIcon name="plus" />
      </button>
    </div>
  </div>
</template>
<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, inject, ref, watch, nextTick } from 'vue'
import type { JournalPost } from '../models'
import JournalIcon from '../JournalIcon.vue'
import JournalPostCard from '../JournalPostCard.vue'
import JournalBrowseState from '../JournalBrowseState.vue'
import JournalBrowsePagination from '../JournalBrowsePagination.vue'
import type { JournalResourceState } from '../resourceState'
import { favoriteCardKey, useJournal } from '../context'
import { journalContentTypeLabel, journalSourceLabel } from '../controlLabels'
import { collectionSources } from '../presentation'
import { exploreFeedKey } from '../journalRoute'
import { useBrowseFilterFocus } from '../useBrowseFilterFocus'
import { useBrowseSearch } from '../useBrowseSearch'
const { t } = useI18n({ useScope: 'global' })
const props = defineProps<{
  posts: JournalPost[]
  allPosts: JournalPost[]
  savedPosts: Set<string>
  favorites: boolean
  query: string
  platform: string
  sort: string
  contentType: string
  collectionFilterKey?: string
  layout: string
  hasMore: boolean
  loading: boolean
  state?: JournalResourceState
  retry?: () => Promise<void>
  loadMore?: () => Promise<boolean>
}>()
const emit = defineEmits<{
  change: [key: string, value: string]
  reset: []
  save: [post: JournalPost, event: MouseEvent]
  more: []
  retry: []
  explore: []
}>()
const { search, searchInput, searchEvents, commitSearch } = useBrowseSearch(
  () => props.query,
  (value) => emit('change', 'q', value)
)
const grid = ref<HTMLElement>(),
  runtime = useJournal()
const rememberFilterFocus = useBrowseFilterFocus(
  () => [props.query, props.platform, props.contentType, props.sort, props.collectionFilterKey],
  searchInput
)
const rememberSaveFocus = useBrowseFilterFocus(
  () => props.posts.map((post) => post.id),
  searchInput
)
// The page's favorite-card directive owns focus when a result is removed.
const pageManagesSaveFocus = Boolean(inject(favoriteCardKey, null))
function savePost(post: JournalPost, event: MouseEvent) {
  if (!pageManagesSaveFocus) rememberSaveFocus(event)
  emit('save', post, event)
}
const exploreKey = computed(() =>
  props.favorites ? '' : exploreFeedKey(props.query, props.platform, props.sort)
)
const readState = computed(() => props.state ?? (props.loading ? 'loading' : 'ready'))
const countUnknown = computed(() => !props.allPosts.length && readState.value !== 'ready')
const hasFilters = computed(
  () =>
    Boolean(props.collectionFilterKey) ||
    Boolean(props.query) ||
    props.platform !== 'all' ||
    props.contentType !== '全部' ||
    props.sort !== 'latest'
)
function resetFilters(event: MouseEvent) {
  rememberFilterFocus(event)
  emit('reset')
}
async function focusResults(trigger: HTMLButtonElement) {
  await nextTick()
  if (document.activeElement !== trigger && document.activeElement !== document.body) return
  const target = props.posts.length
    ? grid.value?.querySelector<HTMLButtonElement>('button[data-open]')
    : grid.value?.parentElement?.querySelector<HTMLButtonElement>('.load-more button')
  target?.focus()
}
function focusPost(id: string) {
  const button = Array.from(
    grid.value?.querySelectorAll<HTMLButtonElement>('button[data-open]') ?? []
  ).find((candidate) => candidate.dataset['open'] === id)
  if (!button) return false
  button.focus()
  return button.ownerDocument.activeElement === button
}
const views = [
  { key: 'grid', labelKey: 'journal.views.gallery', icon: 'grid' },
  { key: 'wall', labelKey: 'journal.views.wall', icon: 'image' },
  { key: 'list', labelKey: 'journal.views.list', icon: 'list' },
]
watch(
  () => props.layout,
  () => {
    if (grid.value && runtime.value)
      runtime.value.SpatialMotion.layout(grid.value, () => nextTick())
  }
)
const sourceOptions = computed(() => [
  ['all', t('common.all')] as [string, string],
  ...collectionSources(props.allPosts, props.platform, !props.favorites).map(
    (source): [string, string] => [source.key, journalSourceLabel(source.key, source.label, t)]
  ),
])
</script>
