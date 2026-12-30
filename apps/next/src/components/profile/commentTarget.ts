import { getContractResourceId } from '@/utils/contractResourceId'

interface CommentSource {
  post_uuid?: string
  post_id?: string
  comment_id?: string
  id?: string
}

export function getCommentTarget(item: CommentSource) {
  const postId = getContractResourceId(item.post_uuid) ?? getContractResourceId(item.post_id)
  if (!postId) return null

  const commentId = getContractResourceId(item.comment_id ?? item.id)
  return commentId ? `/post/${postId}#comment-${commentId}` : `/post/${postId}`
}
