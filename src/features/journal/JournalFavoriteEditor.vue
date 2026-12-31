<template>
  <dialog
    ref="dialog"
    class="journal-favorite-editor"
    aria-labelledby="edit-favorite-title"
    @keydown.stop
    @cancel.prevent="cancel"
  >
    <form @submit.prevent="save" @input="submitError = ''">
      <header>
        <h2 id="edit-favorite-title">{{ t('favorites.editTitle') }}</h2>
        <p>{{ title }}</p>
      </header>
      <label>
        <span>{{ t('favorites.folderLabel') }}</span>
        <input
          v-model="folder"
          v-on="folderEvents"
          autofocus
          list="favorite-folder-options"
          autocomplete="off"
          aria-describedby="favorite-folder-hint"
          :readonly="saving"
          :placeholder="t('favorites.folderPlaceholder')"
        />
        <datalist id="favorite-folder-options">
          <option v-for="name in folderNames" :key="name" :value="name" />
        </datalist>
        <small id="favorite-folder-hint">{{ t('favorites.folderHint') }}</small>
      </label>
      <label>
        <span>{{ t('favorites.notesLabel') }}</span>
        <textarea
          v-model="notes"
          v-on="notesEvents"
          rows="4"
          autocomplete="off"
          :readonly="saving"
          :placeholder="t('favorites.notesPlaceholder')"
        />
      </label>
      <p v-if="!saving && (problem || submitError)" role="alert">{{ t(problem || submitError) }}</p>
      <footer>
        <button class="button button-outline" type="button" :aria-disabled="saving" @click="cancel">
          {{ t('common.cancel') }}
        </button>
        <button
          class="button button-dark"
          type="submit"
          :disabled="!saving && (composing || !dirty || Boolean(problem))"
          :aria-disabled="saving"
          :aria-busy="saving"
        >
          {{
            t(
              saving
                ? 'favorites.saving'
                : submitError === 'favorites.updateFailed'
                  ? 'common.retry'
                  : 'common.save'
            )
          }}
        </button>
      </footer>
    </form>
  </dialog>
</template>
<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, useTemplateRef, type Ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { defaultWindow, useEventListener } from '@vueuse/core'
import type { FavoriteResponse, FavoriteUpdateRequest } from '@/api/favoriteService'
import { useFavoritesStore } from '@/stores'
import { matchesPublicId, publicIdKey } from '@/types/publicId'
import { useUpdateBlocker } from '@/utils/app-update/updateBlockers'
import { generateUUID } from '@/utils/crypto'
import { createTextComposition } from '@/utils/textComposition'
import { journalSavesKey, useJournal } from './context'
import { announceFavorite, journalFavoriteFeedback } from './feedback'

const props = defineProps<{ item: FavoriteResponse; title: string }>()
const emit = defineEmits<{ close: []; refreshFolders: [] }>()
const { t } = useI18n({ useScope: 'global' })
const runtime = useJournal()
const favorites = useFavoritesStore()
const { pending, capture, latestChanges } = inject(journalSavesKey)!
const currentSession = capture()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const { id, post_id: postId, folder_name: oldFolder, notes: oldNotes } = props.item
const key = publicIdKey(postId)
const initialChange = latestChanges.get(key)
const folder = ref(oldFolder ?? '')
const notes = ref(oldNotes ?? '')
const composing = ref(false)
// Enter can trigger change and submit while the IME still owns the text.
function compositionEvents(field: Ref<string>) {
  const { handle } = createTextComposition(
    () => {
      composing.value = true
    },
    (value, resumed) => {
      if (!resumed) return
      field.value = value
      composing.value = false
    }
  )
  return { compositionstart: handle, input: handle, compositionend: handle, blur: handle }
}
const folderEvents = compositionEvents(folder)
const notesEvents = compositionEvents(notes)
const saving = ref(false)
const submitError = ref<'' | 'favorites.editTooLarge' | 'favorites.updateFailed'>('')
const changed = ref(false)
const folderNames = computed(() =>
  favorites.folders.map((item) => item.folder_name).filter(Boolean)
)
// If a response was lost, even restoring the original text may require another write.
const unconfirmed = ref<FavoriteUpdateRequest>({})
const patch = computed<FavoriteUpdateRequest>(() => {
  const data: FavoriteUpdateRequest = {}
  if (folder.value !== (oldFolder ?? '') || unconfirmed.value.folder_name !== undefined)
    data.folder_name = folder.value || (oldFolder === '' ? '' : null)
  if (notes.value !== (oldNotes ?? '') || unconfirmed.value.notes !== undefined)
    data.notes = notes.value || (oldNotes === '' ? '' : null)
  return data
})
const dirty = computed(() => composing.value || Object.keys(patch.value).length > 0)
const problem = computed(() => {
  const row = favorites.items.find((entry) => matchesPublicId(entry.id, id))
  if (
    changed.value ||
    !row ||
    !matchesPublicId(row.post_id, postId) ||
    row.folder_name !== oldFolder ||
    row.notes !== oldNotes
  )
    return 'favorites.changed'
  const data = patch.value
  if (data.folder_name && Array.from(data.folder_name).length > 100)
    return 'favorites.folderTooLong'
  if (
    Object.values(data).some(
      (value) => value && (value.includes('\0') || /\p{Surrogate}/u.test(value))
    )
  )
    return 'favorites.invalidText'
  return submitError.value === 'favorites.editTooLarge' ? submitError.value : ''
})
function canClose() {
  return !saving.value && (!dirty.value || window.confirm(t('favorites.discardChanges')))
}
function cancel() {
  if (canClose()) emit('close')
}
const removeGuard = useRouter().beforeResolve(
  (to, from) =>
    to.fullPath === from.fullPath ||
    !currentSession() ||
    to.name === 'login' ||
    to.name === 'session-unavailable' ||
    canClose()
)
useUpdateBlocker('journal-favorite-editor', dirty)
useEventListener(
  () => (dirty.value ? defaultWindow : null),
  'beforeunload',
  (event) => event.preventDefault()
)
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => {
  removeGuard()
  dialog.value?.close()
})

let lastAttempt: { body: string; idempotencyKey: string } | undefined
async function save() {
  if (composing.value) return
  if (!dirty.value || problem.value || saving.value || pending.has(key) || !currentSession()) return
  if (latestChanges.get(key) !== initialChange) {
    changed.value = true
    return
  }
  const data = patch.value
  const body = JSON.stringify(data)
  // The API limits the whole JSON request, including escaped text, to 1 MiB.
  if (new TextEncoder().encode(body).byteLength > 1024 * 1024) {
    submitError.value = 'favorites.editTooLarge'
    return
  }
  // Retry lost responses with the same key; never replay a different edit under that key.
  if (lastAttempt?.body !== body) lastAttempt = { body, idempotencyKey: generateUUID() }
  saving.value = true
  submitError.value = ''
  pending.add(key)
  try {
    const result = await favorites.updateFavorite(id, data, {
      ...journalFavoriteFeedback,
      idempotencyKey: lastAttempt.idempotencyKey,
    })
    if (!currentSession() || !dialog.value) return
    changed.value = latestChanges.get(key) !== initialChange
    if (!result.success || changed.value) {
      unconfirmed.value = data
      submitError.value = 'favorites.updateFailed'
      return
    }
    announceFavorite(postId, true)
    const receipt = result.data
    if (
      data.folder_name !== undefined ||
      (receipt?.folder_name !== undefined && receipt.folder_name !== oldFolder)
    )
      emit('refreshFolders')
    // A replay returns the latest metadata, which may supersede our saved edit.
    if (
      (['folder_name', 'notes'] as const).some(
        (field) =>
          data[field] !== undefined &&
          receipt?.[field] !== undefined &&
          receipt[field] !== data[field]
      )
    ) {
      changed.value = true
      return
    }
    emit('close')
    runtime.value?.UI.toast(t('favorites.updated'), undefined, { type: 'success' })
  } finally {
    if (currentSession()) pending.delete(key)
    saving.value = false
  }
}
</script>
<style scoped>
:global(body:has(.journal-favorite-editor[open])) {
  overflow: hidden;
}
.journal-favorite-editor {
  inline-size: min(30rem, calc(100vw - 2rem));
  max-block-size: calc(100dvh - 2rem);
  padding: 0;
  margin: auto;
  border: 1px solid var(--line);
  border-radius: 1rem;
  color: var(--ink);
  background: var(--paper);
  overscroll-behavior: contain;
  overflow-wrap: anywhere;
}
.journal-favorite-editor::backdrop {
  background: #101820b3;
}
form,
label {
  display: grid;
  gap: 0.5rem;
  min-inline-size: 0;
}
form {
  gap: 1.25rem;
  padding: clamp(1rem, 4vw, 1.5rem);
}
h2 {
  font-size: 1.25rem;
  font-weight: 600;
}
p,
small {
  color: var(--muted);
  line-height: 1.6;
  font-size: 0.875rem;
}
header p {
  max-block-size: 4.8em;
  overflow: auto;
}
label span {
  font-size: 0.9375rem;
}
label :is(input, textarea) {
  inline-size: 100%;
  min-inline-size: 0;
  min-block-size: 44px;
  padding: 0.625rem;
  font: inherit;
  font-size: max(1rem, 16px);
  resize: vertical;
  background: var(--paper);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 0.5rem;
}
footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.75rem;
}
footer .button {
  min-block-size: 44px;
}
</style>
