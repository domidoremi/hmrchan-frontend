<template>
  <div class="archive-page archive-browse next-browse">
    <header class="archive-page-title" data-reveal>
      <div>
        <h1>{{ t(favorites ? 'journal.nav.collection' : 'journal.next.browse') }}</h1>
      </div>
      <form class="archive-searchbar next-searchbar" role="search" @submit.prevent="commitSearch">
        <JournalIcon name="search" />
        <input
          id="explore-input"
          ref="searchInput"
          v-model="search"
          type="search"
          :placeholder="t('search.placeholder')"
          :aria-label="t('journal.search.inputLabel')"
          v-on="searchEvents"
        />
        <button class="button button-dark" type="submit">
          {{ t('common.search') }}<JournalIcon name="arrow" />
        </button>
      </form>
    </header>
    <slot name="organize" />
    <NextCollection
      v-bind="collectionProps"
      :explore="!favorites"
      :eager-first-image="!favorites"
      show-type
      @change="changeFilter"
      @reset="resetFilters"
      @save="savePost"
      @open="$emit('open', $event)"
      @more="$emit('more')"
      @retry="$emit('retry')"
      @explore="$emit('explore')"
      @adjust="searchInput?.focus()"
    >
      <template v-if="$slots['empty']" #empty><slot name="empty" /></template>
      <template v-if="$slots['state']" #state><slot name="state" /></template>
    </NextCollection>
  </div>
</template>
<script setup lang="ts">
import { computed, inject, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import JournalIcon from '../JournalIcon.vue'
import NextCollection from './NextCollection.vue'
import { useBrowseFilterFocus } from '../useBrowseFilterFocus'
import { useBrowseSearch } from '../useBrowseSearch'
import { favoriteCardKey } from '../context'
import type { JournalPost } from '../models'
import type { JournalResourceState } from '../resourceState'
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
  layout?: string
  hasMore: boolean
  loading: boolean
  state?: JournalResourceState
  retry?: () => Promise<void>
  loadMore?: () => Promise<boolean>
}>()
const emit = defineEmits<{
  open: [post: JournalPost]
  change: [key: string, value: string]
  reset: []
  save: [post: JournalPost, event: MouseEvent]
  more: []
  retry: []
  explore: []
}>()
const { t } = useI18n({ useScope: 'global' })
const collectionProps = computed(() => ({
  posts: props.posts,
  allPosts: props.allPosts,
  savedPosts: props.savedPosts,
  favorites: props.favorites,
  query: props.query,
  platform: props.platform,
  sort: props.sort,
  contentType: props.contentType,
  collectionFilterKey: props.collectionFilterKey,
  layout: props.layout ?? 'grid',
  hasMore: props.hasMore,
  loading: props.loading,
  state: props.state ?? (props.loading ? 'loading' : 'ready'),
  ...(props.retry ? { retry: props.retry } : {}),
  ...(props.loadMore ? { loadMore: props.loadMore } : {}),
}))
const { search, searchInput, searchEvents, commitSearch } = useBrowseSearch(
  () => props.query,
  (value) => emit('change', 'q', value)
)
const rememberFilterFocus = useBrowseFilterFocus(
  () => [props.query, props.platform, props.contentType, props.sort, props.collectionFilterKey],
  searchInput
)
// JournalPage's favorite-card directive coordinates neighboring result focus.
const pageManagesSaveFocus = Boolean(inject(favoriteCardKey, null))
let saveFocus: { id: string; button: HTMLElement } | undefined
// Move focus before the removed record's preview begins its leave transition.
watch(
  () => props.posts.map((post) => post.id),
  (ids) => {
    if (!saveFocus) return
    const { id, button } = saveFocus
    if (button.ownerDocument.activeElement !== button) {
      saveFocus = undefined
      return
    }
    if (ids.includes(id)) return
    saveFocus = undefined
    if (searchInput.value?.isConnected) searchInput.value.focus()
  },
  { flush: 'pre' }
)
function savePost(post: JournalPost, event: MouseEvent) {
  const button = event.currentTarget
  saveFocus =
    !pageManagesSaveFocus &&
    button instanceof HTMLElement &&
    button.ownerDocument.activeElement === button
      ? { id: post.id, button }
      : undefined
  emit('save', post, event)
}
function resetFilters(event?: MouseEvent) {
  if (event) rememberFilterFocus(event)
  emit('reset')
}
function changeFilter(key: string, value: string, event?: MouseEvent) {
  if (event) rememberFilterFocus(event)
  emit('change', key, value)
}
</script>
