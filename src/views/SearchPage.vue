<template>
  <div class="search-page">
    <div class="container">
      <PageHeroShell class="search-header search-hero">
        <template #heading>
          <div class="page-hero-shell__title-row search-header-top">
            <ControlButton
              class="back-btn"
              size="square"
              icon-only
              :aria-label="$t('common.back')"
              @click="goBack"
            >
              <template #start>
                <AnimatedIcon name="explore" :fallback-icon="ArrowLeft" size="md" />
              </template>
            </ControlButton>
            <h1 class="page-hero-shell__title search-title">{{ $t('search.title') }}</h1>
          </div>
          <p class="page-hero-shell__subtitle">{{ $t('search.subtitle') }}</p>
        </template>

        <SearchBar class="search-bar-main" :account-history="accountHistoryTerms" />
      </PageHeroShell>

      <div v-if="query" class="search-content">
        <PageToolbar tag="section" class="search-overview">
          <div class="search-meta">
            <p class="search-query-info">
              {{ $t('search.resultsFor') }} <strong>"{{ query }}"</strong>
            </p>
          </div>

          <div class="search-filters">
            <ControlGroup class="filter-tabs">
              <ControlButton
                v-for="tab in tabs"
                :key="tab.id"
                class="filter-tab"
                :pressed="activeTab === tab.id"
                @click="activeTab = tab.id"
              >
                <template #start>
                  <AnimatedIcon
                    :name="tab.id === 'posts' ? 'search' : 'user'"
                    :fallback-icon="tab.icon"
                    size="sm"
                    :active="activeTab === tab.id"
                  />
                </template>
                {{ tab.label }}
                <template #end>
                  <span
                    v-if="tab.id === 'posts' && total > 0"
                    class="tab-count page-control-count"
                    >{{ total }}</span
                  >
                  <span
                    v-else-if="tab.id === 'authors' && authorTotal > 0"
                    class="tab-count page-control-count"
                    >{{ authorTotal }}</span
                  >
                </template>
              </ControlButton>
            </ControlGroup>
            <ControlButton class="search-reset" size="compact" @click="resetResults">
              {{ $t('search.clearConditions') }}
            </ControlButton>
          </div>
        </PageToolbar>

        <section
          ref="searchResults"
          class="search-results"
          tabindex="-1"
          :aria-label="activeTab === 'posts' ? t('search.tab.posts') : t('search.tab.authors')"
          :aria-busy="activeTab === 'posts' ? isLoading : isLoadingAuthors"
        >
          <div
            v-if="activeTab === 'posts' && isLoading && results.length === 0"
            class="results-loading"
          >
            <PostCardSkeleton v-for="i in 6" :key="i" />
          </div>

          <template v-else-if="activeTab === 'posts'">
            <StateIndicator
              v-if="error"
              variant="error"
              :description="error"
              @action="retryInSection(searchResults, search)"
            />

            <StateIndicator
              v-if="!error && results.length === 0 && !hasMore"
              tabindex="-1"
              variant="empty"
              :description="$t('search.noResults', { query })"
            />

            <template v-if="results.length > 0">
              <div class="posts-masonry">
                <div
                  v-for="(post, index) in results"
                  :key="post.id"
                  v-memo="[post, index === 0]"
                  class="posts-masonry__item"
                >
                  <PostCard :post="post" :priority="index === 0" @click="goToPost" />
                </div>
              </div>
            </template>

            <LoadMoreSection
              v-if="!isLoading && !error && (results.length > 0 || hasMore)"
              :count="results.length"
              :has-more="hasMore"
              :loading="isLoadingMore"
              :error-message="paginationFailed ? t('journal.browse.moreRetryHint') : null"
              preserve-button-focus
              :tabindex="hasMore ? undefined : -1"
              @load-more="loadMoreManually"
            />

            <div
              v-if="!error && mayHaveMoreResults && results.length > 0"
              class="login-hint empty-surface"
            >
              <AnimatedIcon name="user" :fallback-icon="LogIn" size="md" class="login-hint-icon" />
              <div class="login-hint-content">
                <p class="login-hint-text">{{ $t('search.loginForMore') }}</p>
                <ControlButton class="login-hint-btn" @click="goToLogin">
                  {{ $t('nav.login') }}
                </ControlButton>
              </div>
            </div>
          </template>

          <template v-else-if="activeTab === 'authors'">
            <div v-if="isLoadingAuthors && authors.length === 0" class="results-loading">
              <div v-for="i in 4" :key="i" class="author-skeleton empty-surface">
                <Skeleton variant="avatar" width="56px" height="56px" />
                <div class="skeleton-content">
                  <Skeleton width="60%" height="18px" />
                  <Skeleton width="40%" height="14px" />
                </div>
              </div>
            </div>

            <StateIndicator
              v-else-if="authorError"
              variant="error"
              :description="authorError"
              @action="retryInSection(searchResults, searchAuthors)"
            />

            <StateIndicator
              v-if="!isLoadingAuthors && !authorError && authors.length === 0 && !hasMoreAuthors"
              tabindex="-1"
              variant="empty"
              :description="$t('search.noAuthors', { query })"
            />

            <div v-if="authors.length > 0" class="authors-grid">
              <AuthorCard
                v-for="author in authors"
                :key="author.id"
                v-memo="getAuthorMemo(author)"
                compact
                :author="author"
                @click="goToAuthor"
              />
            </div>

            <LoadMoreSection
              v-if="!isLoadingAuthors && !authorError && (authors.length > 0 || hasMoreAuthors)"
              :count="authors.length"
              :has-more="hasMoreAuthors"
              :loading="isLoadingMoreAuthors"
              :error-message="authorsPaginationFailed ? t('journal.browse.moreRetryHint') : null"
              preserve-button-focus
              :tabindex="hasMoreAuthors ? undefined : -1"
              @load-more="loadMoreAuthorsManually"
            />
          </template>
        </section>
      </div>

      <div v-else class="search-empty">
        <section
          v-if="isAuthenticated"
          ref="historySection"
          tabindex="-1"
          :aria-label="t('search.history')"
          :aria-busy="isHistoryLoading || isHistoryMutating"
          class="search-history-section empty-surface content-auto-xl"
        >
          <div class="search-history-header">
            <div>
              <h2 class="search-history-title">{{ $t('search.history') }}</h2>
              <p class="search-history-hint">{{ $t('search.historyHint') }}</p>
            </div>

            <div class="search-history-actions">
              <ControlButton
                class="search-history-action"
                size="compact"
                :disabled="isHistoryLoading || isStatsLoading || isHistoryMutating"
                @click="fetchSearchInsights"
              >
                <template #start>
                  <AnimatedIcon name="loading" :fallback-icon="RotateCcw" size="sm" />
                </template>
                {{ $t('common.refresh') }}
              </ControlButton>
              <ControlButton
                v-if="searchHistory.length > 0"
                class="search-history-action"
                size="compact"
                :disabled="isHistoryMutating"
                @click="clearSearchHistory"
              >
                <template #start>
                  <AnimatedIcon name="sparkle" :fallback-icon="Trash2" size="sm" />
                </template>
                {{ $t('search.clearHistory') }}
              </ControlButton>
            </div>
          </div>

          <div class="search-history-layout">
            <section class="search-history-panel page-list-card" :aria-busy="isHistoryLoading">
              <div class="search-history-panel__header">
                <AnimatedIcon name="explore" :fallback-icon="History" size="sm" />
                <h3>{{ $t('search.recentSearches') }}</h3>
              </div>

              <StateIndicator
                v-if="historyError"
                variant="error"
                :description="historyError"
                :action-label="
                  $t('journal.states.retryNamed', { label: $t('search.recentSearches') })
                "
                @action="retryInSection(historySection, fetchSearchHistory)"
              />

              <div
                v-if="isHistoryLoading && !searchHistory.length"
                class="search-history-list search-history-list--loading"
              >
                <div
                  v-for="item in 4"
                  :key="`history-skeleton-${item}`"
                  class="search-history-item search-history-item--skeleton"
                >
                  <Skeleton width="50%" height="14px" />
                  <Skeleton width="25%" height="12px" />
                </div>
              </div>

              <StateIndicator
                v-else-if="!historyError && !searchHistory.length"
                variant="empty"
                :description="$t('search.historyEmpty')"
              />

              <div v-else-if="searchHistory.length" class="search-history-list">
                <article v-for="item in historyRows" :key="item.id" class="search-history-item">
                  <button
                    type="button"
                    class="search-history-item__main"
                    @click="runSearch(item.query, item.tab)"
                  >
                    <span class="search-history-item__query">{{ item.query }}</span>
                    <span class="search-history-item__meta">
                      <template v-if="item.typeLabel">{{ item.typeLabel }} · </template>
                      {{ formatHistoryTime(item.created_at) }}
                    </span>
                  </button>
                  <button
                    type="button"
                    class="search-history-item__delete"
                    :disabled="isHistoryMutating"
                    :aria-label="item.deleteLabel"
                    :title="$t('search.deleteHistoryItem')"
                    @click="deleteSearchHistoryItem(item.id)"
                  >
                    <AnimatedIcon name="sparkle" :fallback-icon="Trash2" size="sm" />
                  </button>
                </article>
              </div>
            </section>

            <section class="search-history-panel page-list-card" :aria-busy="isStatsLoading">
              <div class="search-history-panel__header">
                <AnimatedIcon name="sparkle" :fallback-icon="BarChart3" size="sm" />
                <h3>{{ $t('search.searchStats') }}</h3>
              </div>

              <StateIndicator
                v-if="statsError"
                variant="error"
                :description="statsError"
                :action-label="$t('journal.states.retryNamed', { label: $t('search.searchStats') })"
                @action="retryInSection(historySection, fetchSearchStats)"
              />
              <Skeleton v-if="isStatsLoading && !searchStats" width="100%" height="80px" />
              <div v-if="searchStats" class="search-history-stats">
                <article class="search-history-stat page-list-card">
                  <span class="search-history-stat__value">
                    {{ searchStats.search_history_count ?? '—' }}
                  </span>
                  <span class="search-history-stat__label">
                    {{ $t('search.searchHistoryCount') }}
                  </span>
                </article>
                <article class="search-history-stat page-list-card">
                  <span class="search-history-stat__value">
                    {{ searchStats.browsing_history_count ?? '—' }}
                  </span>
                  <span class="search-history-stat__label">
                    {{ $t('search.browsingHistoryCount') }}
                  </span>
                </article>
              </div>

              <div v-if="searchStats" class="search-history-trending">
                <h4>{{ $t('search.topSearches') }}</h4>
                <div v-if="topSearchQueries.length" class="search-history-tags">
                  <ControlButton
                    v-for="item in topSearchQueries"
                    :key="item.query"
                    class="search-history-tag"
                    size="compact"
                    @click="runSearch(item.query, item.tab)"
                  >
                    #{{ item.query }}
                    <template v-if="item.tab"> · {{ $t(`search.tab.${item.tab}`) }}</template>
                    <template #end>
                      <span v-if="item.count" class="search-history-tag__count">{{
                        item.count
                      }}</span>
                    </template>
                  </ControlButton>
                </div>
                <p v-else-if="!isStatsLoading" class="search-history-empty-copy">
                  {{ $t('search.topSearchesEmpty') }}
                </p>
              </div>
            </section>
          </div>
        </section>

        <section
          ref="discoverSection"
          class="discover-section content-auto-lg"
          tabindex="-1"
          :aria-label="t('search.discoverTitle')"
          :aria-busy="isDiscoverLoading"
        >
          <div class="discover-header">
            <div>
              <h2 class="discover-title">{{ $t('search.discoverTitle') }}</h2>
              <p
                v-if="discoverError && discoverPosts.length"
                class="discover-subtitle"
                role="status"
              >
                {{ $t('common.loadingFailed') }}
              </p>
            </div>
            <ControlButton
              class="discover-refresh"
              :disabled="isDiscoverLoading"
              @click="fetchDiscoverPosts()"
            >
              <template #start>
                <AnimatedIcon name="loading" :fallback-icon="RotateCcw" size="sm" />
              </template>
              <span>{{ $t('common.refresh') }}</span>
            </ControlButton>
          </div>

          <div v-if="isDiscoverLoading && !discoverPosts.length" class="results-loading">
            <PostCardSkeleton v-for="i in 6" :key="`discover-skeleton-${i}`" />
          </div>

          <StateIndicator
            v-else-if="discoverError && !discoverPosts.length"
            variant="error"
            :description="discoverError"
            @action="retryInSection(discoverSection, fetchDiscoverPosts)"
          />

          <StateIndicator v-else-if="discoverPosts.length === 0" variant="empty" />

          <div v-else class="posts-masonry discover-masonry">
            <PostCard
              v-for="(post, index) in discoverPosts"
              :key="post.id"
              v-memo="getPostMemo(post)"
              :post="post"
              :priority="index === 0"
              @click="goToPost"
            />
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'SearchPage' })

import { computed, markRaw, nextTick, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  FileText,
  User,
  LogIn,
  ArrowLeft,
  RotateCcw,
  History,
  BarChart3,
  Trash2,
} from '@lucide/vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import AuthorCard from '@/components/business/AuthorCard.vue'
import SearchBar from '@/components/business/SearchBar.vue'
import { ControlButton, ControlGroup, PageHeroShell, PageToolbar } from '@/components/appearance'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import PostCard from '@/components/business/PostCard.vue'
import PostCardSkeleton from '@/components/business/PostCardSkeleton.vue'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { useSearchPageState } from './search/useSearchPageState'
import { historyTab } from './search/searchPageModel'

const { t } = useI18n()
const {
  query,
  activeTab,
  isAuthenticated,
  results,
  discoverPosts,
  authors,
  searchHistory,
  accountHistoryTerms,
  searchStats,
  total,
  authorTotal,
  isLoading,
  isLoadingMore,
  isLoadingAuthors,
  isLoadingMoreAuthors,
  isDiscoverLoading,
  isHistoryLoading,
  isStatsLoading,
  isHistoryMutating,
  error,
  authorError,
  paginationFailed,
  authorsPaginationFailed,
  discoverError,
  historyError,
  statsError,
  hasMore,
  hasMoreAuthors,
  topSearchQueries,
  mayHaveMoreResults,
  goBack,
  fetchDiscoverPosts,
  search,
  searchAuthors,
  loadMoreManually,
  loadMoreAuthorsManually,
  goToPost,
  goToAuthor,
  goToLogin,
  formatHistoryTime,
  runSearch,
  resetSearch,
  fetchSearchInsights,
  fetchSearchHistory,
  fetchSearchStats,
  deleteSearchHistoryItem,
  clearSearchHistory,
  getPostMemo,
  getAuthorMemo,
} = useSearchPageState()

const historyRows = computed(() =>
  searchHistory.value.map((item) => {
    const tab = historyTab(item)
    const typeLabel = tab ? t(`search.tab.${tab}`) : ''
    const label = typeLabel ? item.query + ' · ' + typeLabel : item.query
    return { ...item, tab, typeLabel, deleteLabel: t('search.deleteHistoryItem') + ' ' + label }
  })
)

const searchResults = useTemplateRef<HTMLElement>('searchResults')
const historySection = useTemplateRef<HTMLElement>('historySection')
const discoverSection = useTemplateRef<HTMLElement>('discoverSection')

async function resetResults(event: MouseEvent) {
  const hadFocus = event.currentTarget === document.activeElement
  await resetSearch()
  await nextTick()
  if (!hadFocus || query.value || document.activeElement !== document.body) return
  const section = historySection.value ?? discoverSection.value
  section?.focus({ preventScroll: true })
}

const resultCount = computed(() =>
  activeTab.value === 'posts' ? results.value.length : authors.value.length
)
const moreAvailable = computed(() =>
  activeTab.value === 'posts' ? hasMore.value : hasMoreAuthors.value
)

// Check focus before Vue removes the last page's button, then focus the newly rendered result.
watch(
  [activeTab, query, resultCount, moreAvailable],
  async ([tab, term, count, more], [oldTab, oldTerm, previous, hadMore]) => {
    if (tab !== oldTab || term !== oldTerm || !hadMore || count < previous) return
    if (tab === 'posts' ? isLoading.value : isLoadingAuthors.value) return
    const region = searchResults.value
    const focusedButton = region?.querySelector('.load-more-btn:focus')
    if (!region || !focusedButton) return

    await nextTick()
    if (
      !region.isConnected ||
      (document.activeElement !== focusedButton && document.activeElement !== document.body)
    )
      return
    if (count > previous) {
      const grid = region.querySelector(tab === 'posts' ? '.posts-masonry' : '.authors-grid')
      const item = grid?.children.item(previous)
      const button = item instanceof HTMLButtonElement ? item : item?.querySelector('button')
      button?.focus()
    } else if (!more) {
      const finalMessage = region.querySelector<HTMLElement>(':scope > [tabindex="-1"]')
      ;(finalMessage ?? region).focus({ preventScroll: true })
    }
  }
)

watch(isHistoryMutating, (busy) => {
  const section = historySection.value
  if (
    busy &&
    section?.querySelector('.search-history-item__delete:focus, .search-history-action:focus')
  ) {
    section.focus({ preventScroll: true })
  }
})

function retryInSection(region: HTMLElement | null, retry: () => Promise<void>) {
  if (region?.querySelector('.state-indicator--error button:focus')) {
    region.focus({ preventScroll: true })
  }
  return retry()
}

const tabIcons = {
  posts: markRaw(FileText),
  authors: markRaw(User),
} as const

const tabs = computed(() => [
  { id: 'posts' as const, label: t('search.tab.posts'), icon: tabIcons.posts },
  { id: 'authors' as const, label: t('search.tab.authors'), icon: tabIcons.authors },
])
</script>

<style>
@import '@/styles/page-systems/search-page-view.css' layer(page-systems);
</style>
