import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authorService } from '@/api/authorService'
import type { AuthorResponse } from '@/api/authorService'
import {
  AUTHOR_AVATAR_FALLBACK,
  loadPublicAuthorAvatar,
  publicAuthorAvatar,
} from '../publicAuthorAvatar'

vi.mock('@/api/authorService', () => ({
  authorService: { getAuthor: vi.fn() },
}))

describe('public author portrait policy', () => {
  beforeEach(() => {
    vi.mocked(authorService.getAuthor).mockReset()
  })
  afterEach(() => vi.restoreAllMocks())

  it('prefers a valid portrait from a verified public author source', () => {
    const portrait = 'https://pbs.twimg.com/profile_images/123/profile.jpg'
    expect(publicAuthorAvatar(portrait)).toBe(portrait)
    expect(publicAuthorAvatar('https://cdn.example.org/profile.webp')).toBe(
      'https://cdn.example.org/profile.webp'
    )
  })

  it('uses an already-sanitized same-origin portrait URL', () => {
    expect(publicAuthorAvatar('/snapshot-media/authors/profile.webp')).toBe(
      '/snapshot-media/authors/profile.webp'
    )
  })

  it('never accepts executable, credentialed, insecure, or brand-art source values', () => {
    expect(publicAuthorAvatar('javascript:alert(1)')).toBeUndefined()
    expect(publicAuthorAvatar('http://pbs.twimg.com/profile_images/x.jpg')).toBeUndefined()
    expect(publicAuthorAvatar('https://user:pass@cdn.example.org/avatar.jpg')).toBeUndefined()
    expect(publicAuthorAvatar(AUTHOR_AVATAR_FALLBACK)).toBeUndefined()
    expect(publicAuthorAvatar(null)).toBeUndefined()
  })

  it('resolves an absent portrait only from the matching public author ID', async () => {
    const id = '01a1b5a5-0c10-7d5d-9ba8-39318248b252'
    const portrait = 'https://pbs.twimg.com/profile_images/123/profile.jpg'
    vi.mocked(authorService.getAuthor).mockResolvedValue({
      id,
      avatar_url: portrait,
    } as AuthorResponse)

    await expect(loadPublicAuthorAvatar(id)).resolves.toBe(portrait)
    expect(authorService.getAuthor).toHaveBeenCalledWith(id, { skipErrorToast: true })
  })

  it('rejects a portrait returned for a different public author', async () => {
    vi.mocked(authorService.getAuthor).mockResolvedValue({
      id: '01a1b5a5-0c10-7d5d-9ba8-39318248b253',
      avatar_url: 'https://pbs.twimg.com/profile_images/123/other.jpg',
    } as AuthorResponse)

    await expect(
      loadPublicAuthorAvatar('01a1b5a5-0c10-7d5d-9ba8-39318248b254')
    ).resolves.toBeUndefined()
  })

  it('shares failed lookups, notifies each consumer and retries immediately', async () => {
    const id = '01a1b5a5-0c10-7d5d-9ba8-39318248b701'
    const portrait = 'https://pbs.twimg.com/profile_images/701/profile.jpg'
    const pending = Promise.withResolvers<AuthorResponse>()
    const firstFailure = vi.fn()
    const secondFailure = vi.fn()
    const getAuthor = vi
      .mocked(authorService.getAuthor)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ id, avatar_url: portrait } as AuthorResponse)

    const first = loadPublicAuthorAvatar(id, firstFailure)
    const second = loadPublicAuthorAvatar(id, secondFailure)
    const withoutCallback = loadPublicAuthorAvatar(id)
    expect(getAuthor).toHaveBeenCalledExactlyOnceWith(id, { skipErrorToast: true })

    pending.reject(new Error('Offline'))
    await expect(Promise.all([first, second, withoutCallback])).resolves.toEqual([
      undefined,
      undefined,
      undefined,
    ])
    expect(firstFailure).toHaveBeenCalledOnce()
    expect(secondFailure).toHaveBeenCalledOnce()

    await expect(loadPublicAuthorAvatar(id, firstFailure)).resolves.toBe(portrait)
    expect(getAuthor).toHaveBeenCalledTimes(2)
    expect(firstFailure).toHaveBeenCalledOnce()
    expect(secondFailure).toHaveBeenCalledOnce()
  })

  it('caches an absent portrait for 30 seconds without reporting a request failure', async () => {
    const id = '01a1b5a5-0c10-7d5d-9ba8-39318248b702'
    const portrait = 'https://pbs.twimg.com/profile_images/702/profile.jpg'
    const now = 2_000_000_000_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    const onFailure = vi.fn()
    const getAuthor = vi
      .mocked(authorService.getAuthor)
      .mockResolvedValueOnce({ id, avatar_url: null } as AuthorResponse)
      .mockResolvedValueOnce({ id, avatar_url: portrait } as AuthorResponse)

    await expect(loadPublicAuthorAvatar(id, onFailure)).resolves.toBeUndefined()
    clock.mockReturnValue(now + 29_999)
    await expect(loadPublicAuthorAvatar(id, onFailure)).resolves.toBeUndefined()
    expect(getAuthor).toHaveBeenCalledOnce()

    clock.mockReturnValue(now + 30_000)
    await expect(loadPublicAuthorAvatar(id, onFailure)).resolves.toBe(portrait)
    expect(getAuthor).toHaveBeenCalledTimes(2)
    expect(onFailure).not.toHaveBeenCalled()
  })

  it('shares in-flight and resolved portraits for 10 minutes', async () => {
    const id = '01a1b5a5-0c10-7d5d-9ba8-39318248b703'
    const portrait = 'https://pbs.twimg.com/profile_images/703/profile.jpg'
    const replacement = 'https://pbs.twimg.com/profile_images/703/replacement.jpg'
    const now = 2_000_000_000_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    const pending = Promise.withResolvers<AuthorResponse>()
    const getAuthor = vi
      .mocked(authorService.getAuthor)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ id, avatar_url: replacement } as AuthorResponse)

    const first = loadPublicAuthorAvatar(id)
    const second = loadPublicAuthorAvatar(id)
    expect(getAuthor).toHaveBeenCalledOnce()
    pending.resolve({ id, avatar_url: portrait } as AuthorResponse)
    await expect(Promise.all([first, second])).resolves.toEqual([portrait, portrait])

    clock.mockReturnValue(now + 10 * 60_000 - 1)
    await expect(loadPublicAuthorAvatar(id)).resolves.toBe(portrait)
    expect(getAuthor).toHaveBeenCalledOnce()

    clock.mockReturnValue(now + 10 * 60_000)
    await expect(loadPublicAuthorAvatar(id)).resolves.toBe(replacement)
    expect(getAuthor).toHaveBeenCalledTimes(2)
  })
})
