<template>
  <div class="profile-summary">
    <PublicAuthorAvatar :src="view.avatar" :size="85" loading="eager" />
    <h2 id="dialog-title" tabindex="-1">{{ view.name || t('search.type.author') }}</h2>
    <p v-if="view.count !== null" class="author-post-count">
      {{ t('author.postCount', { count: view.count }) }}
    </p>
    <a
      v-if="isUuidV7String(view.id)"
      class="button button-dark"
      :href="'/author/' + view.id"
      tabindex="0"
    >
      <span class="author-profile-label">{{ t('nav.authorDetail') }}</span>
      <JournalIcon name="arrow-up-right" />
    </a>
    <JournalResourceState
      v-if="view.profile !== 'idle'"
      :state="view.profile"
      :label="t('journal.authorPreview.profile')"
      :empty="!view.id"
      :empty-message="t('journal.authorPreview.noMatch')"
      result-selector="#dialog-title"
      @retry="emit('retry', 'profile')"
    />
  </div>
  <div v-if="view.recent !== 'idle' || view.items.length" ref="results" class="search-results">
    <h3 class="author-posts-title" tabindex="-1">
      {{
        t(
          view.recent !== 'ready' && view.items.length
            ? 'journal.authorPreview.cached'
            : 'journal.authorPreview.recent'
        )
      }}
    </h3>
    <JournalResourceState
      v-if="view.recent !== 'idle'"
      :state="view.recent"
      :label="t('journal.authorPreview.recent')"
      :empty="!view.items.length"
      :empty-message="t('journal.states.noPosts')"
      result-selector="[data-dialog-post]"
      @retry="emit('retry', 'recent')"
    />
    <button
      v-for="post in view.items"
      :key="post.id"
      type="button"
      class="search-result"
      :data-dialog-post="post.id"
    >
      <img v-if="post.image" :src="post.image" alt="" width="44" height="50" />
      <JournalIcon v-else name="file" />
      <span>
        {{ post.title }}
        <small>
          <span class="dialog-post-time" :data-post-time="post.id">{{
            timeLabel(post, t, locale)
          }}</span>
        </small>
      </span>
      <JournalIcon name="chevron" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { provide, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import PublicAuthorAvatar from '@/components/business/PublicAuthorAvatar.vue'
import { isUuidV7String } from '@/types/publicId'
import { journalKey } from './context'
import JournalIcon from './JournalIcon.vue'
import JournalResourceState from './JournalResourceState.vue'
import type { JournalRuntime } from './runtime'
import type { AuthorPreview } from './useJournalAuthor'
import { useJournalPostTime } from './useJournalPostTime'

const props = defineProps<{ view: AuthorPreview; runtime: JournalRuntime }>()
const emit = defineEmits<{ retry: [part: 'profile' | 'recent'] }>()
provide(journalKey, shallowRef(props.runtime))
const { t, locale } = useI18n({ useScope: 'global' })
const { timeLabel } = useJournalPostTime()
const results = useTemplateRef('results')

// Keyed rows retain focus unless the refreshed list no longer contains the cached post.
watch(
  () => props.view.items,
  (items) => {
    const focused = results.value?.querySelector<HTMLElement>('[data-dialog-post]:focus')
    if (focused && !items.some((post) => post.id === focused.dataset['dialogPost']))
      results.value?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true })
  }
)
</script>
