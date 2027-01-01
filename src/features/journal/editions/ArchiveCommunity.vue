<template>
  <div class="archive-page archive-community">
    <header class="archive-page-title" data-reveal>
      <div>
        <h1>{{ t('journal.nav.discussions') }}</h1>
      </div>
      <button class="button button-dark" @click="$emit('compose')">
        <JournalIcon name="plus" />{{ t('community.newDiscussion') }}
      </button>
    </header>
    <JournalCommunitySearch :query="query" @search="$emit('search', $event)" />
    <div class="archive-forum" :class="{ 'is-empty': !discussions.length }">
      <div class="forum-categories" role="group" :aria-label="t('journal.community.categories')">
        <button
          v-for="(label, i) in categories"
          :key="label"
          :class="{ active: category === label }"
          :aria-pressed="category === label"
          @click="$emit('category', label)"
        >
          <JournalIcon :name="icons[i] || 'messages'" /><span>{{
            journalCategoryLabel(label, t)
          }}</span
          ><JournalIcon name="chevron" />
        </button>
      </div>
      <section class="forum-threads" data-reveal data-community-results>
        <div class="panel-heading">
          <h2>
            {{
              category === '全部'
                ? t('journal.community.allDiscussions')
                : journalCategoryLabel(category, t)
            }}
          </h2>
          <span class="meta-count">{{
            !hasMore && (loading || error) ? '—' : discussions.length
          }}</span>
        </div>
        <div v-for="item in discussions" :key="item.id" class="idol-thread">
          <button
            class="forum-thread"
            :data-community-row="item.id"
            :class="{ selected: selected?.id === item.id }"
            :aria-pressed="selected?.id === item.id"
            @click="selectedId = item.id"
          >
            <div class="meta-line">
              <span>{{ journalCategoryLabel(item.category, t) }}</span><span v-if="item.pinned">{{
                t('community.pinned')
              }}</span
              ><time>{{ journalDateLabel(item.time, locale) }}</time>
            </div>
            <span class="thread-title">{{ item.title }}</span>
            <p>{{ item.text }}</p>
            <div>
              <span class="discussion-avatar" aria-hidden="true">{{ item.avatar }}</span><span>{{
                item.author
              }}</span
              ><small>{{ item.replies }} <JournalIcon name="messages" /></small>
            </div>
          </button>
          <button
            v-if="selected?.id === item.id"
            class="text-button idol-thread-open"
            :data-discussion="item.id"
          >
            {{ t('journal.community.readAndReply') }} <JournalIcon name="arrow-up-right" />
          </button>
        </div>
        <slot name="state" />
        <div v-if="!discussions.length && !hasMore && !loading && !error" class="empty-state">
          <JournalIcon name="messages" />
          <h3 tabindex="-1">
            {{ query ? t('search.noResults', { query }) : t('journal.states.noDiscussions') }}
          </h3>
        </div>
        <JournalCommunityPagination
          :key="paginationKey"
          :has-more="hasMore"
          :loading="loading"
          :error="error"
          :load-more="loadMore"
        />
      </section>
      <aside v-if="selected" class="forum-preview" :aria-label="t('journal.community.preview')">
        <Transition name="archive-preview" mode="out-in"
          ><article :key="selected.id">
            <div class="meta-line">
              <span>{{ journalCategoryLabel(selected.category, t) }}</span><time>{{
                journalDateLabel(selected.time, locale)
              }}</time>
            </div>
            <h2>{{ selected.title }}</h2>
            <div class="forum-author">
              <span class="discussion-avatar">{{ selected.avatar }}</span><span
                >{{ selected.author
                }}<small>{{
                  t('journal.community.replies', { count: selected.replies })
                }}</small></span
              >
            </div>
            <p>{{ selected.text }}</p>
            <button class="button button-dark" :data-discussion="selected.id">
              {{ t('journal.community.readAndReply') }} <JournalIcon name="arrow-up-right" />
            </button></article
        ></Transition>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { journalCategoryLabel } from '../controlLabels'
import { journalDateLabel } from '../localizedDate'
import JournalIcon from '../JournalIcon.vue'
import JournalCommunityPagination from '../JournalCommunityPagination.vue'
import JournalCommunitySearch from '../JournalCommunitySearch.vue'
import type { JournalDiscussion } from '../models'
const { locale, t } = useI18n({ useScope: 'global' })
const props = defineProps<{
  discussions: JournalDiscussion[]
  query: string
  paginationKey: number
  category: string
  loading: boolean
  error: string
  hasMore: boolean
  loadMore: () => Promise<ReadonlySet<string> | undefined>
}>()
defineEmits<{ category: [value: string]; search: [value: string]; compose: [] }>()
const categories = ['全部', '日常闲聊', '提问', '分享', '反馈'],
  icons = ['messages', 'users', 'file', 'image', 'flag']
const selectedId = ref('')
watch(
  () => props.discussions,
  (items) => {
    if (!items.some((item) => item.id === selectedId.value)) selectedId.value = items[0]?.id || ''
  },
  { immediate: true }
)
const selected = computed(() => props.discussions.find((item) => item.id === selectedId.value))
</script>
