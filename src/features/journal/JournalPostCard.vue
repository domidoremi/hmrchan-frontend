<template>
  <article v-favorite-card="post.id" class="post-card" :data-post="post.id">
    <button v-if="post.image" class="post-media" :data-open="post.id">
      <JournalImage
        :src="post.image"
        :original-src="post.originalImage"
        :alt="post.title"
        width="400"
        height="400"
        loading="lazy"
      />
      <span class="media-type"
        ><JournalIcon :name="post.type === '节目' ? 'headphones' : 'image'" />{{
          journalContentTypeLabel(post.type, t)
        }}</span
      >
    </button>
    <button v-else class="text-post" :data-open="post.id">
      <span aria-hidden="true">“</span>
      <p>
        <template v-for="(line, index) in textLines" :key="index"
          >{{ line }}<br v-if="index < textLines.length - 1"
        /></template>
      </p>
      <small>{{ post.author }}</small>
    </button>
    <button
      class="icon-button post-save"
      v-bind="saveButtonState(post.id)"
      :class="{ saved }"
      :aria-label="
        t(saved ? 'journal.actions.removeFavorite' : 'journal.actions.addFavorite', {
          title: post.title,
        })
      "
      :aria-pressed="saved"
      @click="$emit('save', post, $event)"
    >
      <JournalIcon name="bookmark" />
    </button>
    <div class="post-meta">
      <span class="platform"
        ><i class="platform-dot" :class="`platform-${post.platform}`" />{{
          journalSourceLabel(post.platform, platforms[post.platform] || post.platform, t)
        }}</span
      ><time>{{ journalPostTimeLabel(post, t, locale) }}</time>
    </div>
    <button v-if="post.image || distinctText" class="post-title" :data-open="post.id">
      {{ post.title }}
    </button>
    <p v-if="post.image && distinctText" class="post-excerpt">{{ post.text }}</p>
    <div class="post-bottom">
      <button
        v-if="post.author || post.authorId"
        class="post-author"
        :aria-label="post.author || t('search.type.author')"
        :data-author-id="post.authorId"
        :data-author-query="post.author"
      >
        <PublicAuthorAvatar :src="post.avatar" :author-id="post.authorId" :size="19" /><span>{{
          post.author || t('search.type.author')
        }}</span></button
      ><JournalFavoriteEditButton v-if="post.favoriteId" :post="post" /><span
        v-if="!post.editorial && post.likes !== null"
        class="post-likes"
        ><JournalIcon name="heart" />{{ post.likes }}</span
      >
    </div>
  </article>
</template>
<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed } from 'vue'
import PublicAuthorAvatar from '@/components/business/PublicAuthorAvatar.vue'
import JournalIcon from './JournalIcon.vue'
import JournalImage from './JournalImage.vue'
import JournalFavoriteEditButton from './JournalFavoriteEditButton.vue'
import { useFavoriteCard, useSaveButtonState } from './context'
import { journalContentTypeLabel, journalSourceLabel } from './controlLabels'
import { useJournalPostTime } from './useJournalPostTime'
import { platforms, type JournalPost } from './models'
const { locale, t } = useI18n({ useScope: 'global' })
const { timeLabel: journalPostTimeLabel } = useJournalPostTime()
const vFavoriteCard = useFavoriteCard()
const saveButtonState = useSaveButtonState()
const props = defineProps<{ post: JournalPost; saved: boolean }>()
const textLines = computed(() => (props.post.text || props.post.title).split('\n'))
const distinctText = computed(
  () => props.post.text.trim() && props.post.text.trim() !== props.post.title.trim()
)
defineEmits<{ save: [post: JournalPost, event: MouseEvent] }>()
</script>
