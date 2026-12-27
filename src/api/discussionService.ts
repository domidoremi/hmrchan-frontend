import { apiClient, type CursorCollectionResponse, type RequestConfig } from './client'
import { matchesPublicId } from '@/types/publicId'

export interface DiscussionAuthor {
  id: string
  username: string
  avatar_url?: string | null
  is_admin?: boolean
  is_verified?: boolean
}

export interface PostReference {
  id: string
  title: string
  media_id?: string | null
  media_type?: string | null
  stream_url?: string | null
  thumbnail_url?: string | null
  author_name?: string
}

export type DiscussionCategory = 'general' | 'question' | 'sharing' | 'feedback'

export interface Discussion {
  id: string
  title: string
  content: string
  category: DiscussionCategory
  author: DiscussionAuthor
  referenced_post?: PostReference | null
  tags: string[]
  view_count: number
  likes_count: number
  like_count?: number
  comments_count: number
  comment_count?: number
  is_liked?: boolean
  is_pinned?: boolean
  is_closed?: boolean
  created_at: string
  updated_at?: string | null
  last_activity_at?: string
}

export interface DiscussionComment {
  id: string
  discussion_id: string
  content: string
  user: DiscussionAuthor
  parent_id?: string | null
  like_count: number
  reply_count: number
  likes_count?: number
  replies_count?: number
  is_liked?: boolean
  is_pinned?: boolean
  is_featured?: boolean
  created_at: string
  updated_at?: string | null
  replies?: DiscussionComment[]
}

export interface CreateDiscussionRequest {
  title: string
  content: string
  category: DiscussionCategory
  tags?: string[]
  referenced_post_id?: string
}

export interface UpdateDiscussionRequest {
  title?: string
  content?: string
  category?: DiscussionCategory
  tags?: string[]
  is_closed?: boolean
  referenced_post_id?: string | null
}

export interface CreateCommentRequest {
  content: string
  parent_id?: string
}

export class UnconfirmedDiscussionCommentError extends Error {}

export interface ListDiscussionsParams {
  limit?: number
  cursor?: string | null
}

export interface ListDiscussionCommentsParams {
  limit?: number
  cursor?: string | null
}

export interface GetDiscussionCommentsOptions {
  limit?: number
  cursor?: string | null
}

export interface DiscussionCommentThreadResponse {
  discussion_id: string
  thread: DiscussionComment[]
  depth: number

  root_comment?: DiscussionComment
}

export type DiscussionListResponse = CursorCollectionResponse<Discussion>
export type DiscussionCommentListResponse = CursorCollectionResponse<DiscussionComment>

export interface GetDiscussionCommentRepliesOptions {
  limit?: number
  cursor?: string | null
  /** Expected owner for validation only; the endpoint is scoped by comment ID. */
  discussionId?: string
}

const toNumber = (value: unknown, fallback = 0) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

const toString = (value: unknown) => {
  if (value === null || value === undefined) return ''
  return String(value)
}

function normalizeDiscussionAuthor(raw: unknown): DiscussionAuthor {
  const data = (raw || {}) as Record<string, unknown>
  return {
    id: toString(data['id'] ?? data['user_id'] ?? ''),
    username: toString(data['username'] ?? data['name'] ?? 'Anonymous'),
    avatar_url: (data['avatar_url'] as string | null | undefined) ?? null,
    is_admin: Boolean(data['is_admin']),
    is_verified: Boolean(data['is_verified']),
  }
}

function normalizePostReference(raw: unknown): PostReference {
  const data = (raw || {}) as Record<string, unknown>
  return {
    id: toString(data['id'] ?? data['post_id'] ?? data['uuid'] ?? ''),
    title: toString(data['title'] ?? ''),
    media_id: (data['media_id'] as string | null | undefined) ?? null,
    media_type: (data['media_type'] as string | null | undefined) ?? null,
    stream_url: (data['stream_url'] as string | null | undefined) ?? null,
    thumbnail_url: (data['thumbnail_url'] as string | null | undefined) ?? null,
    author_name: toString(data['author_name'] ?? data['author'] ?? ''),
  }
}

function normalizeDiscussion(raw: unknown): Discussion {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid discussion item')
  }
  const data = (raw || {}) as Record<string, unknown>
  const id = toString(data['uuid'] ?? data['id'] ?? '')
  if (!id.trim()) throw new Error('Invalid discussion item')
  const author = normalizeDiscussionAuthor(data['author'] ?? data['user'] ?? {})
  const likeCount = toNumber(data['likes_count'] ?? data['like_count'])
  const commentCount = toNumber(data['comments_count'] ?? data['comment_count'])

  return {
    id,
    title: toString(data['title'] ?? ''),
    content: toString(data['content'] ?? ''),
    category: (data['category'] as DiscussionCategory) ?? 'general',
    author,
    referenced_post: data['referenced_post']
      ? normalizePostReference(data['referenced_post'])
      : null,
    tags: Array.isArray(data['tags']) ? (data['tags'] as string[]) : [],
    view_count: toNumber(data['view_count']),
    likes_count: likeCount,
    like_count: likeCount,
    comments_count: commentCount,
    comment_count: commentCount,
    is_liked: Boolean(data['is_liked']),
    is_pinned: Boolean(data['is_pinned']),
    is_closed: Boolean(data['is_closed']),
    created_at: toString(data['created_at'] ?? ''),
    updated_at: (data['updated_at'] as string | null | undefined) ?? null,
    last_activity_at: toString(data['last_activity_at'] ?? ''),
  }
}

function normalizeCommentId(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value)
  throw new Error('Invalid discussion comment')
}

function normalizeDiscussionComment(
  raw: unknown,
  expectedDiscussionId?: string
): DiscussionComment {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid discussion comment')
  }
  const data = raw as Record<string, unknown>
  const id = normalizeCommentId(data['id'] ?? data['uuid'])
  const discussionId =
    data['discussion_id'] == null ? expectedDiscussionId : normalizeCommentId(data['discussion_id'])
  if (expectedDiscussionId !== undefined && !matchesPublicId(discussionId, expectedDiscussionId)) {
    throw new Error('Invalid discussion comment')
  }
  const likeCount = toNumber(data['like_count'] ?? data['likes_count'])
  const replyCount = toNumber(data['reply_count'] ?? data['replies_count'])
  const replies = Array.isArray(data['replies'])
    ? (data['replies'] as unknown[]).map((item) =>
        normalizeDiscussionComment(item, expectedDiscussionId ?? discussionId)
      )
    : undefined

  return {
    id,
    discussion_id: discussionId ?? '',
    content: toString(data['content'] ?? ''),
    user: normalizeDiscussionAuthor(data['user'] ?? data['author'] ?? {}),
    parent_id: (data['parent_id'] as string | null | undefined) ?? null,
    like_count: likeCount,
    reply_count: replyCount,
    likes_count: likeCount,
    replies_count: replyCount,
    is_liked: Boolean(data['is_liked']),
    is_pinned: Boolean(data['is_pinned']),
    is_featured: Boolean(data['is_featured']),
    created_at: toString(data['created_at'] ?? ''),
    updated_at: (data['updated_at'] as string | null | undefined) ?? null,
    ...(replies === undefined ? {} : { replies }),
  }
}

function normalizeCreatedComment(
  raw: unknown,
  discussionId: string,
  parentId: string | undefined
): DiscussionComment {
  const comment = normalizeDiscussionComment(raw, discussionId)
  const data = raw as Record<string, unknown>
  if (
    typeof data['content'] !== 'string' ||
    !data['content'].trim() ||
    data['discussion_id'] === null
  ) {
    throw new Error('Invalid discussion comment content or discussion')
  }

  // Older responses may omit the parent. An explicit null means a top-level comment.
  const parent = data['parent_id'] === undefined ? parentId : data['parent_id']
  const returnedParent = parent == null ? null : normalizeCommentId(parent)
  if (
    parentId === undefined
      ? returnedParent !== null
      : !matchesPublicId(returnedParent, parentId) || matchesPublicId(comment.id, parentId)
  ) {
    throw new Error('Invalid discussion comment parent')
  }
  return { ...comment, parent_id: returnedParent }
}

function normalizeCursorCollection<R>(
  response: unknown,
  mapper: (item: unknown) => R
): CursorCollectionResponse<R> {
  if (!response || typeof response !== 'object') {
    throw new Error('Invalid discussion page')
  }
  const data = response as Record<string, unknown>
  const items = data['items']
  const hasMore = data['has_more']
  const nextCursor = data['next_cursor']
  if (
    !Array.isArray(items) ||
    typeof hasMore !== 'boolean' ||
    (nextCursor != null && typeof nextCursor !== 'string')
  ) {
    throw new Error('Invalid discussion page')
  }
  let normalizedItems: R[]
  try {
    normalizedItems = items.map((item) => mapper(item))
  } catch {
    throw new Error('Invalid discussion page')
  }
  return {
    items: normalizedItems,
    next_cursor: nextCursor ?? null,
    has_more: hasMore,
  }
}

function buildCursorQuery(params: { limit?: number; cursor?: string | null }): URLSearchParams {
  const query = new URLSearchParams({
    limit: String(params.limit ?? 20),
  })

  if (params.cursor) query.set('cursor', params.cursor)

  return query
}

export const discussionService = {
  async list(
    params: ListDiscussionsParams = {},
    config?: RequestConfig
  ): Promise<DiscussionListResponse> {
    const query = buildCursorQuery(params)

    const data = await apiClient.get<unknown>(`/discussions?${query.toString()}`, config)
    return normalizeCursorCollection(data, normalizeDiscussion)
  },

  async get(discussionId: string, config?: RequestConfig): Promise<Discussion> {
    const data = await apiClient.get<unknown>(`/discussions/${discussionId}`, config)
    const discussion = normalizeDiscussion(data)
    if (!matchesPublicId(discussion.id, discussionId)) throw new Error('Invalid discussion item')
    return discussion
  },

  async create(data: CreateDiscussionRequest, config?: RequestConfig): Promise<Discussion> {
    const response = await apiClient.post<Discussion>('/discussions', data, config)
    return normalizeDiscussion(response)
  },

  async update(discussionId: string, data: UpdateDiscussionRequest): Promise<Discussion> {
    const response = await apiClient.patch<Discussion>(`/discussions/${discussionId}`, data)
    return normalizeDiscussion(response)
  },

  async delete(discussionId: string): Promise<void> {
    await apiClient.delete(`/discussions/${discussionId}`, {
      verificationAction: 'delete_content',
      skipErrorToast: true,
    })
  },

  async like(discussionId: string): Promise<{ message: string; like_count: number }> {
    return apiClient.post(`/discussions/${discussionId}/like`, null)
  },

  async unlike(discussionId: string): Promise<{ message: string; like_count: number }> {
    return apiClient.delete(`/discussions/${discussionId}/like`)
  },

  async getComments(
    discussionId: string,
    params: GetDiscussionCommentsOptions = {},
    config?: RequestConfig
  ): Promise<DiscussionCommentListResponse> {
    const query = buildCursorQuery(params)

    const data = await apiClient.get<unknown>(
      `/discussions/${discussionId}/comments?${query.toString()}`,
      config
    )
    return normalizeCursorCollection(data, (item) => normalizeDiscussionComment(item, discussionId))
  },

  async addComment(
    discussionId: string,
    data: CreateCommentRequest,
    config?: RequestConfig
  ): Promise<DiscussionComment> {
    const parentId = data.parent_id
    const response = await apiClient.post<unknown>(
      `/discussions/${discussionId}/comments`,
      data,
      config
    )
    try {
      return normalizeCreatedComment(response, discussionId, parentId)
    } catch (cause) {
      throw new UnconfirmedDiscussionCommentError('Invalid discussion comment', { cause })
    }
  },

  async getCommentReplies(
    commentId: string,
    options: GetDiscussionCommentRepliesOptions = {},
    config?: RequestConfig
  ): Promise<DiscussionCommentListResponse> {
    const params = new URLSearchParams()
    params.set('limit', String(options.limit ?? 20))
    if (options.cursor) params.set('cursor', options.cursor)

    const data = await apiClient.get<unknown>(
      `/discussions/comments/${commentId}/replies?${params.toString()}`,
      config
    )
    return normalizeCursorCollection(data, (item) =>
      normalizeDiscussionComment(item, options.discussionId)
    )
  },

  async updateComment(commentId: string, content: string): Promise<DiscussionComment> {
    const response = await apiClient.patch<DiscussionComment>(
      `/discussions/comments/${commentId}`,
      {
        content,
      }
    )
    return normalizeDiscussionComment(response)
  },

  async deleteComment(commentId: string, config?: RequestConfig): Promise<void> {
    await apiClient.delete(`/discussions/comments/${commentId}`, {
      ...config,
      verificationAction: 'delete_content',
      skipErrorToast: true,
    })
  },

  async likeComment(commentId: string, config?: RequestConfig): Promise<void> {
    await apiClient.post(`/discussions/comments/${commentId}/like`, null, config)
  },

  async unlikeComment(commentId: string, config?: RequestConfig): Promise<void> {
    await apiClient.delete(`/discussions/comments/${commentId}/like`, config)
  },

  async getComment(commentId: string): Promise<DiscussionComment> {
    const data = await apiClient.get<DiscussionComment>(`/discussions/comments/${commentId}`)
    return normalizeDiscussionComment(data)
  },

  async reportComment(
    commentId: string,
    reason: string,
    description?: string,
    config: RequestConfig = { skipErrorToast: true }
  ): Promise<void> {
    await apiClient.post(
      `/discussions/comments/${commentId}/report`,
      { reason, description },
      config
    )
  },

  async getMyDiscussions(
    options: { limit?: number; cursor?: string | null } = {},
    config?: RequestConfig
  ): Promise<DiscussionListResponse> {
    const data = await apiClient.get<unknown>(
      `/discussions/my?${buildCursorQuery(options).toString()}`,
      config
    )
    return normalizeCursorCollection(data, normalizeDiscussion)
  },

  async getMyComments(
    options: { limit?: number; cursor?: string | null } = {},
    config?: RequestConfig
  ): Promise<DiscussionCommentListResponse> {
    const data = await apiClient.get<unknown>(
      `/discussions/my-comments?${buildCursorQuery(options).toString()}`,
      config
    )
    return normalizeCursorCollection(data, normalizeDiscussionComment)
  },

  async searchPosts(query: string, limit = 10): Promise<PostReference[]> {
    const response = await apiClient.get<{ items: PostReference[] }>(
      `/search/posts?q=${encodeURIComponent(query)}&limit=${limit}`
    )
    return response.items
  },

  async search(
    q: string,
    params: { limit?: number; cursor?: string | null } = {},
    config?: RequestConfig
  ): Promise<DiscussionListResponse> {
    const query = buildCursorQuery(params)
    query.set('q', q)

    const data = await apiClient.get<unknown>(`/discussions/search?${query.toString()}`, config)
    return normalizeCursorCollection(data, normalizeDiscussion)
  },

  async getSummary(config?: RequestConfig): Promise<Record<string, unknown>> {
    return apiClient.get<Record<string, unknown>>('/discussions/summary', config)
  },

  async getCommentThread(
    _discussionId: string,
    commentId: string
  ): Promise<DiscussionCommentThreadResponse> {
    const data = await apiClient.get<DiscussionCommentThreadResponse>(
      `/discussions/comments/${commentId}/thread`
    )
    return {
      ...data,
      thread: (data.thread || []).map((item) => normalizeDiscussionComment(item)),
    }
  },
}
