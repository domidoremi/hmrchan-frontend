import {
  computed,
  nextTick,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  watch,
  type Ref,
} from 'vue'
import type { DiscussionCategory, PostReference } from '@/api/discussionService'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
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

export function decodeDiscussionDraft(
  raw: string | null,
  now = Date.now()
): DiscussionDraft | null {
  if (!raw || raw.length > MAX_DRAFT_LENGTH) return null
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
    return {
      title: value.title.slice(0, 200),
      content: value.content,
      tagInput: typeof value.tagInput === 'string' ? value.tagInput : '',
      category: ['general', 'question', 'sharing', 'feedback'].includes(value.category)
        ? value.category
        : 'general',
      tags: Array.isArray(value.tags)
        ? value.tags.filter((tag: unknown) => typeof tag === 'string').slice(0, 5)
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

export function useDiscussionDraft(userId: () => string | undefined, fields: Fields) {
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
  function save() {
    cancel()
    if (!owner || typeof window === 'undefined') return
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
        const raw = JSON.stringify({
          ...value.value,
          selectedPosts: value.value.selectedPosts.map(({ id, title }) => ({ id, title })),
          version: 1,
          savedAt: Date.now(),
        })
        if (raw.length > MAX_DRAFT_LENGTH) throw new RangeError('Discussion draft too large')
        localStorage.setItem(key, raw)
        persistedRaw = raw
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
    flush()
    owner = next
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
      if (draft) {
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
      editRevision++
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
    save()
  }
  function restore() {
    if (!undoDraft.value || owner !== userId()) return
    apply(undoDraft.value)
    undoDraft.value = null
    save()
  }
  function discard() {
    apply(emptyDraft())
    undoDraft.value = null
    save()
  }
  const unregister = registerPrivateSessionReset(() => switchOwner(undefined))
  const unsubscribeSessionScope = subscribeAuthSessionScope((snapshot) => {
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
