import {
  computed,
  nextTick,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  shallowRef,
  watch,
  type Ref,
} from 'vue'
import type { DiscussionCategory, PostReference } from '@/api/discussionService'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { generateUUID } from '@/utils/crypto'
import {
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
} from '@/services/authSessionScope'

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
const MAX_DRAFT_LENGTH = 60000
// A supported text character can expand to six characters in JSON (for example U+0001).
const MAX_ENCODED_DRAFT_LENGTH = MAX_DRAFT_LENGTH * 6

// Keep over-limit form input editable; only pathological tags must not block the rest of a draft.
const draftTag = (tag: string, fallbackLimit: number) =>
  tag.length > MAX_DRAFT_LENGTH ? tag.slice(0, fallbackLimit) : tag

function draftTextLength(value: unknown): number {
  let textLength = 0
  const structure = JSON.stringify(value, (_key, field: unknown) => {
    if (typeof field !== 'string') return field
    textLength += field.length
    return ''
  })
  return structure.length + textLength
}

interface DraftRevision {
  stored?: string
}
interface Publication {
  owner: string
  editor: symbol
  revision: DraftRevision
  cleared?: 'idle' | 'failed'
  removedRaw?: string
}

// Reopening either composer surface must not submit the same draft twice.
const publishing = shallowRef<Publication | null>(null)
const unsubscribe = subscribeAuthSessionScope(() => {
  publishing.value = null
})
if (import.meta.hot) import.meta.hot.dispose(unsubscribe)

function removePublishedDraft(request: Publication): 'idle' | 'failed' {
  const raw = request.revision.stored
  if (!raw) return 'idle'
  try {
    const key = draftKey(request.owner)
    if (localStorage.getItem(key) === raw) {
      localStorage.removeItem(key)
      request.removedRaw = raw
    }
    return 'idle'
  } catch {
    return 'failed'
  }
}

export function decodeDiscussionDraft(
  raw: string | null,
  now = Date.now()
): DiscussionDraft | null {
  if (!raw || raw.length > MAX_ENCODED_DRAFT_LENGTH) return null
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
    if (draftTextLength(value) > MAX_DRAFT_LENGTH) return null
    return {
      title: value.title.slice(0, 200),
      content: value.content,
      tagInput: typeof value.tagInput === 'string' ? draftTag(value.tagInput, 200) : '',
      category: ['general', 'question', 'sharing', 'feedback'].includes(value.category)
        ? value.category
        : 'general',
      tags: Array.isArray(value.tags)
        ? value.tags
            .filter((tag: unknown): tag is string => typeof tag === 'string')
            .slice(0, 5)
            .map((tag: string) => draftTag(tag, 100))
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
            .map((post: PostReference) => ({
              id: post.id.slice(0, 100),
              title: post.title.slice(0, 200),
            }))
        : [],
    }
  } catch {
    return null
  }
}

export function useDiscussionDraft(
  userId: () => string | undefined,
  fields: Fields,
  shouldPreserve = () => false,
  beforeFlush = () => {}
) {
  const status = ref<'idle' | 'pending' | 'saved' | 'failed'>('idle')
  const undoDraft = ref<DiscussionDraft | null>(null)
  let owner: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let hydrating = false
  let editRevision = 0
  let needsFlush = false
  let persistedRaw: string | null = null
  let conflictingRaw: string | null | undefined
  let isUnmounted = false
  let revision: DraftRevision = {}
  const editor = Symbol('discussion-draft-editor')
  let pendingPublicationCleanup: Publication | null = null
  let observedPublication = publishing.value
  let editRevisionAtPublication = editRevision
  const isSubmitting = computed(() => !!publishing.value && publishing.value.owner === userId())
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
      value.value.selectedPosts.length ||
      value.value.category !== 'general'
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
  function markDirty() {
    editRevision++
    revision = {}
    needsFlush = true
  }
  function save() {
    cancel()
    if (!needsFlush || !owner || typeof window === 'undefined') return
    try {
      const key = draftKey(owner)
      const current = localStorage.getItem(key)
      if (hasDraft.value) {
        const expected = conflictingRaw === undefined ? persistedRaw : conflictingRaw
        if (current !== expected) {
          // Only a new edit may replace this revision. Discard still belongs to persistedRaw.
          conflictingRaw = current
          needsFlush = false
          status.value = 'failed'
          return
        }
        const record = {
          ...value.value,
          title: value.value.title.slice(0, 200),
          tagInput: draftTag(value.value.tagInput, 200),
          tags: value.value.tags.slice(0, 5).map((tag) => draftTag(tag, 100)),
          selectedPosts: value.value.selectedPosts.map(({ id, title }) => ({
            id: id.slice(0, 100),
            title: title.slice(0, 200),
          })),
          version: 1,
          savedAt: Date.now(),
          // Equal text and timestamps can still belong to different edits or editor instances.
          revisionId: generateUUID(),
        }
        const raw = JSON.stringify(record)
        if (raw.length > MAX_ENCODED_DRAFT_LENGTH || draftTextLength(record) > MAX_DRAFT_LENGTH)
          throw new RangeError('Discussion draft too large')
        localStorage.setItem(key, raw)
        persistedRaw = raw
        revision.stored = raw
      } else {
        if (current === persistedRaw) localStorage.removeItem(key)
        persistedRaw = null
      }
      conflictingRaw = undefined
      needsFlush = false
      status.value = hasDraft.value ? 'saved' : 'idle'
    } catch {
      needsFlush = true
      status.value = 'failed'
    }
  }
  function flush() {
    const cleanup = pendingPublicationCleanup
    if (cleanup && cleanup.owner === owner) {
      const result = removePublishedDraft(cleanup)
      if (result === 'idle') {
        pendingPublicationCleanup = null
        if (!hasDraft.value) status.value = 'idle'
      }
    }
    beforeFlush()
    if (needsFlush) save()
  }
  function flushBeforeClose() {
    if (needsFlush) return save()
    // Retry a failed read, but only a new edit may resolve a known conflict.
    if (!owner || !hasDraft.value || conflictingRaw !== undefined) return
    try {
      const current = localStorage.getItem(draftKey(owner))
      if (current === persistedRaw) {
        status.value = 'saved'
        return
      }
      conflictingRaw = current
    } catch {
      // Without a readable copy, the editor may be the only place left with these edits.
    }
    status.value = 'failed'
  }
  function flushWhenHidden() {
    if (document.visibilityState === 'hidden') flush()
  }
  function switchOwner(next: string | undefined) {
    // Cleanup retries belong to the session that published the exact stored record.
    pendingPublicationCleanup = null
    flush()
    owner = next
    revision = {}
    editRevision = 0
    persistedRaw = null
    conflictingRaw = undefined
    needsFlush = false
    undoDraft.value = null
    apply(emptyDraft())
    status.value = 'idle'
    if (!owner || typeof window === 'undefined') return
    try {
      const raw = localStorage.getItem(draftKey(owner))
      const draft = decodeDiscussionDraft(raw)
      persistedRaw = raw
      if (draft && raw) {
        revision.stored = raw
        apply(draft)
        status.value = 'saved'
      }
    } catch {
      status.value = 'failed'
    }
  }
  watch(userId, switchOwner, { immediate: true, flush: 'sync' })
  watch(
    value,
    () => {
      if (hydrating) return
      markDirty()
      if (!owner) return
      undoDraft.value = null
      needsFlush = true
      status.value = 'pending'
      cancel()
      timer = setTimeout(save, 350)
    },
    { deep: true, flush: 'sync' }
  )
  function clear() {
    undoDraft.value = hasDraft.value
      ? (JSON.parse(JSON.stringify(value.value)) as DiscussionDraft)
      : null
    apply(emptyDraft())
    markDirty()
    save()
  }
  function restore() {
    if (!undoDraft.value || owner !== userId()) return
    apply(undoDraft.value)
    undoDraft.value = null
    markDirty()
    save()
  }
  function discard() {
    apply(emptyDraft())
    undoDraft.value = null
    markDirty()
    save()
  }
  function beginSubmission() {
    if (isUnmounted || !owner || owner !== userId() || isSubmitting.value) return
    flush()
    const request: Publication = { owner, revision, editor }
    publishing.value = request
    const isCurrent = () =>
      publishing.value === request && owner === request.owner && owner === userId()
    return {
      isActive: () => !isUnmounted && isCurrent(),
      finish(published: boolean) {
        if (publishing.value !== request) return false
        const current = isCurrent()
        if (published && current) {
          request.cleared = removePublishedDraft(request)
          if (request.cleared === 'failed') pendingPublicationCleanup = request
        }
        publishing.value = null
        return current && !isUnmounted
      },
    }
  }
  watch(
    publishing,
    (active, request) => {
      if (active) {
        observedPublication = active
        editRevisionAtPublication = editRevision
      }
      if (!request?.cleared || owner !== request.owner) return
      // The exact published record may have been removed while this editor gained new edits.
      const sameRevision =
        revision === request.revision ||
        (editRevision === 0 && !!revision.stored && revision.stored === request.revision.stored)
      const editedDuringSubmission =
        observedPublication === request && editRevision !== editRevisionAtPublication
      if (
        request.removedRaw &&
        persistedRaw === request.removedRaw &&
        (request.editor === editor || sameRevision || editedDuringSubmission)
      )
        persistedRaw = null
      if (shouldPreserve()) return
      if (
        revision !== request.revision &&
        (editRevision !== 0 || !revision.stored || revision.stored !== request.revision.stored)
      )
        return
      cancel()
      needsFlush = false
      conflictingRaw = undefined
      revision = {}
      undoDraft.value = null
      apply(emptyDraft())
      status.value = request.cleared
    },
    { flush: 'sync' }
  )
  const unregister = registerPrivateSessionReset(() => switchOwner(undefined))
  const unsubscribeSessionScope = subscribeAuthSessionScope((snapshot) => {
    pendingPublicationCleanup = null
    const nextOwner = snapshot.principalId
    if (!nextOwner) return
    void nextTick(() => {
      if (
        isUnmounted ||
        !isAuthSessionSnapshotCurrent(snapshot) ||
        nextOwner !== userId() ||
        owner === nextOwner
      )
        return
      switchOwner(nextOwner)
    })
  })
  onMounted(() => {
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', flushWhenHidden)
  })
  onDeactivated(flush)
  onBeforeUnmount(() => {
    isUnmounted = true
    flush()
    cancel()
    unregister()
    unsubscribeSessionScope()
    window.removeEventListener('pagehide', flush)
    document.removeEventListener('visibilitychange', flushWhenHidden)
  })
  return {
    status,
    hasDraft,
    isSubmitting,
    beginSubmission,
    get editRevision() {
      return editRevision
    },
    canUndo: computed(() => undoDraft.value !== null),
    flush,
    flushBeforeClose,
    clear,
    restore,
    discard,
  }
}
