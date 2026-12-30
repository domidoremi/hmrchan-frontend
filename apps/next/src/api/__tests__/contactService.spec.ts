import { beforeEach, describe, expect, it, vi } from 'vitest'

const post = vi.hoisted(() => vi.fn())
vi.mock('../client', () => ({ apiClient: { post } }))

import { contactService } from '../contactService'

const message = {
  name: 'Reader',
  email: 'reader@example.invalid',
  subject: 'Question',
  message: 'A contact message',
}

describe('contactService', () => {
  beforeEach(() => {
    post.mockReset()
  })

  it('submits the original payload with anonymous and local error handling', async () => {
    post.mockResolvedValueOnce({ success: true })
    await expect(contactService.sendMessage(message)).resolves.toEqual({ success: true })
    expect(post).toHaveBeenCalledExactlyOnceWith('/contact/send', message, {
      skipAuth: true,
      skipErrorToast: true,
    })
  })

  it('forwards cancellation while retaining the public request policy', async () => {
    const { signal } = new AbortController()
    await contactService.sendMessage(message, { signal, skipAuth: false, skipErrorToast: false })
    expect(post).toHaveBeenCalledExactlyOnceWith('/contact/send', message, {
      signal,
      skipAuth: true,
      skipErrorToast: true,
    })
  })
})
