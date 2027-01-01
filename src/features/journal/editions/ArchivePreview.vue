<template>
  <div class="archive-preview" :class="{ 'preview-spatial': spatial }">
    <div class="preview-edge" aria-hidden="true" />
    <div class="preview-edge second" aria-hidden="true" />
    <Transition
      name="archive-preview"
      mode="out-in"
      :css="fullMotion && !followingScroll"
      @enter="(element) => $emit('previewEnter', element)"
      ><article
        v-if="post"
        :key="followingScroll ? 'scroll' : post.id"
        v-favorite-card="post.id"
        class="preview-face post-card"
        :data-post="post.id"
      >
        <div class="preview-caption">
          <span>{{
            journalSourceLabel(post.platform, platforms[post.platform] || post.platform, t)
          }}</span>
        </div>
        <button
          ref="media"
          class="preview-media"
          :class="{ 'is-text': !post.image }"
          :data-tilt="spatial && post.image ? '' : undefined"
          :data-open="post.id"
          :aria-label="post.image ? post.title : undefined"
        >
          <JournalImage
            v-if="post.image"
            :src="post.image"
            :original-src="post.originalImage"
            :alt="post.title"
            width="600"
            height="680"
            loading="eager"
            fetchpriority="high"
            fit="contain"
          /><span v-else>{{ post.text || post.title }}</span>
        </button>
        <div class="preview-copy">
          <div class="meta-line">
            <button
              v-if="post.author || post.authorId"
              class="preview-author"
              :data-author-id="post.authorId"
              :data-author-query="post.author"
              :aria-label="post.author || t('search.type.author')"
            >
              <PublicAuthorAvatar :src="post.avatar" :author-id="post.authorId" :size="24" />
              <span>{{ post.author || t('search.type.author') }}</span></button
            ><time>{{ journalPostTimeLabel(post, t, locale) }}</time>
          </div>
          <h2 v-if="post.image || post.text.trim() !== post.title.trim()">
            <button :data-open="post.id">{{ post.title }}</button>
          </h2>
          <p v-if="post.image && post.text.trim() && post.text.trim() !== post.title.trim()">
            {{ post.text }}
          </p>
          <div v-if="post.tags.length" class="preview-tags">
            <button v-for="tag in post.tags.slice(0, 4)" :key="tag" :data-search-term="tag">
              # {{ tag }}
            </button>
          </div>
          <div class="preview-actions">
            <button class="button button-dark" :data-open="post.id">
              {{ t('journal.actions.open') }} <JournalIcon name="arrow-up-right" /></button
            ><button
              class="button button-outline"
              v-bind="saveButtonState(post.id)"
              :aria-pressed="saved"
              :aria-label="
                t(saved ? 'journal.actions.removeFavorite' : 'journal.actions.addFavorite', {
                  title: post.title,
                })
              "
              @click="$emit('save', post, $event)"
            >
              <JournalIcon name="bookmark" />{{
                t(saved ? 'journal.actions.saved' : 'post.favorite')
              }}
            </button>
            <JournalFavoriteEditButton v-if="post.favoriteId" :post="post" />
            <span v-if="post.likes !== null"><JournalIcon name="heart" />{{ post.likes }}</span>
          </div>
        </div>
      </article>
    </Transition>
    <template v-if="!post">
      <div
        v-if="state === 'loading' || state === 'idle'"
        class="archive-loading-preview"
        aria-hidden="true"
      >
        <span>{{ t('journal.selection.preview') }}</span>
        <div><i /><i /><i /></div>
        <small>· · ·</small>
      </div>
      <div v-else class="preview-empty">
        <JournalIcon name="image" /><span>{{
          t(state === 'error' ? 'journal.selection.unavailable' : 'journal.selection.empty')
        }}</span>
      </div>
    </template>
  </div>
</template>
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import PublicAuthorAvatar from '@/components/business/PublicAuthorAvatar.vue'
import JournalIcon from '../JournalIcon.vue'
import JournalImage from '../JournalImage.vue'
import JournalFavoriteEditButton from '../JournalFavoriteEditButton.vue'
import { useFavoriteCard, useSaveButtonState } from '../context'
import { journalSourceLabel } from '../controlLabels'
import { useJournalPostTime } from '../useJournalPostTime'
import { platforms, type JournalPost } from '../models'
import type { JournalResourceState } from '../resourceState'
const { locale, t } = useI18n({ useScope: 'global' })
const { timeLabel: journalPostTimeLabel } = useJournalPostTime()
const vFavoriteCard = useFavoriteCard()
const saveButtonState = useSaveButtonState()
const props = defineProps<{
  post?: JournalPost | undefined
  saved: boolean
  spatial?: boolean
  followingScroll?: boolean
  state?: JournalResourceState
}>()
defineEmits<{ save: [post: JournalPost, event: MouseEvent]; previewEnter: [element: Element] }>()

const media = useTemplateRef<HTMLButtonElement>('media')
const fullMotion = ref(document.body.dataset['motion'] === 'full')
function syncMotion() {
  fullMotion.value = document.body.dataset['motion'] === 'full'
}
onMounted(() => document.addEventListener('journalmotionchange', syncMotion))
let fade: Animation | undefined
watch(
  () => props.post?.id,
  () => {
    fade?.cancel()
    if (props.followingScroll && document.body.dataset['motion'] === 'full')
      fade = media.value?.animate?.([{ opacity: 0.65 }, { opacity: 1 }], 180)
  },
  { flush: 'post' }
)
onBeforeUnmount(() => {
  fade?.cancel()
  document.removeEventListener('journalmotionchange', syncMotion)
})
</script>
