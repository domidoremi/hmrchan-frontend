import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../client', () => ({
  apiClient: {
    get: vi.fn(),
  },
}))

import { apiClient } from '../client'
import { auditService } from '../auditService'

describe('auditService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('forwards cancellation to the personal security summary request', async () => {
    const signal = new AbortController().signal

    await auditService.getMySecuritySummary(30, { signal })

    expect(apiClient.get).toHaveBeenCalledExactlyOnceWith('/audit/my-security-summary?days=30', {
      signal,
      skipErrorToast: true,
    })
  })
})
