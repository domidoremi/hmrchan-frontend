import { computed, onBeforeUnmount, onDeactivated, onMounted, ref, watch, type Ref } from 'vue'
import type { DiscussionCategory, PostReference } from '@/api/discussionService'
import { captureAuthSessionSnapshot } from '@/services/authSessionScope'
import { registerPrivateSessionReset } from '@/services/privateSessionState'

export interface DiscussionDraft {
  title: string
  content: string
  tagInput: string
  tags: string[]
  selectedPosts: PostReference[]
  category: DiscussionCategory
}
type Fields = { [K in keyof DiscussionDraft]: Ref<DiscussionDraft[K]> }
const emptyDraft = (): DiscussionDraft => ({
  title: '',
  content: '',
  tagInput: '',
  tags: [],
  selectedPosts: [],
  category: 'general',
})
const draftKey = (owner: string) => `momichan:discussion-draft:v1:${owner}`
const MAX_AGE = 30 * 24 * 60 * 60 * 1000
// JSON escaping can expand the bounded fields to over 74,000 characters.
const MAX_SERIALIZED_LENGTH = 80000

function normalizeDiscussionDraft(value: DiscussionDraft): DiscussionDraft {
  return {
    title: value.title.slice(0, 200),
    content: value.content.slice(0, 10000),
    tagInput: typeof value.tagInput === 'string' ? value.tagInput.slice(0, 200) : '',
    category: ['general', 'question', 'sharing', 'feedback'].includes(value.category)
      ? value.category
      : 'general',
    tags: Array.isArray(value.tags)
      ? value.tags
          .filter((tag: unknown) => typeof tag === 'string')
          .slice(0, 5)
          .map((tag: string) => tag.slice(0, 100))
      : [],
    selectedPosts: Array.isArray(value.selectedPosts)
      ? value.selectedPosts
          .filter(
            (post: unknown): post is PostReference =>
              !!post &&
              typeof post === 'object' &&
              'id' in post &&
              typeof post.id === 'string' &&
              'title' in post &&
              typeof post.title === 'string'
          )
          .slice(0, 5)
          .map((post: PostReference) => ({
            id: post.id.slice(0, 100),
            title: post.title.slice(0, 200),
          }))
      : [],
  }
}

export function decodeDiscussionDraft(
  raw: string | null,
  now = Date.now()
): DiscussionDraft | null {
  if (!raw || raw.length > MAX_SERIALIZED_LENGTH) return null
  try {
    const value = JSON.parse(raw)
    if (
      value.version !== 1 ||
      !Number.isFinite(value.savedAt) ||
      now - value.savedAt > MAX_AGE ||
      value.savedAt > now + 60000
    )
      return null
    if (typeof value.title !== 'string' || typeof value.content !== 'string') return null
    return normalizeDiscussionDraft(value)
  } catch {
    return null
  }
}

export function useDiscussionDraft(
  userId: () => string | undefined,
  fields: Fields,
  syncComposingDraft?: () => boolean,
  invalidateComposingDraft?: () => void
) {
  const status = ref<'idle' | 'pending' | 'saved' | 'failed'>('idle')
  const undoDraft = ref<DiscussionDraft | null>(null)
  let owner: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let hydrating = false
  // undefined means no pending edit; null means the draft was absent when editing began.
  let editBase: string | null | undefined
  let persistedRaw: string | null | undefined
  let publishedCleanup: { owner: string; raw: string | null } | undefined
  const value = computed<DiscussionDraft>(() => ({
    title: fields.title.value,
    content: fields.content.value,
    tagInput: fields.tagInput.value,
    tags: fields.tags.value,
    selectedPosts: fields.selectedPosts.value,
    category: fields.category.value,
  }))
  const hasDraft = computed(() =>
    Boolean(
      value.value.title ||
      value.value.content ||
      value.value.tagInput ||
      value.value.tags.length ||
      value.value.selectedPosts.length
    )
  )
  function cancel() {
    clearTimeout(timer)
    timer = undefined
  }
  function apply(draft: DiscussionDraft) {
    hydrating = true
    fields.title.value = draft.title
    fields.content.value = draft.content
    fields.tagInput.value = draft.tagInput
    fields.tags.value = [...draft.tags]
    fields.selectedPosts.value = [...draft.selectedPosts]
    fields.category.value = draft.category
    hydrating = false
  }
  function beginEdit() {
    if (!owner || typeof window === 'undefined') return
    try {
      editBase = localStorage.getItem(draftKey(owner))
    } catch {
      // A transient read failure must not authorize replacing an unknown draft.
      editBase = persistedRaw ?? null
    }
  }
  function save() {
    cancel()
    if (!owner || typeof window === 'undefined') return
    try {
      if (publishedCleanup) {
        const key = draftKey(publishedCleanup.owner)
        if (localStorage.getItem(key) === publishedCleanup.raw) {
          localStorage.removeItem(key)
          persistedRaw = null
        }
        publishedCleanup = undefined
        status.value = 'idle'
        return
      }
      syncComposingDraft?.()
      if (editBase === undefined) return
      const key = draftKey(owner)
      if (localStorage.getItem(key) !== editBase) {
        // Another editor saved or published during the debounce. Only a fresh edit can retry.
        editBase = undefined
        status.value = 'failed'
        return
      }
      const raw = hasDraft.value
        ? JSON.stringify({
            ...normalizeDiscussionDraft(value.value),
            version: 1,
            savedAt: Date.now(),
          })
        : null
      if (raw === null) localStorage.removeItem(key)
      else localStorage.setItem(key, raw)
      persistedRaw = raw
      editBase = undefined
      status.value = hasDraft.value ? 'saved' : 'idle'
    } catch {
      status.value = 'failed'
    }
  }
  watch(
    userId,
    (next) => {
      if (owner) save()
      owner = next
      persistedRaw = undefined
      publishedCleanup = undefined
      invalidateComposingDraft?.()
      editBase = undefined
      undoDraft.value = null
      apply(emptyDraft())
      status.value = 'idle'
      if (!owner || typeof window === 'undefined') return
      try {
        const raw = localStorage.getItem(draftKey(owner))
        persistedRaw = raw
        const draft = decodeDiscussionDraft(raw)
        if (draft) {
          apply(draft)
          status.value = 'saved'
        }
      } catch {
        status.value = 'failed'
      }
    },
    { immediate: true, flush: 'sync' }
  )
  watch(
    value,
    () => {
      if (hydrating || !owner) return
      publishedCleanup = undefined
      if (editBase === undefined) beginEdit()
      undoDraft.value = null
      status.value = 'pending'
      cancel()
      timer = setTimeout(save, 350)
    },
    { deep: true, flush: 'sync' }
  )
  function clear() {
    invalidateComposingDraft?.()
    publishedCleanup = undefined
    undoDraft.value = hasDraft.value
      ? (JSON.parse(JSON.stringify(value.value)) as DiscussionDraft)
      : null
    apply(emptyDraft())
    // Clear and undo only own the version this editor loaded or last saved.
    editBase = persistedRaw ?? null
    save()
  }
  function restore() {
    if (!undoDraft.value || owner !== userId()) return
    invalidateComposingDraft?.()
    publishedCleanup = undefined
    apply(undoDraft.value)
    undoDraft.value = null
    editBase = persistedRaw ?? null
    save()
  }
  function discard() {
    invalidateComposingDraft?.()
    publishedCleanup = undefined
    apply(emptyDraft())
    undoDraft.value = null
    beginEdit()
    save()
  }
  function discardPublished() {
    invalidateComposingDraft?.()
    apply(emptyDraft())
    undoDraft.value = null
    editBase = undefined
    publishedCleanup =
      owner && persistedRaw !== undefined ? { owner, raw: persistedRaw } : undefined
    status.value = 'idle'
    save()
  }
  const unregister = registerPrivateSessionReset(() => {
    save()
    invalidateComposingDraft?.()
    // The scope changes before the store, and a renewed account ID won't retrigger the watcher.
    if (owner && owner === captureAuthSessionSnapshot().principalId) return
    owner = undefined
    persistedRaw = undefined
    publishedCleanup = undefined
    editBase = undefined
    apply(emptyDraft())
    undoDraft.value = null
    status.value = 'idle'
  })
  onMounted(() => window.addEventListener('pagehide', save))
  onDeactivated(save)
  onBeforeUnmount(() => {
    save()
    cancel()
    unregister()
    window.removeEventListener('pagehide', save)
  })
  return {
    status,
    hasDraft,
    canUndo: computed(() => undoDraft.value !== null),
    clear,
    restore,
    discard,
    discardPublished,
  }
}
