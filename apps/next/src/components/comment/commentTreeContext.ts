import type { ComputedRef, InjectionKey } from 'vue'

export interface CommentTreeContext {
  onDeleted: (commentId: string) => void
  onReplySubmitted: (parentId: string) => void
  trackReplyDraft: (active: ComputedRef<boolean>) => () => void
}

export const commentTreeContextKey: InjectionKey<CommentTreeContext> =
  Symbol('comment-tree-context')
