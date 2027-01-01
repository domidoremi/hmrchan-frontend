import { describe, expect, it, vi } from 'vitest'
import type { FavoriteResponse } from '@/api/favoriteService'
import type { PostDetailResponse } from '@/api/postService'
import type { ScheduleResponse } from '@/api/scheduleService'
import { assertUuidV7String } from '@/types/publicId'
import { eventModel, favoriteModel, postModel } from '../models'

vi.mock('@/i18n', () => ({ default: { global: { t: (key: string) => key } } }))
const favorite: FavoriteResponse = {
  id: assertUuidV7String('01a1b5a5-0c10-7d5d-9ba8-39318248b251'),
  post_id: assertUuidV7String('01a1b5a5-0c10-7d5d-9ba8-39318248b255'),
  created_at: '2026-11-07T12:00:00Z',
  post: {
    id: assertUuidV7String('01a1b5a5-0c10-7d5d-9ba8-39318248b255'),
    title: 'Saved photo',
    platform: 'twitter',
  },
  author: {
    id: assertUuidV7String('01a1b5a5-0c10-7d5d-9ba8-39318248b252'),
    username: 'Himeri',
  },
}

describe('journal favorite presentation', () => {
  it('does not invent a like count when the favorite API returns only a summary', () => {
    expect(favoriteModel(favorite)).toMatchObject({
      author: 'Himeri',
      authorId: favorite.author?.id,
      platform: 'x',
      image: null,
      likes: null,
    })
  })

  it('restores a photo from detail media files when the summary has no thumbnail', () => {
    const mediaId = '01a1b5a5-0c10-7d5d-9ba8-39318248b254'
    const detail: PostDetailResponse = {
      id: favorite.post_id,
      platform: 'twitter',
      title: 'Saved photo',
      description: 'Original post',
      author_id: favorite.author?.id,
      author_name: 'Himeri',
      like_count: 422,
      view_count: 4816,
      comment_count: 0,
      media_count: 1,
      created_at: favorite.created_at,
      external_links: [],
      media_files: [
        {
          id: mediaId,
          file_type: 'image',
          file_path: `/api/v1/media/${mediaId}/stream`,
          file_size: 1,
          is_downloaded: true,
          created_at: favorite.created_at,
        },
      ],
    }
    const model = favoriteModel({ ...favorite, notes: 'My note', tags: ['Saved tag'] }, detail)
    expect(model.image).toContain(`/media/${mediaId}/thumbnail?size=large`)
    expect(model.originalImage).toBe(`/api/v1/media/${mediaId}/stream`)
    expect(model.mediaId).toBe(mediaId)
    expect(model).toMatchObject({
      favoriteId: favorite.id,
      type: '写真',
      platform: 'x',
      author: 'Himeri',
      likes: 422,
      text: 'My note',
      tags: ['Saved tag'],
    })
  })

  it('does not send a video stream to an image element', () => {
    const model = postModel({
      id: favorite.post_id,
      platform: 'youtube',
      media_type: 'video',
      media_id: favorite.post_id,
      thumbnail_url: `/api/v1/media/${favorite.post_id}/thumbnail`,
      stream_url: `/api/v1/media/${favorite.post_id}/stream`,
      view_count: 0,
      like_count: 0,
      comment_count: 0,
      media_count: 1,
    })
    expect(model.image).toContain('/thumbnail')
    expect(model.originalImage).toBeNull()
    expect(model.videoSrc).toBe(`/api/v1/media/${favorite.post_id}/stream`)
  })
})

describe('journal video sources', () => {
  const video = {
    id: '01a1b5a5-0c10-7d5d-9ba8-39318248b254',
    file_type: 'video/mp4',
    file_path: 'recording.mp4',
    is_downloaded: true,
    created_at: favorite.created_at,
  }
  const photo = {
    ...video,
    id: '01a1b5a5-0c10-7d5d-9ba8-39318248b256',
    file_type: 'image',
    file_path: 'photo.jpg',
  }
  const detail: PostDetailResponse = {
    id: favorite.post_id,
    platform: 'youtube',
    view_count: 0,
    like_count: 0,
    comment_count: 0,
    media_count: 1,
    media_files: [video],
    created_at: favorite.created_at,
    external_links: [],
  }
  const poster = `/api/v1/media/${photo.id}/thumbnail`
  const videoSrc = `/api/v1/media/${video.id}/stream`

  it('restores the video from detail files even when the summary only carries a poster', () => {
    expect(postModel(detail)).toMatchObject({ videoSrc, originalImage: null, type: '节目' })
    const saved = favoriteModel(favorite, { ...detail, thumbnail_url: poster })
    expect(saved.image).toContain(poster)
    expect(saved).toMatchObject({ videoSrc, originalImage: null, type: '节目' })
  })

  it('uses the representative file and otherwise preserves the first photo of a mixed album', () => {
    const album = {
      ...detail,
      media_count: 2,
      media_files: [photo, { ...video, file_type: 'video' }],
    }
    expect(postModel({ ...album, media_id: video.id.toUpperCase() })).toMatchObject({
      videoSrc,
      type: '节目',
      mediaId: video.id,
    })
    expect(postModel(album)).toMatchObject({
      videoSrc: null,
      originalImage: `/api/v1/media/${photo.id}/stream`,
      type: '写真',
    })
  })

  it('falls back to the first current item when the featured video has disappeared', () => {
    const album = {
      ...detail,
      media_count: 2,
      media_files: [{ ...video, id: ' ' }, photo, video],
      media_id: 'removed',
      media_type: 'video',
      stream_url: '/api/v1/media/removed/stream',
      thumbnail_url: '/uploads/removed.jpg',
    }
    expect(postModel(album)).toMatchObject({
      mediaId: photo.id,
      type: '写真',
      image: expect.stringContaining(poster),
      originalImage: `/api/v1/media/${photo.id}/stream`,
      videoSrc: null,
    })
    const saved = favoriteModel(favorite, { ...album, media_id: video.id.toUpperCase() })
    expect(saved).toMatchObject({
      mediaId: video.id,
      type: '节目',
      image: expect.stringContaining(`/media/${video.id}/thumbnail`),
      videoSrc,
      originalImage: null,
    })
  })

  it('ignores the old stream and poster when the selected file has changed type', () => {
    const model = postModel({
      ...detail,
      media_count: 2,
      media_files: [video, photo],
      media_id: photo.id,
      media_type: 'video',
      stream_url: '/uploads/old.mp4',
      thumbnail_url: '/uploads/old.jpg',
    })
    expect(model).toMatchObject({
      mediaId: photo.id,
      image: expect.stringContaining(poster),
      originalImage: `/api/v1/media/${photo.id}/stream`,
      videoSrc: null,
    })
  })

  it('keeps an ID-less upload when a current item matches its declared type', () => {
    const model = postModel({
      ...detail,
      media_count: 2,
      media_files: [photo, video],
      media_type: 'video/mp4',
      stream_url: 'uploads/featured.mp4',
      thumbnail_url: 'uploads/featured.jpg',
    })
    expect(model).toMatchObject({
      mediaId: video.id,
      videoSrc: '/uploads/featured.mp4',
      image: '/uploads/featured.jpg',
      originalImage: null,
    })
  })

  it('uses the selected video stream and poster unless the post provides its own', () => {
    const recording = {
      ...video,
      stream_url: 'uploads/live.mp4?clip=2',
      file_path: '/uploads/legacy.mp4',
      thumbnail_url: 'uploads/live.jpg',
    }
    const album = {
      ...detail,
      media_id: video.id.toUpperCase(),
      media_count: 2,
      media_files: [photo, recording],
    }
    expect(postModel(album)).toMatchObject({
      videoSrc: '/uploads/live.mp4?clip=2',
      image: '/uploads/live.jpg',
      originalImage: null,
      mediaId: video.id,
    })
    const saved = favoriteModel(favorite, {
      ...album,
      stream_url: '/uploads/featured.mp4',
      thumbnail_url: '/uploads/featured.jpg',
    })
    expect(saved).toMatchObject({
      videoSrc: '/uploads/featured.mp4',
      image: '/uploads/featured.jpg',
    })
  })

  it('uses the legacy photo URL and its own thumbnail instead of a generated source', () => {
    const picture = {
      ...photo,
      file_path: 'uploads/portrait.jpg',
      thumbnail_path: '/uploads/preview.jpg',
    }
    const model = postModel({ ...detail, media_id: photo.id, media_files: [video, picture] })
    expect(model).toMatchObject({
      originalImage: '/uploads/portrait.jpg',
      image: '/uploads/preview.jpg',
      videoSrc: null,
    })
  })

  it.each([
    ['uploads/legacy.mp4', '/uploads/legacy.mp4'],
    [poster, videoSrc],
    ['recording.mp4', videoSrc],
  ] as const)('never plays a thumbnail even with legacy file path %s', (path, expected) => {
    const file = { ...video, stream_url: poster, file_path: path }
    const model = postModel({ ...detail, stream_url: poster, media_files: [file] })
    expect(model.videoSrc).toBe(expected)
    expect(model.originalImage).toBeNull()
  })

  it('prefers a matching stream over the first file or a conflicting representative ID', () => {
    const stream = '/api/v1/media/' + photo.id.toUpperCase() + '/stream?size=original'
    const album = {
      ...detail,
      media_type: 'image',
      media_count: 2,
      media_files: [{ ...photo, id: 'first' }, photo],
      stream_url: stream,
    }
    for (const preview of [
      postModel(album),
      favoriteModel(favorite, { ...album, media_id: 'first' }),
    ]) {
      expect(preview.originalImage).toBe(stream)
      expect(preview.mediaId).toBe(photo.id)
      expect(preview.image).toContain('/media/' + photo.id + '/thumbnail')
    }
    expect(
      favoriteModel({
        ...favorite,
        post: {
          id: favorite.post_id,
          title: 'Stream only',
          stream_url: videoSrc,
          media_type: 'video',
          thumbnail_url: poster,
        },
      })
    ).toMatchObject({
      mediaId: video.id,
      videoSrc,
    })
  })

  it('keeps playable streams without posters on both posts and favorite summaries', () => {
    const post = {
      id: favorite.post_id,
      title: 'Recording',
      media_type: 'video/mp4',
      stream_url: 'uploads/recording.mp4',
    }
    const expected = {
      videoSrc: '/uploads/recording.mp4',
      image: null,
      originalImage: null,
      type: '节目',
    }
    expect(postModel({ ...detail, ...post, media_files: [] })).toMatchObject(expected)
    expect(favoriteModel({ ...favorite, post })).toMatchObject(expected)
  })

  it('never uses a standalone thumbnail ID as a video source', () => {
    const post = {
      id: favorite.post_id,
      title: 'Poster',
      media_type: 'video',
      thumbnail_url: poster,
    }
    expect(postModel({ ...detail, ...post, media_files: [] }).videoSrc).toBeNull()
    expect(favoriteModel({ ...favorite, post }).videoSrc).toBeNull()
    expect(favoriteModel({ ...favorite, post }).mediaId).toBeNull()
  })
})

describe('journal event model', () => {
  const event: ScheduleResponse = {
    id: '01a1b5a5-0c10-7d5d-9ba8-39318248b253',
    title: '作者原活动',
    category: 'birth',
    start_date: '2026-11-06T00:00:00+08:00',
    is_all_day: true,
    is_published: true,
    created_at: '2026-11-06T00:00:00+08:00',
  }

  it('uses the projected Tokyo civil day for the month, day and weekday', () => {
    const tokyo = { ...event, start_date: '2026-06-30T15:00:00Z' }
    expect(eventModel(tokyo)).toMatchObject({ date: '2026-06-30', day: 30, month: 6, week: '周二' })
    expect(eventModel({ ...tokyo, display_day: '2026-07-01' })).toMatchObject({
      date: '2026-07-01',
      day: 1,
      month: 7,
      week: '周三',
      allDay: true,
    })
  })

  it('removes visible legacy closing break tags without changing the API record', () => {
    const source = { ...event, description: '11月 6, 2026 </br></br>' }
    expect(eventModel(source)).toMatchObject({
      description: '11月 6, 2026',
      date: '2026-11-06',
      title: event.title,
    })
    expect(source.description).toBe('11月 6, 2026 </br></br>')
  })

  it('preserves authored text and line breaks across imported break spellings', () => {
    expect(
      eventModel({ ...event, description: '作者説明 <&><BR>会場<br/>時間<br />備考\n原文' })
        .description
    ).toBe('作者説明 <&>\n会場\n時間\n備考\n原文')
  })

  it('does not create an empty description from missing text or break-only imports', () => {
    for (const description of [undefined, null, '<br> </BR>']) {
      // Keep explicit undefined to cover malformed imported records at this input boundary.
      const source = { ...event, description } as ScheduleResponse
      expect(eventModel(source).description).toBe('')
    }
  })
})
