import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contactService } from '../contactService'
import { apiClient } from '../client'

vi.mock('../client', () => ({ apiClient: { post: vi.fn() } }))

const message = {
  name: 'Test reader',
  email: 'reader@example.invalid',
  subject: 'Image display',
  message: 'A photo does not load.',
}

beforeEach(() => vi.resetAllMocks())

describe('contactService', () => {
  it('keeps the public submission defaults without request options', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ success: true })

    await expect(contactService.sendMessage(message)).resolves.toEqual({ success: true })

    expect(apiClient.post).toHaveBeenCalledExactlyOnceWith('/contact/send', message, {
      skipAuth: true,
      skipErrorToast: true,
    })
  })

  it('forwards cancellation and timeout options while retaining form-owned error feedback', async () => {
    const { signal } = new AbortController()
    const config = { signal, timeout: 5000, skipAuth: false, skipErrorToast: false }
    vi.mocked(apiClient.post).mockResolvedValue({ success: true })

    await expect(contactService.sendMessage(message, config)).resolves.toEqual({ success: true })

    expect(apiClient.post).toHaveBeenCalledExactlyOnceWith('/contact/send', message, {
      signal,
      timeout: 5000,
      skipAuth: true,
      skipErrorToast: true,
    })
  })
})
