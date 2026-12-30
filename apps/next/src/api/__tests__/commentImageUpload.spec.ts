import { beforeEach, describe, expect, it, vi } from 'vitest'
import { commentService, InvalidCommentImageUploadError } from '../commentService'
import { apiClient } from '../client'

vi.mock('../client', () => ({ apiClient: { post: vi.fn() } }))

describe('single comment image upload', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns the only uploaded image and sends one multipart file', async () => {
    const file = new File(['image'], 'comment.png', { type: 'image/png' })
    const { signal } = new AbortController()
    const image = { id: 'image-id', url: '/images/comment.png' }
    vi.mocked(apiClient.post).mockResolvedValue({ images: [image] })

    await expect(commentService.uploadImage(file, { signal })).resolves.toEqual(image)
    expect(apiClient.post).toHaveBeenCalledTimes(1)
    const [path, body, config] = vi.mocked(apiClient.post).mock.calls[0]!
    expect(path).toBe('/comment-images')
    expect(body).toBeInstanceOf(FormData)
    expect((body as FormData).getAll('files')).toEqual([file])
    expect(config).toEqual({ signal, headers: {} })
  })

  it('preserves request options when uploading multiple images', async () => {
    const files = [new File(['first'], 'first.png'), new File(['second'], 'second.png')]
    const { signal } = new AbortController()
    const headers = new Headers({ 'X-Upload-Context': 'comment' })
    const config = { signal, headers, timeout: 5000, skipErrorToast: true }
    const images = files.map((file, index) => ({
      id: `image-${index}`,
      url: `/images/${file.name}`,
    }))
    vi.mocked(apiClient.post).mockResolvedValue({ images })

    await expect(commentService.uploadImages(files, config)).resolves.toEqual(images)

    const [path, body, requestConfig] = vi.mocked(apiClient.post).mock.calls[0]!
    expect(path).toBe('/comment-images')
    expect((body as FormData).getAll('files')).toEqual(files)
    expect(requestConfig).toEqual(config)
  })

  it.each(['single', 'batch'])(
    'forwards cancellation and error options for a %s upload',
    async (mode) => {
      const file = new File(['image'], 'comment.png', { type: 'image/png' })
      const image = { id: 'image-id', url: '/images/comment.png' }
      const controller = new AbortController()
      const config = { signal: controller.signal, skipErrorToast: true }
      vi.mocked(apiClient.post).mockResolvedValue({ images: [image] })

      if (mode === 'single') await commentService.uploadImage(file, config)
      else await commentService.uploadImages([file], config)

      expect(apiClient.post).toHaveBeenCalledWith('/comment-images', expect.any(FormData), {
        ...config,
        headers: {},
      })
    }
  )

  it('propagates a canceled upload without returning a successful image', async () => {
    const controller = new AbortController()
    const canceled = new DOMException('Canceled', 'AbortError')
    vi.mocked(apiClient.post).mockImplementation((_path, _body, config) => {
      return new Promise((_resolve, reject) => {
        config?.signal?.addEventListener('abort', () => reject(canceled), { once: true })
      })
    })

    const result = commentService.uploadImage(new File(['image'], 'comment.png'), {
      signal: controller.signal,
    })
    controller.abort()
    await expect(result).rejects.toBe(canceled)
    expect(apiClient.post).toHaveBeenCalledTimes(1)
  })

  it.each([
    { label: 'empty', images: [] },
    { label: 'missing ID', images: [{}] },
    { label: 'non-string ID', images: [{ id: 123 }] },
    { label: 'blank ID', images: [{ id: '  ' }] },
    { label: 'missing image list', images: undefined },
    { label: 'multiple', images: [{ id: 'one' }, { id: 'two' }] },
    { label: 'missing ID', images: [{ url: '/images/image.png' }] },
    { label: 'blank ID', images: [{ id: '  ' }] },
    { label: 'non-string ID', images: [{ id: 42 }] },
  ])('rejects a $label single-file result', async ({ images }) => {
    vi.mocked(apiClient.post).mockResolvedValue({ images })
    await expect(commentService.uploadImage(new File(['image'], 'comment.png'))).rejects.toThrow(
      'Expected one uploaded image'
    )
  })

  it.each([
    { label: 'missing list', images: undefined },
    { label: 'missing ID', images: [{ url: '/images/a.png' }] },
    { label: 'blank ID', images: [{ id: '   ' }] },
    { label: 'numeric ID', images: [{ id: 123 }] },
  ])('rejects a malformed upload response: $label', async ({ images }) => {
    vi.mocked(apiClient.post).mockResolvedValue({ images })
    await expect(commentService.uploadImage(new File(['image'], 'comment.png'))).rejects.toThrow(
      InvalidCommentImageUploadError
    )
  })

  it('checks every image in a batch before returning the result', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ images: [{ id: 'first' }, null] })
    const files = [new File(['image'], 'comment.png'), new File(['image'], 'second.png')]
    await expect(commentService.uploadImages(files)).rejects.toThrow(InvalidCommentImageUploadError)
  })
})
