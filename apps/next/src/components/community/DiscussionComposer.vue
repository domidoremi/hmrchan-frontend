<template>
  <template v-if="journal">
    <div class="compose-heading">
      <span class="eyebrow">COMMUNITY / NEW NOTE</span>
      <h2 id="dialog-title">发起讨论</h2>
    </div>
    <form id="discussion-form" class="form-stack" @submit.prevent="handleSubmit">
      <label class="field compose-title"
        ><span>标题</span
        ><input
          :key="titleInput.key.value"
          ref="journalTitle"
          :value="titleInput.read()"
          v-on="titleInput.events.value"
          class="composer-title-input"
          name="title"
          placeholder="聊点什么？"
          :minlength="TITLE_MIN"
          :maxlength="TITLE_MAX"
          :aria-invalid="titleTooLong ? 'true' : undefined"
          :aria-describedby="titleTooLong ? titleErrorId : undefined"
          required
          autofocus
        />
        <span v-if="titleTooLong" :id="titleErrorId" class="composer-field-error" role="status">
          {{ t('community.titleLengthExceeded', { max: TITLE_MAX }) }}
        </span>
      </label>
      <label class="field compose-category"
        ><span>分类</span
        ><select v-model="category" name="category">
          <option v-for="item in categories" :key="item.value" :value="item.value">
            {{ item.label }}
          </option>
        </select></label
      >
      <label class="field compose-body"
        ><span>正文</span
        ><textarea
          :key="bodyInput.key.value"
          ref="journalBody"
          :value="bodyInput.read()"
          v-on="bodyInput.events.value"
          class="composer-textarea"
          name="body"
          placeholder="写在这里"
          :minlength="CONTENT_MIN"
          :maxlength="CONTENT_MAX"
          :aria-invalid="contentTooLong ? 'true' : undefined"
          :aria-describedby="contentTooLong ? contentErrorId : undefined"
          required
        />
        <span v-if="contentTooLong" :id="contentErrorId" class="composer-field-error" role="status">
          {{ t('community.contentLengthExceeded', { max: CONTENT_MAX }) }}
        </span>
      </label>
      <div class="draft-meta">
        <span class="draft-status" role="status">{{
          draft.status.value === 'saved'
            ? '草稿已保存'
            : draft.status.value === 'failed'
              ? '草稿暂时无法保存'
              : ''
        }}</span><span class="draft-length">{{ content.length }} / {{ CONTENT_MAX }}</span>
      </div>
      <div class="compose-footer">
        <button
          v-if="draft.canUndo.value"
          type="button"
          class="text-button"
          data-draft-undo
          @click="draft.restore"
        >
          撤销清空</button
        ><button
          v-else
          type="button"
          class="text-button"
          data-draft-clear
          :disabled="isSubmitting"
          @click="draft.clear"
        >
          清空草稿</button
        ><button class="button button-dark" type="submit" :disabled="!canSubmit || isSubmitting">
          {{ isSubmitting ? '发布中…' : '发布讨论' }} <span aria-hidden="true">↗</span>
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
        v-if="draft.hasDraft.value"
        type="button"
        :disabled="isSubmitting"
        @click="draft.clear"
      >
        {{ t('spatial.clearDraft') }}
      </button>
      <button v-else-if="draft.canUndo.value" type="button" @click="draft.restore">
        {{ t('spatial.undo') }}
      </button>
    </div>
    <div class="composer-body">
      <Input
        v-model="title"
        type="text"
        class="composer-title-input"
        :placeholder="$t('community.discussionTitle')"
        :minlength="TITLE_MIN"
        :maxlength="TITLE_MAX"
        :aria-invalid="titleTooLong ? 'true' : undefined"
        :aria-describedby="titleTooLong ? titleErrorId : undefined"
      />
      <p v-if="titleTooLong" :id="titleErrorId" class="composer-field-error" role="status">
        {{ t('community.titleLengthExceeded', { max: TITLE_MAX }) }}
      </p>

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
        :aria-invalid="contentTooLong ? 'true' : undefined"
        :aria-describedby="contentTooLong ? contentErrorId : undefined"
        rows="4"
        @update:modelValue="handleInput"
        @keydown="handleKeydown"
        @keyup="handleMentionSelectionChange"
        @click="handleMentionSelectionChange"
        @select="handleMentionSelectionChange"
      />

      <p v-if="contentTooLong" :id="contentErrorId" class="composer-field-error" role="status">
        {{ t('community.contentLengthExceeded', { max: CONTENT_MAX }) }}
      </p>

      <div v-if="showMentions" class="mentions-dropdown surface-paper-sketch">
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
          maxlength="100"
          :placeholder="$t('community.addTags')"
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
        <span class="paper-chip">{{ $t('community.tagHint') }}</span>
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
  computed,
  watch,
  onMounted,
  onBeforeUnmount,
  onUnmounted,
  onDeactivated,
  useTemplateRef,
  useId,
  nextTick,
  type Ref,
} from 'vue'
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
import { useAuthEntryAttempt } from '@/composables/useAuthEntryAttempt'
import { useUpdateBlocker } from '@/utils/app-update/updateBlockers'
import { debounce } from '@/utils/performance'
import { createTextComposition } from '@/utils/textComposition'
import { applyPlainTextSnippet, type PlainTextToolAction } from '@/utils/plainTextTools'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
} from '@/services/authSessionScope'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Textarea from '@/components/ui/Textarea.vue'
import ThumbnailImage from '@/components/ui/ThumbnailImage.vue'
import PlainTextToolbar from '@/components/thread/PlainTextToolbar.vue'

const props = defineProps<{ journal?: boolean }>()
const journalTitle = useTemplateRef<HTMLInputElement>('journalTitle')
const journalBody = useTemplateRef<HTMLTextAreaElement>('journalBody')
onMounted(() => {
  if (props.journal) journalTitle.value?.focus({ preventScroll: true })
})
const emit = defineEmits<{
  created: [discussion: Discussion]
}>()

const { t } = useI18n()
const toastStore = useToastStore()

const textareaRef = useTemplateRef<{ el: HTMLTextAreaElement | null }>('textareaRef')
const content = ref('')
const tagInput = ref('')
const tags = ref<string[]>([])
const selectedPosts = ref<PostReference[]>([])
const title = ref('')
const category = ref<'general' | 'question' | 'sharing' | 'feedback'>('general')

const authStore = useAuthStore()

const showMentions = ref(false)
const searchResults = ref<PostReference[]>([])
const isSearching = ref(false)
const selectedIndex = ref(0)
const mentionStart = ref(-1)
const mentionEnd = ref(-1)
const submission = useAuthEntryAttempt()
const isSubmitting = submission.busy
let mentionSearchController: AbortController | null = null
let mentionSearchToken = 0
const TITLE_MIN = 2
const TITLE_MAX = props.journal ? 70 : 200
const CONTENT_MIN = 10
const CONTENT_MAX = props.journal ? 2000 : 10000
const composerId = useId()
const titleErrorId = `${composerId}-title-error`
const contentErrorId = `${composerId}-content-error`
const titleTooLong = computed(() => title.value.length > TITLE_MAX)
const contentTooLong = computed(() => content.value.length > CONTENT_MAX)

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
    // An IME can send a trailing input after compositionend on the previous account's node.
    if (!composing.value && owner === authStore.user?.id) return
    owner = authStore.user?.id
    composing.value = false
    key.value += 1
  }

  const events = computed(() => {
    // Retire both the native IME target and its handlers, including before Vue patches the DOM.
    const generation = key.value
    const composition = createTextComposition(
      () => {
        if (composing.value) return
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

  // Do not overwrite preedit text on an unrelated render or commit it via native v-model.
  const read = () => (composing.value && editor.value ? editor.value.value : field.value)
  return { key, composing, events, isCurrent, invalidate, read }
}
const titleInput = journalInput(title, journalTitle)
const bodyInput = journalInput(content, journalBody)
onDeactivated(preserveComposingDraft)
onBeforeUnmount(preserveComposingDraft)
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
  preserveComposingDraft,
  () => {
    titleInput.invalidate()
    bodyInput.invalidate()
  }
)
const canSubmit = computed(
  () =>
    !titleInput.composing.value &&
    !bodyInput.composing.value &&
    !titleTooLong.value &&
    !contentTooLong.value &&
    title.value.trim().length >= TITLE_MIN &&
    content.value.trim().length >= CONTENT_MIN
)
const shouldBlockUpdate = computed(() => {
  return (
    isSubmitting.value ||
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
    }
  }
}, 300)

function cancelMentionSearch() {
  mentionSearchToken += 1
  mentionSearchController?.abort()
  mentionSearchController = null
  debouncedSearchPosts.cancel?.()
  isSearching.value = false
  searchResults.value = []
  showMentions.value = false
  mentionStart.value = -1
  mentionEnd.value = -1
}

watch(content, cancelMentionSearch, { flush: 'sync' })
watch(() => authStore.user?.id, submission.cancel, { flush: 'sync' })

onDeactivated(() => {
  submission.cancel()
  cancelMentionSearch()
})

onUnmounted(() => {
  cancelMentionSearch()
})

useUpdateBlocker('discussion-composer:create', shouldBlockUpdate)

function handleInput() {
  const textarea = textareaRef.value?.el
  if (!textarea) return

  const cursorPos = textarea.selectionStart
  const textBeforeCursor = content.value.slice(0, cursorPos)

  const atMatch = textBeforeCursor.match(/@([^\s@#]*)$/)

  if (atMatch && atMatch[1] !== undefined) {
    mentionStart.value = cursorPos - atMatch[0].length
    mentionEnd.value = cursorPos
    const query = atMatch[1]

    if (query.length > 0) {
      showMentions.value = true
      debouncedSearchPosts(query)
    } else {
      showMentions.value = true
    }
  } else {
    showMentions.value = false
  }
}

function isCurrentMentionRange(textarea: HTMLTextAreaElement | null | undefined): boolean {
  return Boolean(
    textarea &&
    mentionStart.value >= 0 &&
    textarea.selectionStart === mentionEnd.value &&
    textarea.selectionEnd === mentionEnd.value
  )
}

function handleMentionSelectionChange() {
  if (showMentions.value && !isCurrentMentionRange(textareaRef.value?.el)) {
    cancelMentionSearch()
  }
}

function handleKeydown(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return
  handleMentionSelectionChange()
  if (!showMentions.value) return

  if (e.key === 'ArrowDown' && searchResults.value.length > 0) {
    e.preventDefault()
    selectedIndex.value = Math.min(selectedIndex.value + 1, searchResults.value.length - 1)
  } else if (e.key === 'ArrowUp' && searchResults.value.length > 0) {
    e.preventDefault()
    selectedIndex.value = Math.max(selectedIndex.value - 1, 0)
  } else if (e.key === 'Enter' && searchResults.value.length > 0) {
    e.preventDefault()
    selectMention(searchResults.value[selectedIndex.value]!)
  } else if (e.key === 'Escape') {
    cancelMentionSearch()
  }
}

function setInsertedContent(value: string): boolean {
  if (value.length > CONTENT_MAX) {
    toastStore.error(t('community.contentTooLong', { max: CONTENT_MAX }))
    return false
  }
  content.value = value
  return true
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
  if (!setInsertedContent(result.value)) return
  nextTick(() => {
    textareaRef.value?.el?.focus()
    textareaRef.value?.el?.setSelectionRange(result.caretStart, result.caretEnd)
  })
}

function selectMention(post: PostReference) {
  const textarea = textareaRef.value?.el
  if (!textarea || !isCurrentMentionRange(textarea)) {
    cancelMentionSearch()
    return
  }
  const before = content.value.slice(0, mentionStart.value)
  const after = content.value.slice(mentionEnd.value)
  const insertion = before + `@${post.title} `
  if (!setInsertedContent(insertion + after)) return
  const caretPosition = insertion.length

  cancelMentionSearch()
  if (!selectedPosts.value.some((p) => p.id === post.id)) {
    selectedPosts.value.push(post)
  }

  selectedIndex.value = 0
  nextTick(() => {
    const input = textareaRef.value?.el
    input?.focus()
    input?.setSelectionRange(caretPosition, caretPosition)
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
  addTag()
}

function addTag() {
  if (tags.value.length >= 5) {
    tagInput.value = ''
    return
  }
  const tag = normalizeTag(tagInput.value)
  if (tag && !tags.value.includes(tag)) {
    tags.value.push(tag)
  }
  tagInput.value = ''
}

function removeTag(tag: string) {
  tags.value = tags.value.filter((t) => t !== tag)
}

function preserveComposingDraft(): boolean {
  // Publishing can replace the dialog before the current composition ends.
  let preserved = false
  if (titleInput.composing.value && titleInput.isCurrent() && journalTitle.value) {
    title.value = journalTitle.value.value
    preserved = true
  }
  if (bodyInput.composing.value && bodyInput.isCurrent() && journalBody.value) {
    content.value = journalBody.value.value
    preserved = true
  }
  return preserved
}

async function handleSubmit() {
  if (!canSubmit.value || isSubmitting.value || !authStore.user?.id) return

  const attempt = submission.begin()
  if (!attempt) return
  const isCurrentSubmission = attempt.isCurrent
  const config = { signal: attempt.signal, skipErrorToast: true }
  const readForm = () =>
    JSON.stringify([
      title.value.trim(),
      content.value.trim(),
      tagInput.value,
      tags.value,
      selectedPosts.value,
      category.value,
    ])
  const submittedForm = readForm()

  const payload: CreateDiscussionRequest = {
    title: title.value.trim(),
    content: content.value.trim(),
    category: category.value,
  }

  const normalizedTags = tags.value.map(normalizeTag).filter(Boolean)
  const contentTags = extractTagsFromContent(payload.content)
  const combinedTags = Array.from(new Set([...normalizedTags, ...contentTags])).slice(0, 5)
  if (combinedTags.length > 0) {
    payload.tags = combinedTags
  }

  if (selectedPosts.value.length > 0) {
    payload.referenced_post_id = selectedPosts.value[0]!.id
  }

  try {
    const discussion = await discussionService.create(payload, config)

    if (!isCurrentSubmission()) return
    preserveComposingDraft()
    if (readForm() === submittedForm) draft.discardPublished()

    toastStore.success(t('community.publishSuccess'))
    emit('created', discussion)
  } catch (err) {
    if (!isCurrentSubmission()) return
    let publishError = err
    const canRetry =
      err instanceof Error &&
      'status' in err &&
      err.status === 422 &&
      (payload.tags?.length || payload.referenced_post_id)
    if (canRetry) {
      try {
        const fallbackPayload: CreateDiscussionRequest = {
          title: payload.title,
          content: payload.content,
          category: payload.category,
        }
        const discussion = await discussionService.create(fallbackPayload, config)

        if (!isCurrentSubmission()) return
        preserveComposingDraft()
        if (readForm() === submittedForm) draft.discardPublished()

        toastStore.success(t('community.publishSuccess'))
        emit('created', discussion)
        return
      } catch (fallbackError) {
        if (!isCurrentSubmission()) return
        publishError = fallbackError
      }
    }

    const status =
      publishError instanceof Error && 'status' in publishError ? publishError.status : 0
    if (status === 422) {
      const apiErr = publishError as { details?: { detail?: string }; message?: string }
      const errorMsg = apiErr.details?.detail || apiErr.message || t('error.validationError')
      toastStore.error(errorMsg)
    } else {
      toastStore.error(t('community.publishFailed'))
    }
  } finally {
    attempt.dispose()
  }
}

watch(searchResults, () => {
  selectedIndex.value = 0
})
</script>

<style scoped>
.composer-field-error {
  margin: 0;
  color: var(--color-error);
  font-size: var(--text-sm);
}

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
  gap: var(--spacing-1);
  padding: var(--spacing-1) var(--spacing-2);
  background: var(--glass-bg-light);
  border-radius: var(--radius-full);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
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
