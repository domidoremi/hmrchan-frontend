import { describe, expect, it } from 'vitest'
import type { PostListItem } from '@/api'
import { resolveHomePostDetailAction, resolveHomePostPreviewAction } from '../homePostPreviewAction'

describe('resolveHomePostPreviewAction', () => {
  const previewablePostId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a301'

  it('routes generated fallback posts to explore instead of opening preview state', () => {
    expect(
      resolveHomePostPreviewAction({
        id: '__home_fallback__story-1',
        post_url: '/post/story-1',
      })
    ).toEqual({
      kind: 'navigate',
      target: '/explore',
    })
  })

  it('opens preview state for posts with a valid detail link', () => {
    expect(
      resolveHomePostPreviewAction({
        id: previewablePostId,
        post_url: `/post/${previewablePostId}`,
      })
    ).toEqual({
      kind: 'preview',
      postId: previewablePostId,
    })
  })

  it('previews the linked post when the cached post ID is stale', () => {
    expect(
      resolveHomePostPreviewAction({
        id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a302',
        post_url: '/post/' + previewablePostId + '?from=home#read',
      })
    ).toEqual({ kind: 'preview', postId: previewablePostId })
  })

  it('falls back to the post ID when the card links to another section', () => {
    expect(
      resolveHomePostPreviewAction({ id: previewablePostId, post_url: '/explore?tag=story' })
    ).toEqual({ kind: 'preview', postId: previewablePostId })
  })

  it('routes legacy post slugs to explore because they are not contract resource ids', () => {
    expect(
      resolveHomePostPreviewAction({
        id: 'story-1',
        post_url: '/post/story-1',
      })
    ).toEqual({
      kind: 'navigate',
      target: '/explore',
    })
  })

  it('navigates directly when a post has no previewable detail route', () => {
    expect(
      resolveHomePostPreviewAction({
        id: '',
        post_url: '/explore?tag=story',
      })
    ).toEqual({
      kind: 'navigate',
      target: '/explore?tag=story',
    })
  })
})

describe('resolveHomePostDetailAction', () => {
  const previewablePostId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a301'
  const secondPostId = '0196a7b2-c4d0-7a3e-b9f1-5e2d4a6c8b0e'
  const postFields = {
    platform: 'test',
    view_count: 0,
    like_count: 0,
    comment_count: 0,
    media_count: 0,
  }
  const previewPost = {
    ...postFields,
    id: previewablePostId,
    post_url: `/post/${previewablePostId}`,
    title: 'Preview post',
  } satisfies PostListItem
  const sourcePosts = [
    {
      ...postFields,
      id: previewablePostId,
      post_url: `/post/${previewablePostId}`,
      title: 'Source duplicate',
    },
    {
      ...postFields,
      id: secondPostId,
      post_url: `/post/${secondPostId}`,
      title: 'Second source post',
    },
  ] satisfies PostListItem[]

  it('routes generated fallback ids to explore', () => {
    expect(
      resolveHomePostDetailAction({
        postId: '__home_fallback__story-1',
        previewPost: null,
        sourcePosts,
      })
    ).toEqual({
      kind: 'navigate',
      target: '/explore',
    })
  })

  it('routes legacy post slugs to explore because they are not contract resource ids', () => {
    expect(
      resolveHomePostDetailAction({
        postId: 'story-1',
        previewPost: null,
        sourcePosts,
      })
    ).toEqual({
      kind: 'navigate',
      target: '/explore',
    })
  })

  it('builds detail navigation with preview summary first when it matches the opened post', () => {
    expect(
      resolveHomePostDetailAction({
        postId: previewablePostId,
        previewPost,
        sourcePosts,
      })
    ).toEqual({
      kind: 'detail',
      postId: previewablePostId,
      target: `/post/${previewablePostId}`,
      navigationContextPosts: [previewPost, sourcePosts[1]],
    })
  })

  it('uses source posts unchanged when the preview summary does not match the opened post', () => {
    expect(
      resolveHomePostDetailAction({
        postId: secondPostId,
        previewPost,
        sourcePosts,
      })
    ).toEqual({
      kind: 'detail',
      postId: secondPostId,
      target: `/post/${secondPostId}`,
      navigationContextPosts: sourcePosts,
    })
  })
})
