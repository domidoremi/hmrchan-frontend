import {
  computed,
  inject,
  provide,
  shallowReactive,
  watchEffect,
  type InjectionKey,
  type Ref,
} from 'vue'

const draftsKey: InjectionKey<Set<symbol>> = Symbol('comment-drafts')

export function provideCommentDrafts() {
  const drafts = shallowReactive(new Set<symbol>())
  provide(draftsKey, drafts)
  return computed(() => drafts.size > 0)
}

export function useCommentDraft(dirty: Ref<boolean>) {
  const drafts = inject(draftsKey, null)
  if (!drafts) return
  // Several editors can reply to the same root, so track each mounted form independently.
  const editor = Symbol()
  watchEffect((onCleanup) => {
    if (!dirty.value) return
    drafts.add(editor)
    onCleanup(() => drafts.delete(editor))
  })
}
