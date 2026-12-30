import {
  computed,
  inject,
  provide,
  shallowReactive,
  watchEffect,
  type InjectionKey,
  type Ref,
} from 'vue'

type DraftKind = 'comment' | 'reply' | 'sendingReply'
const draftsKey: InjectionKey<Map<symbol, DraftKind>> = Symbol('comment-drafts')

export function provideCommentDrafts() {
  const drafts = shallowReactive(new Map<symbol, DraftKind>())
  provide(draftsKey, drafts)
  return {
    hasCommentDrafts: computed(() => drafts.size > 0),
    hasReplyDrafts: computed(() => [...drafts.values()].includes('reply')),
    isSendingReply: computed(() => [...drafts.values()].includes('sendingReply')),
  }
}

export function useCommentDraft(
  dirty: Ref<boolean>,
  parentId: () => string | undefined,
  submitting: Ref<boolean>
) {
  const drafts = inject(draftsKey, null)
  if (!drafts) return
  // Several editors can reply to the same root, so track each mounted form independently.
  const editor = Symbol()
  watchEffect((onCleanup) => {
    if (!dirty.value) return
    drafts.set(editor, !parentId() ? 'comment' : submitting.value ? 'sendingReply' : 'reply')
    onCleanup(() => drafts.delete(editor))
  })
}
