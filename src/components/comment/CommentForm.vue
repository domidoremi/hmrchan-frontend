<template>
  <form class="comment-form" data-testid="comment-composer" @submit.prevent="handleSubmit">
    <CommentComposerShell
      :authenticated="isAuthenticated"
      :avatar-src="userAvatar"
      :avatar-alt="user?.username"
      :avatar-fallback="userAvatarFallbackLabel"
      :title="props.replyTo ? t('comment.reply') : t('comment.title')"
      :subtitle="composerSubtitle"
      :char-count="content.length"
      :max-length="maxLength"
      :validation-error="validationError"
    >
      <template #guest>
        <div class="login-prompt surface-paper-sketch">
          <div class="prompt-icon-wrap">
            <AnimatedIcon name="user" :fallback-icon="LogIn" size="lg" class="prompt-icon" />
          </div>
          <div class="prompt-text">
            <h4 class="prompt-title">{{ t('comment.loginRequiredTitle') }}</h4>
          </div>
          <div class="prompt-actions">
            <Button type="button" size="sm" class="prompt-btn" @click="goToLogin">
              {{ t('nav.login') }}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="prompt-btn"
              @click="goToRegister"
            >
              {{ t('nav.register') }}
            </Button>
          </div>
        </div>
      </template>

      <template #toolbar>
        <PlainTextToolbar
          :disabled="isSubmitting"
          :show-media-action="true"
          @action="handleToolbarAction"
        />
      </template>

      <div class="form-editor">
        <Textarea
          ref="textareaRef"
          v-model="content"
          class="comment-textarea"
          :placeholder="placeholder"
          :disabled="isSubmitting"
          rows="4"
          :maxlength="maxLength"
          :error="Boolean(validationError)"
          :aria-describedby="validationError?.id"
          @update:modelValue="autoResize"
        />
      </div>

      <template #attachments>
        <SketchDropUploader
          v-if="showUploader || attachmentItems.length > 0"
          ref="uploaderRef"
          mode="comment-images"
          class="comment-uploader"
          :title="t('comment.toolbar.media')"
          :description="t('comment.placeholder')"
          :select-label="t('uploader.select')"
          :hint="uploadHint"
          accept="image/jpeg,image/png,image/webp,image/gif"
          :max-files="maxImages"
          :disabled="isSubmitting"
          :upload-fn="uploadCommentImage"
          :delete-fn="deleteCommentImage"
          :validate-fn="validateCommentImage"
          @queue-change="attachmentItems = $event"
          @error="handleUploadError"
        />
      </template>

      <template #footer>
        <div class="form-footer">
          <div class="form-footer__status">
            <span class="composer-chip">
              {{ successfulImageIds.length }} / {{ maxImages }} {{ t('comment.toolbar.media') }}
            </span>
            <span v-if="attachmentStatus" class="form-footer__note">
              {{ attachmentStatus }}
            </span>
          </div>

          <div class="form-actions">
            <Button
              v-if="props.replyTo"
              type="button"
              variant="ghost"
              size="sm"
              @click="cancelReply"
            >
              {{ t('common.cancel') }}
            </Button>
            <Button type="submit" size="sm" :disabled="!canSubmit" :loading="isSubmitting">
              {{ props.replyTo ? t('comment.reply') : t('comment.submit') }}
            </Button>
          </div>
        </div>
      </template>
    </CommentComposerShell>
  </form>
</template>

<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { LogIn } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import {
  commentService,
  InvalidCommentImageUploadError,
  type CommentImageUploadResponse,
} from '@/api/commentService'
import { useAuthStore, useCommentsStore, useToastStore } from '@/stores'
import type { UploadQueueItem } from '@/types'
import { useCommentValidation } from '@/components/comment/shared/useCommentValidation'
import { useCommentDraft } from '@/components/comment/shared/useCommentDrafts'
import { useUserAvatar } from '@/composables/useUserAvatar'
import { useUpdateBlocker } from '@/utils/app-update/updateBlockers'
import { getAvatarFallbackLabel } from '@/utils/avatarPresentation'
import { applyPlainTextSnippet, type PlainTextToolAction } from '@/utils/plainTextTools'
import Button from '@/components/ui/Button.vue'
import Textarea from '@/components/ui/Textarea.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import PlainTextToolbar from '@/components/thread/PlainTextToolbar.vue'
import SketchDropUploader from '@/components/ui/SketchDropUploader.vue'
import { useCommentDraft as useSavedCommentDraft } from './useCommentDraft'
import CommentComposerShell from '@/components/comment/shared/CommentComposerShell.vue'

interface Props {
  postId: string
  replyTo?: string
  replyToUsername?: string
}

const props = defineProps<Props>()

const emit = defineEmits<{
  cancel: []
  submitted: []
}>()

const router = useRouter()
const route = useRoute()
const { t } = useI18n()
const authStore = useAuthStore()
const commentsStore = useCommentsStore()
const toastStore = useToastStore()

const { user, isAuthenticated } = storeToRefs(authStore)

const draft = useSavedCommentDraft(props, () => [
  user.value?.id,
  isAuthenticated.value,
  commentsStore.commentReadVersion,
])
const content = computed({
  get: () => draft.value.content,
  set: (value: string) => {
    draft.value.content = value
  },
})
const replyPrefill = ref('')
const isSubmitting = computed(() => draft.value.isSubmitting)
const showUploader = ref(false)
const attachmentItems = ref<UploadQueueItem[]>([])
const textareaRef = useTemplateRef<{ el: HTMLTextAreaElement | null }>('textareaRef')
const uploaderRef = useTemplateRef<InstanceType<typeof SketchDropUploader>>('uploaderRef')
const { maxLength, isContentValid, validationError } = useCommentValidation(content, t)
const maxImages = 9

const { avatarUrl: userAvatar } = useUserAvatar()

const placeholder = computed(() => {
  if (props.replyToUsername) {
    return t('comment.replyPlaceholder', { username: props.replyToUsername })
  }
  return t('comment.placeholder')
})

const composerSubtitle = computed(() =>
  props.replyToUsername
    ? t('comment.replyPlaceholder', { username: props.replyToUsername })
    : t('comment.placeholder')
)

const userAvatarFallbackLabel = computed(() => getAvatarFallbackLabel(user.value?.username))

const successfulImageIds = computed(() =>
  attachmentItems.value.flatMap((item) =>
    item.status === 'success' && item.remoteId ? [item.remoteId] : []
  )
)

const hasIncompleteUploads = computed(
  () => successfulImageIds.value.length !== attachmentItems.value.length
)
const attachmentStatus = computed(() => {
  if (attachmentItems.value.some((item) => item.status === 'uploading'))
    return t('uploader.status.uploading')
  if (attachmentItems.value.some((item) => item.status === 'removing')) return t('common.loading')
  return hasIncompleteUploads.value ? t('uploader.status.error') : ''
})
const hasDraft = computed(
  () =>
    isSubmitting.value ||
    attachmentItems.value.length > 0 ||
    (content.value !== replyPrefill.value && content.value.trim().length > 0)
)
const updateBlockerId = computed(() => `comment-form:${props.postId}:${props.replyTo ?? 'root'}`)

const uploadHint = computed(() => t('comment.image.tooManyImages'))

const canSubmit = computed(() => {
  return (
    isAuthenticated.value &&
    isContentValid.value &&
    !isSubmitting.value &&
    !hasIncompleteUploads.value &&
    !uploaderRef.value?.isRemoving
  )
})

useUpdateBlocker(updateBlockerId, hasDraft)
useCommentDraft(hasDraft, () => props.replyTo, isSubmitting)

function clearDraft() {
  replyPrefill.value = ''
  content.value = ''
  uploaderRef.value?.clear()
  attachmentItems.value = []
  showUploader.value = false
  autoResize()
}

let uiRevision = 0
function cancelReply() {
  uiRevision++
  clearDraft()
  emit('cancel')
}

let disposed = false
onScopeDispose(() => {
  disposed = true
})
watch(
  draft,
  () => {
    replyPrefill.value = ''
    uploaderRef.value?.clear()
    attachmentItems.value = []
    showUploader.value = false
  },
  { flush: 'sync' }
)
watch(content, autoResize, { immediate: true })

function autoResize() {
  nextTick(() => {
    const textarea = textareaRef.value?.el
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${textarea.scrollHeight}px`
  })
}

function focusSelection(start?: number, end?: number) {
  nextTick(() => {
    const textarea = textareaRef.value?.el
    if (!textarea) return
    textarea.focus()
    if (start != null && end != null) {
      textarea.setSelectionRange(start, end)
    }
  })
}

function goToLogin() {
  router.push({ path: '/login', query: { redirect: route.fullPath } })
}

function goToRegister() {
  router.push({ path: '/register', query: { redirect: route.fullPath } })
}

function validateCommentImage(file: File, queuedItems: UploadQueueItem[]): string | null {
  const files = [...queuedItems.map((item) => item.file), file]
  const result = commentService.validateImageFiles(files)
  if (!result.valid) {
    return result.error ? t(result.error) : t('uploader.errors.uploadFailed')
  }

  const singleResult = commentService.validateImageFile(file)
  if (!singleResult.valid) {
    return singleResult.error ? t(singleResult.error) : t('uploader.errors.uploadFailed')
  }

  return null
}

async function uploadCommentImage(
  file: File,
  signal: AbortSignal
): Promise<CommentImageUploadResponse> {
  try {
    return await commentService.uploadImage(file, { signal, skipErrorToast: true })
  } catch (error) {
    if (error instanceof InvalidCommentImageUploadError) {
      throw new Error(t('uploader.errors.uploadFailed'), { cause: error })
    }
    throw error
  }
}

async function deleteCommentImage(item: UploadQueueItem) {
  if (!item.remoteId) return
  await commentService.deleteImage(item.remoteId, { skipErrorToast: true })
}

function handleUploadError(message: string) {
  toastStore.error(message)
}

function handleToolbarAction(action: PlainTextToolAction | 'media') {
  if (action === 'media') {
    showUploader.value = true
    nextTick(() => uploaderRef.value?.openPicker())
    return
  }

  const textarea = textareaRef.value?.el
  const result = applyPlainTextSnippet(
    content.value,
    action,
    textarea?.selectionStart,
    textarea?.selectionEnd
  )
  content.value = result.value
  autoResize()
  focusSelection(result.caretStart, result.caretEnd)
}

async function handleSubmit() {
  if (!canSubmit.value) return
  const submitted = draft.value
  const submittedRevision = uiRevision
  submitted.isSubmitting = true
  const submittedContent = submitted.content
  replyPrefill.value = ''
  try {
    // Once sent, a write must settle even when this form is closed or remounted.
    const result = await commentsStore.addComment(props.postId, {
      content: submittedContent,
      image_ids: successfulImageIds.value,
      ...(props.replyTo ? { parent_id: props.replyTo } : {}),
    })
    if (result.success && submitted.content === submittedContent) submitted.content = ''
    if (disposed || submitted !== draft.value || uiRevision !== submittedRevision) return
    if (result.success) {
      clearDraft()
      toastStore.success(t('comment.submitSuccess'))
      emit('submitted')
      return
    }
    if (result.remainingSeconds) {
      toastStore.error(t('comment.error.rateLimitedWithTime', { seconds: result.remainingSeconds }))
    } else toastStore.error(t(result.error || 'comment.error.addFailed'))
  } catch {
    if (!disposed && submitted === draft.value && uiRevision === submittedRevision)
      toastStore.error(t('comment.error.addFailed'))
  } finally {
    submitted.isSubmitting = false
  }
}

function focus() {
  focusSelection()
}

function setContent(text: string) {
  replyPrefill.value = props.replyTo && text === `@${props.replyToUsername} ` ? text : ''
  content.value = text
  autoResize()
}

defineExpose({ focus, setContent })
</script>

<style scoped>
.comment-form {
  margin-block-end: var(--spacing-4);
}

.login-prompt {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--spacing-4);
  padding-block: var(--spacing-5);
  padding-inline: var(--spacing-5);
}

.prompt-icon-wrap {
  inline-size: 3.25rem;
  block-size: 3.25rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0.0625rem solid var(--surface-paper-border);
  border-radius: 1.2rem;
  background: color-mix(in srgb, var(--surface-paper-bg) 82%, rgba(255, 255, 255, 0.42));
}

.prompt-icon {
  color: var(--surface-paper-ink-soft);
}

.prompt-text {
  display: grid;
  gap: var(--spacing-1);
  min-inline-size: 0;
}

.prompt-title {
  margin: 0;
  font-size: var(--text-base);
  font-weight: var(--font-semibold);
  color: var(--surface-paper-ink);
}

.prompt-desc {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.55;
  color: var(--surface-paper-ink-soft);
}

.prompt-actions,
.form-actions,
.form-footer__status {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
}

.form-editor {
  min-block-size: 7.25rem;
}

.comment-textarea {
  min-block-size: 7.25rem;
  max-block-size: 18rem;
  resize: none;
  border: 0;
  background: transparent;
  box-shadow: none;
  padding: 0;
  line-height: 1.7;
  color: var(--color-text-primary);
}

.comment-textarea::placeholder {
  color: color-mix(in srgb, var(--color-text-tertiary) 82%, transparent);
}

.comment-textarea:hover:not(:disabled):not(.ui-textarea--readonly),
.comment-textarea:focus {
  min-block-size: 7.25rem;
  border: 0;
  background: transparent;
  box-shadow: none;
}

.comment-uploader {
  margin-top: -0.125rem;
}

.form-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-3);
  width: 100%;
}

.form-footer__note {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.composer-chip {
  display: inline-flex;
  align-items: center;
  min-block-size: 1.65rem;
  padding-inline: 0.625rem;
  border-radius: 999rem;
  background: rgba(var(--color-primary-rgb), 0.08);
  color: var(--color-primary);
  font-size: var(--text-xs);
  font-weight: var(--font-medium);
}

@media (max-width: 48rem) {
  .login-prompt {
    grid-template-columns: auto minmax(0, 1fr);
    align-items: start;
  }

  .prompt-actions,
  .form-footer,
  .form-footer__status,
  .form-actions {
    flex-wrap: wrap;
  }

  .form-footer {
    align-items: center;
  }

  .comment-textarea {
    min-block-size: 6rem;
  }

  .prompt-btn,
  .form-actions > * {
    inline-size: auto;
  }
}

@media (max-width: 30rem) {
  .login-prompt {
    grid-template-columns: 1fr;
  }

  .prompt-actions,
  .form-footer {
    flex-direction: column;
    align-items: stretch;
  }

  .prompt-btn,
  .form-actions > * {
    inline-size: 100%;
  }
}
</style>
