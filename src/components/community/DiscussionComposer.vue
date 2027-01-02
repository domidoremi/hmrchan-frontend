<template>
  <template v-if="journal">
    <div class="compose-heading">
      <span class="eyebrow">{{ t('nav.community') }}</span>
      <h2 id="dialog-title">{{ t('community.newDiscussion') }}</h2>
    </div>
    <form
      id="discussion-form"
      class="form-stack"
      v-on="compositionEvents"
      @keydown.enter="preventRepeatedEnter"
      @submit.prevent="handleSubmit"
    >
      <label class="field compose-title"
        ><span
          >{{ t('community.discussionTitle') }}
          <small v-if="titleTooLong">{{ title.length }} / {{ TITLE_MAX }}</small></span
        ><input
          :key="titleInput.key.value"
          ref="journalTitle"
          :value="titleInput.read()"
          v-on="titleInput.events.value"
          class="composer-title-input"
          name="title"
          :placeholder="t('community.discussionTitle')"
          :minlength="TITLE_MIN"
          :maxlength="TITLE_MAX"
          :aria-invalid="titleTooLong || undefined"
          required
          autofocus
      /></label>
      <label class="field compose-category"
        ><span>{{ t('journal.community.categories') }}</span
        ><select v-model="category" name="category">
          <option v-for="item in categories" :key="item.value" :value="item.value">
            {{ item.label }}
          </option>
        </select></label
      >
      <label class="field compose-body"
        ><span>{{ t('journal.community.bodyLabel') }}</span
        ><textarea
          :key="bodyInput.key.value"
          ref="journalBody"
          :value="bodyInput.read()"
          v-on="bodyInput.events.value"
          class="composer-textarea"
          name="body"
          :placeholder="t('community.discussionPlaceholder')"
          :minlength="CONTENT_MIN"
          :maxlength="CONTENT_MAX"
          :aria-invalid="contentTooLong || undefined"
          required
        />
      </label>
      <div class="draft-meta">
        <span class="draft-status" role="status">{{
          draft.status.value === 'saved'
            ? t('spatial.draftSaved')
            : draft.status.value === 'failed'
              ? t('spatial.draftFailed')
              : ''
        }}</span><span class="draft-length">{{ content.length }} / {{ CONTENT_MAX }}</span>
      </div>
      <DiscussionReferencePicker
        :key="titleInput.key.value"
        v-model="selectedPosts"
        v-model:open="pickingReference"
        :disabled="isSubmitting"
      />
      <div class="compose-footer">
        <button
          type="button"
          class="text-button"
          :data-draft-clear="canUndo ? undefined : ''"
          :data-draft-undo="canUndo ? '' : undefined"
          :disabled="isSubmitting"
          @click="toggleDraft"
        >
          {{ t(canUndo ? 'spatial.undo' : 'spatial.clearDraft') }}</button><button
          class="button button-dark"
          type="submit"
          :disabled="!canSubmit || isSubmitting"
        >
          {{ t(isSubmitting ? 'common.loading' : 'community.publish') }}
          <span aria-hidden="true">↗</span>
        </button>
      </div>
    </form>
  </template>
  <div v-else class="discussion-composer surface-paper-sketch analog-dot-grid">
    <header class="composer-header">
      <div class="composer-header__copy">
        <p class="composer-kicker">{{ $t('nav.community') }}</p>
        <h3 class="composer-title">{{ $t('community.newDiscussion') }}</h3>
        <p class="composer-subtitle">{{ $t('community.subtitle') }}</p>
      </div>
      <span class="paper-chip">{{
        categories.find((item) => item.value === category)?.label
      }}</span>
    </header>

    <div class="draft-strip" aria-live="polite">
      <span>{{
        draft.status.value === 'saved'
          ? t('spatial.draftSaved')
          : draft.status.value === 'failed'
            ? t('spatial.draftFailed')
            : ''
      }}</span>
      <button
        v-if="draft.hasDraft.value || canUndo"
        type="button"
        :disabled="isSubmitting"
        @keydown.enter="preventRepeatedEnter"
        @click="toggleDraft"
      >
        {{ t(canUndo ? 'spatial.undo' : 'spatial.clearDraft') }}
      </button>
    </div>
    <div class="composer-body" v-on="compositionEvents">
      <Input
        v-model="title"
        type="text"
        class="composer-title-input"
        :placeholder="$t('community.discussionTitle')"
        :minlength="TITLE_MIN"
        :maxlength="TITLE_MAX"
        :aria-invalid="titleTooLong || undefined"
      />
      <small v-if="titleTooLong" role="alert">{{ title.length }} / {{ TITLE_MAX }}</small>

      <div class="category-selector">
        <button
          v-for="cat in categories"
          :key="cat.value"
          type="button"
          class="category-btn"
          :class="{ active: category === cat.value }"
          :aria-pressed="category === cat.value"
          @click="category = cat.value"
        >
          {{ cat.label }}
        </button>
      </div>

      <PlainTextToolbar @action="handleToolbarAction" />

      <Textarea
        ref="textareaRef"
        v-model="content"
        class="composer-textarea"
        :placeholder="$t('community.discussionPlaceholder')"
        :minlength="CONTENT_MIN"
        :maxlength="CONTENT_MAX"
        :aria-invalid="contentTooLong || undefined"
        rows="4"
        @update:modelValue="handleInput"
        @compositionstart="closeMentions"
        @selectionchange="checkMentionSelection"
        @keydown="handleKeydown"
      />
      <small v-if="contentTooLong" role="alert">{{ content.length }} / {{ CONTENT_MAX }}</small>

      <div v-if="mention" class="mentions-dropdown surface-paper-sketch">
        <div v-if="isSearching" class="mentions-loading">
          <span class="spinner spinner-sm" />
        </div>
        <div
          v-for="(post, index) in searchResults"
          :key="post.id"
          class="mention-item"
          :class="{ active: index === selectedIndex }"
          role="button"
          tabindex="0"
          @click="selectMention(post)"
          @keydown.enter.prevent="selectMention(post)"
          @keydown.space.prevent="selectMention(post)"
        >
          <ThumbnailImage
            v-if="post.thumbnail_url"
            :src="post.thumbnail_url"
            :alt="post.title"
            class="mention-thumb"
            size="small"
            loading="lazy"
          />
          <div class="mention-info">
            <span class="mention-title">{{ post.title }}</span>
            <span v-if="post.author_name" class="mention-author">{{ post.author_name }}</span>
          </div>
        </div>
        <div v-if="!isSearching && searchResults.length === 0" class="mentions-empty">
          {{ $t('common.noResults') }}
        </div>
      </div>

      <div v-if="selectedPosts.length > 0" class="selected-posts">
        <div v-for="post in selectedPosts" :key="post.id" class="selected-post-tag">
          <span>@{{ post.title }}</span>
          <button
            type="button"
            class="remove-tag"
            :aria-label="$t('common.remove')"
            @click="removePost(post.id)"
          >
            ×
          </button>
        </div>
      </div>

      <div class="tags-input">
        <Input
          v-model="tagInput"
          type="text"
          class="tag-input"
          :placeholder="$t('community.addTags')"
          :aria-describedby="tagHintId"
          :aria-invalid="tagLimitExceeded || undefined"
          @keydown="handleTagKeydown"
        />
        <div v-if="tags.length > 0" class="tags-list">
          <span v-for="tag in tags" :key="tag" class="tag-badge">
            #{{ tag }}
            <button
              type="button"
              class="remove-tag"
              :aria-label="$t('common.remove')"
              @click="removeTag(tag)"
            >
              ×
            </button>
          </span>
        </div>
      </div>
    </div>

    <div class="composer-footer">
      <div class="composer-hints">
        <span class="paper-chip">{{ $t('community.mentionHint') }}</span>
        <span :id="tagHintId" class="paper-chip">{{ $t('community.tagHint') }}</span>
      </div>
      <Button :disabled="!canSubmit || isSubmitting" @click="handleSubmit">
        <span v-if="isSubmitting" class="spinner spinner-sm" />
        {{ $t('community.publish') }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  shallowRef,
  computed,
  watch,
  onMounted,
  onBeforeUnmount,
  useId,
  useTemplateRef,
  nextTick,
  type Ref,
} from 'vue'
import { defaultWindow, useEventListener } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import {
  discussionService,
  searchService,
  type PostReference,
  type Discussion,
  type CreateDiscussionRequest,
} from '@/api'
import { useToastStore, useAuthStore } from '@/stores'
import { useDiscussionDraft } from '@/composables/useDiscussionDraft'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { useUpdateBlocker } from '@/utils/app-update/updateBlockers'
import { debounce } from '@/utils/performance'
import { applyPlainTextSnippet, type PlainTextToolAction } from '@/utils/plainTextTools'
import { createTextComposition } from '@/utils/textComposition'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
} from '@/services/authSessionScope'
import { matchesPublicId } from '@/types/publicId'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Textarea from '@/components/ui/Textarea.vue'
import ThumbnailImage from '@/components/ui/ThumbnailImage.vue'
import PlainTextToolbar from '@/components/thread/PlainTextToolbar.vue'
import DiscussionReferencePicker from './DiscussionReferencePicker.vue'

const props = defineProps<{ journal?: boolean }>()
const journalTitle = useTemplateRef<HTMLInputElement>('journalTitle')
const journalBody = useTemplateRef<HTMLTextAreaElement>('journalBody')
onMounted(() => {
  if (props.journal) journalTitle.value?.focus({ preventScroll: true })
})
const emit = defineEmits<{
  created: [discussion: Discussion, action?: 'keep-editing']
}>()

const { t } = useI18n()
const toastStore = useToastStore()

const textareaRef = useTemplateRef<{ el: HTMLTextAreaElement | null }>('textareaRef')
const content = ref('')
const tagHintId = useId()
const tagInput = ref('')
const tags = ref<string[]>([])
const selectedPosts = ref<PostReference[]>([])
const pickingReference = ref(false)
const title = ref('')
const category = ref<'general' | 'question' | 'sharing' | 'feedback'>('general')

const authStore = useAuthStore()
const genericComposing = ref(false)
function journalInput(
  field: Ref<string>,
  editor: Readonly<Ref<HTMLInputElement | HTMLTextAreaElement | null>>
) {
  const key = ref(0)
  const composing = ref(false)
  let session: ReturnType<typeof captureAuthSessionSnapshot> | undefined
  let owner = authStore.user?.id
  const isCurrent = () =>
    owner === authStore.user?.id && session !== undefined && isAuthSessionSnapshotCurrent(session)
  function invalidate() {
    owner = authStore.user?.id
    composing.value = false
    key.value++
  }
  const events = computed(() => {
    const generation = key.value
    const composition = createTextComposition(
      () => {
        session = captureAuthSessionSnapshot()
        composing.value = true
      },
      (value) => {
        composing.value = false
        field.value = value
      }
    )
    function handle(event: Event) {
      if (generation !== key.value || event.currentTarget !== editor.value) return
      if (composing.value && !isCurrent()) return invalidate()
      composition.handle(event)
    }
    return { compositionstart: handle, input: handle, compositionend: handle, change: handle }
  })
  const read = () => (composing.value && editor.value ? editor.value.value : field.value)
  return { key, composing, events, isCurrent, invalidate, read }
}
const titleInput = journalInput(title, journalTitle)
const bodyInput = journalInput(content, journalBody)
const isComposing = computed(
  () => genericComposing.value || titleInput.composing.value || bodyInput.composing.value
)
function preserveComposingDraft() {
  for (const [input, field] of [
    [titleInput, title],
    [bodyInput, content],
  ] as const) {
    if (!input.composing.value || !input.isCurrent()) continue
    field.value = input.read()
    input.composing.value = false
  }
}
const draft = useDiscussionDraft(
  () => authStore.user?.id,
  {
    title,
    content,
    tagInput,
    tags,
    selectedPosts,
    category,
  },
  () => isComposing.value,
  preserveComposingDraft
)
const { canUndo } = draft

function toggleDraft() {
  pickingReference.value = false
  if (canUndo.value) draft.restore()
  else draft.clear()
}

function preventRepeatedEnter(event: KeyboardEvent) {
  if (!event.repeat || event.isComposing || event.keyCode === 229) return
  // Holding Enter on "New discussion" can carry over to the autofocused title.
  if (event.target === journalTitle.value || event.target instanceof HTMLButtonElement) {
    event.preventDefault()
  }
}

const mention = shallowRef<{ start: number; end: number } | null>(null)
const searchResults = ref<PostReference[]>([])
const isSearching = ref(false)
const selectedIndex = ref(0)
const { isSubmitting } = draft
watch(isSubmitting, (pending) => {
  if (pending) pickingReference.value = false
})
// While the IME owns the text, v-model still contains the last confirmed value.
function endComposition() {
  genericComposing.value = false
}
const compositionEvents = {
  compositionstart() {
    if (!props.journal) genericComposing.value = true
  },
  compositionend: endComposition,
  focusout: endComposition,
}

function shouldKeepEditing() {
  return isComposing.value || (draft.hasDraft.value && draft.status.value === 'failed')
}
function shouldPreventClose() {
  if (!isComposing.value) draft.flushBeforeClose()
  return shouldKeepEditing()
}
useEventListener(
  () => journalTitle.value?.closest('dialog'),
  'journalbeforeclose',
  (event) => {
    if (shouldPreventClose()) event.preventDefault()
  }
)
useEventListener(
  () => (draft.hasDraft.value || isComposing.value ? defaultWindow : null),
  'beforeunload',
  (event) => {
    if (!shouldPreventClose()) return
    event.preventDefault()
    event.returnValue = true
  }
)

let mentionSearchController: AbortController | null = null
let mentionSearchToken = 0
const TITLE_MIN = 2
const TITLE_MAX = props.journal ? 70 : 200
const CONTENT_MIN = 10
const CONTENT_MAX = props.journal ? 2000 : 10000
const TAG_LIMIT = 5

const titleTooLong = computed(() => title.value.length > TITLE_MAX)
const contentTooLong = computed(() => content.value.length > CONTENT_MAX)
const tagLimitExceeded = computed(() => {
  if (props.journal || tags.value.length < TAG_LIMIT) return false
  const tag = normalizeTag(tagInput.value)
  return Boolean(tag) && !tags.value.includes(tag)
})
const canSubmit = computed(
  () =>
    !pickingReference.value &&
    !isComposing.value &&
    !titleTooLong.value &&
    !contentTooLong.value &&
    !tagLimitExceeded.value &&
    title.value.trim().length >= TITLE_MIN &&
    content.value.trim().length >= CONTENT_MIN
)
const shouldBlockUpdate = computed(() => {
  return (
    isSubmitting.value ||
    isComposing.value ||
    title.value.trim().length > 0 ||
    content.value.trim().length > 0 ||
    tagInput.value.trim().length > 0 ||
    tags.value.length > 0 ||
    selectedPosts.value.length > 0
  )
})

const categories = computed(() =>
  (['general', 'question', 'sharing', 'feedback'] as const).map((value) => ({
    value,
    label: t(`spatial.${value}`),
  }))
)

const debouncedSearchPosts = debounce(async (query: string) => {
  mentionSearchController?.abort()
  const controller = new AbortController()
  mentionSearchController = controller
  const requestToken = ++mentionSearchToken

  isSearching.value = true
  try {
    const result = await searchService.searchPosts(
      {
        q: query,
        cursor: null,
        limit: 5,
      },
      { signal: controller.signal }
    )
    if (controller.signal.aborted || requestToken !== mentionSearchToken) return
    searchResults.value = result.items.map((post) => ({
      id: post.id,
      title: post.title || post.content || t('post.untitled'),
      thumbnail_url: post.thumbnail_url || null,
      ...(post.author_name ? { author_name: post.author_name } : {}),
    }))
  } catch {
    if (controller.signal.aborted || requestToken !== mentionSearchToken) return
    searchResults.value = []
  } finally {
    if (requestToken === mentionSearchToken) {
      isSearching.value = false
      mentionSearchController = null
    }
  }
}, 300)

function closeMentions() {
  if (!mention.value) return
  mention.value = null
  mentionSearchController?.abort()
  mentionSearchController = null
  mentionSearchToken += 1
  debouncedSearchPosts.cancel?.()
  isSearching.value = false
  searchResults.value = []
}

function cancelPendingRequests() {
  pickingReference.value = false
  titleInput.invalidate()
  bodyInput.invalidate()
  endComposition()
  closeMentions()
}

watch(content, closeMentions, { flush: 'sync' })
watch(() => authStore.user?.id, cancelPendingRequests, { flush: 'sync' })
const unregisterSessionReset = registerPrivateSessionReset(cancelPendingRequests)
const unsubscribeSessionScope = subscribeAuthSessionScope(cancelPendingRequests)
onBeforeUnmount(() => {
  unregisterSessionReset()
  unsubscribeSessionScope()
  cancelPendingRequests()
})

useUpdateBlocker('discussion-composer:create', shouldBlockUpdate)

function handleInput() {
  closeMentions()
  const textarea = textareaRef.value?.el
  if (!textarea || textarea.selectionStart !== textarea.selectionEnd) return
  const end = textarea.selectionStart
  const match = content.value.slice(0, end).match(/@([^\s@#]*)$/)
  if (!match) return
  mention.value = { start: end - match[0].length, end }
  if (match[1]) {
    isSearching.value = true
    debouncedSearchPosts(match[1])
  }
}

function checkMentionSelection() {
  const textarea = textareaRef.value?.el
  const range = mention.value
  if (!range) return
  if (
    !textarea ||
    textarea.selectionStart !== range.end ||
    textarea.selectionEnd !== range.end ||
    textarea.value !== content.value
  ) {
    closeMentions()
    return
  }
  return range
}

function handleKeydown(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229 || !checkMentionSelection()) return
  if (e.key === 'Escape') {
    closeMentions()
    return
  }
  const selected = searchResults.value[selectedIndex.value]
  if (!selected) return

  if (e.key === 'ArrowDown') {
    e.preventDefault()
    selectedIndex.value = Math.min(selectedIndex.value + 1, searchResults.value.length - 1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    selectedIndex.value = Math.max(selectedIndex.value - 1, 0)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    selectMention(selected)
  }
}

function handleToolbarAction(action: PlainTextToolAction | 'media') {
  if (action === 'media') return
  const textarea = textareaRef.value?.el
  const result = applyPlainTextSnippet(
    content.value,
    action,
    textarea?.selectionStart,
    textarea?.selectionEnd
  )
  content.value = result.value
  nextTick(() => {
    textareaRef.value?.el?.focus()
    textareaRef.value?.el?.setSelectionRange(result.caretStart, result.caretEnd)
  })
}

function selectMention(post: PostReference) {
  const range = checkMentionSelection()
  if (!range || !searchResults.value.includes(post)) return
  const before = `${content.value.slice(0, range.start)}@${post.title}`
  const after = content.value.slice(range.end)
  const separator = /^\s/.test(after) ? '' : ' '
  if ((before + separator + after).length > CONTENT_MAX) return
  if (!selectedPosts.value.some((p) => matchesPublicId(p.id, post.id)))
    selectedPosts.value.push(post)
  const caret = before.length + (after.startsWith(' ') ? 1 : separator.length)
  closeMentions()
  content.value = before + separator + after
  nextTick(() => {
    const textarea = textareaRef.value?.el
    textarea?.focus()
    textarea?.setSelectionRange(caret, caret)
  })
}

function removePost(postId: string) {
  selectedPosts.value = selectedPosts.value.filter((p) => p.id !== postId)
}

function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#/, '').replace(/\s+/g, '')
}
function extractTagsFromContent(text: string): string[] {
  const matches = text.matchAll(/#([\p{L}\p{N}_-]{1,30})/gu)
  const extracted: string[] = []
  for (const match of matches) {
    const tag = normalizeTag(match[1] ?? '')
    if (tag && !extracted.includes(tag)) {
      extracted.push(tag)
    }
  }
  return extracted
}

function handleTagKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  if (tagLimitExceeded.value) return
  const tag = normalizeTag(tagInput.value)
  if (tag && !tags.value.includes(tag)) {
    tags.value.push(tag)
  }
  tagInput.value = ''
}

function removeTag(tag: string) {
  tags.value = tags.value.filter((t) => t !== tag)
}

function buildPayload() {
  const payload: CreateDiscussionRequest = {
    title: title.value.trim(),
    content: content.value.trim(),
    category: category.value,
  }

  const normalizedTags = tags.value.map(normalizeTag).filter(Boolean)
  const contentTags = extractTagsFromContent(payload.content)
  const combinedTags = Array.from(
    new Set([...normalizedTags, normalizeTag(tagInput.value), ...contentTags].filter(Boolean))
  ).slice(0, TAG_LIMIT)
  if (combinedTags.length > 0) {
    payload.tags = combinedTags
  }

  if (selectedPosts.value.length > 0) {
    payload.referenced_post_id = selectedPosts.value[0]!.id
  }
  return payload
}

function isValidationError(err: unknown): err is Error & { status: 422; details?: unknown } {
  return err instanceof Error && 'status' in err && err.status === 422
}

async function createDiscussion(payload: CreateDiscussionRequest, isActive: () => boolean) {
  try {
    return await discussionService.create(payload, { skipErrorToast: true })
  } catch (err) {
    if (!isActive() || !isValidationError(err) || !payload.tags?.length) throw err
    const untagged = { ...payload }
    delete untagged.tags
    return discussionService.create(untagged, { skipErrorToast: true })
  }
}

async function handleSubmit() {
  if (!canSubmit.value) return
  const submittedRevision = draft.editRevision
  const submission = draft.beginSubmission()
  if (!submission) return

  let discussion: Discussion
  try {
    discussion = await createDiscussion(buildPayload(), submission.isActive)
  } catch (err) {
    if (!submission.finish(false)) return
    if (isValidationError(err)) {
      const details = err.details
      const detail =
        details && typeof details === 'object' && 'detail' in details ? details.detail : null
      toastStore.error(
        typeof detail === 'string' && detail ? detail : err.message || t('error.validationError')
      )
    } else toastStore.error(t('community.publishFailed'))
    return
  }

  const hasNewEdits = isComposing.value || draft.editRevision !== submittedRevision
  if (submission.isActive() && props.journal && hasNewEdits && !isComposing.value)
    draft.flushBeforeClose()
  if (!submission.finish(true)) return
  toastStore.success(t('community.publishSuccess'))
  if (props.journal && hasNewEdits) emit('created', discussion, 'keep-editing')
  else emit('created', discussion)
}

watch(searchResults, () => {
  selectedIndex.value = 0
})
</script>

<style scoped>
.discussion-composer {
  display: grid;
  gap: var(--spacing-4);
  padding: var(--spacing-4);
}

.composer-header,
.composer-header__copy {
  display: grid;
  gap: var(--spacing-1);
}

.composer-header {
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  border-bottom: 0.0625rem solid var(--surface-paper-border);
  padding-block-end: var(--spacing-3);
}

.composer-kicker {
  margin: 0;
  font-size: var(--text-xs);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--surface-paper-ink-soft);
}

.composer-title {
  margin: 0;
  font-size: var(--text-lg);
  font-weight: var(--font-semibold);
  color: var(--surface-paper-ink);
}

.composer-subtitle {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--surface-paper-ink-soft);
}

.composer-body {
  position: relative;
  display: grid;
  gap: var(--spacing-3);
}

.composer-title-input {
  width: 100%;
  font-size: var(--text-base);
  font-weight: var(--font-medium);
}

.category-selector {
  display: flex;
  gap: var(--spacing-2);
  flex-wrap: wrap;
}

.category-btn {
  padding: var(--spacing-1) var(--spacing-3);
  border-radius: var(--radius-full);
  font-size: var(--text-sm);
  background: var(--glass-bg-light);
  border: 1px solid var(--glass-border);
  color: var(--color-text-secondary);
  cursor: pointer;
  transition:
    background var(--transition-fast),
    border-color var(--transition-fast),
    color var(--transition-fast);
}

.category-btn:hover {
  background: var(--glass-bg);
  border-color: var(--color-primary-light);
}

.category-btn.active {
  background: var(--color-primary);
  border-color: var(--color-primary);
  color: var(--color-on-primary);
}

.composer-textarea {
  width: 100%;
  resize: vertical;
  min-height: 6.25rem;
  font-size: var(--text-base);
}

.mentions-dropdown {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  max-height: 12.5rem;
  overflow-y: auto;
  z-index: 100;
  margin-top: var(--spacing-1);
}

.mentions-loading,
.mentions-empty {
  padding: var(--spacing-3);
  text-align: center;
  color: var(--color-text-tertiary);
  font-size: var(--text-sm);
}

.mention-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  padding: var(--spacing-2) var(--spacing-3);
  cursor: pointer;
  transition: background var(--transition-fast);
}

.mention-item:hover,
.mention-item.active {
  background: var(--glass-bg-light);
}

.mention-item:focus-visible {
  outline: none;
  background: var(--glass-bg-light);
  box-shadow: inset 0 0 0 2px rgba(var(--color-primary-rgb), 0.3);
}

.mention-thumb {
  width: 2.5rem;
  height: 2.5rem;
  border-radius: var(--radius-sm);
  object-fit: cover;
}

.mention-info {
  flex: 1;
  min-width: 0;
}

.mention-title {
  display: block;
  font-size: var(--text-sm);
  font-weight: var(--font-medium);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mention-author {
  display: block;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.selected-posts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-2);
  margin-top: var(--spacing-3);
}

.selected-post-tag {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  padding: var(--spacing-1) var(--spacing-2);
  background: var(--color-primary-light);
  color: var(--color-primary);
  border-radius: var(--radius-full);
  font-size: var(--text-xs);
}

.remove-tag {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1rem;
  height: 1rem;
  border-radius: 50%;
  font-size: 0.75rem;
  line-height: 1;
  opacity: 0.7;
  transition: opacity var(--transition-fast);
}

.remove-tag:hover {
  opacity: 1;
}

.tags-input {
  margin-top: var(--spacing-3);
}

.tag-input {
  width: 100%;
}

.tags-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-2);
  margin-top: var(--spacing-2);
}

.tag-badge {
  display: inline-flex;
  align-items: center;
  overflow-wrap: anywhere;
  gap: var(--spacing-1);
  padding: var(--spacing-1) var(--spacing-2);
  background: var(--glass-bg-light);
  border-radius: var(--radius-full);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.tag-badge .remove-tag {
  flex: none;
}

.composer-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: var(--spacing-4);
  padding-top: var(--spacing-3);
  border-top: 1px solid var(--glass-border);
}

.composer-hints {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.hint {
  display: block;
}
</style>
