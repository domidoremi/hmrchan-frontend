<template>
  <div class="community-search">
    <form class="archive-searchbar next-searchbar" role="search" @submit.prevent="commitSearch">
      <JournalIcon name="search" />
      <input
        ref="searchInput"
        v-model="search"
        type="search"
        :placeholder="t('community.searchPlaceholder')"
        :aria-label="t('community.searchPlaceholder')"
        v-on="searchEvents"
      />
      <button class="button button-dark" type="submit">
        {{ t('common.search') }}<JournalIcon name="arrow" />
      </button>
    </form>
    <div v-if="query" class="next-filter-summary active-query-summary">
      <button
        class="chip"
        type="button"
        :aria-label="t('journal.filters.remove', { filter: summary })"
        @click="clear"
      >
        <span>{{ summary }}</span><JournalIcon name="x" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import JournalIcon from './JournalIcon.vue'
import { useBrowseSearch } from './useBrowseSearch'

const props = defineProps<{ query: string }>()
const emit = defineEmits<{ search: [value: string] }>()
const { t } = useI18n({ useScope: 'global' })
const summary = computed(() => t('journal.filters.querySummary', { query: props.query }))
const { search, searchInput, searchEvents, commitSearch } = useBrowseSearch(
  () => props.query,
  (value) => emit('search', value)
)

function clear() {
  searchInput.value?.focus()
  emit('search', '')
}
</script>

<style scoped>
.community-search {
  margin-block-end: 1.5rem;
}
.community-search .next-searchbar,
.community-search .next-filter-summary {
  margin-block: 0;
}
</style>
