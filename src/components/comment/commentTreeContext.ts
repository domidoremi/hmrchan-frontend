import type { InjectionKey } from 'vue'

export interface CommentTreeContext {
  readonly readSignal?: AbortSignal | undefined
  onDeleted: (commentId: string) => void
  onReplySubmitted: (parentId: string) => void
  registerDraft?: (check: () => boolean) => () => void
}

export const commentTreeContextKey: InjectionKey<CommentTreeContext> =
  Symbol('comment-tree-context')
