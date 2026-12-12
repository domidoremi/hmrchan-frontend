import { apiClient, type RequestConfig } from './client'

export interface ContactMessageRequest {
  name: string

  email: string

  subject: string

  message: string
}

export interface ContactMessageResponse {
  success: boolean

  message?: string
}

export const contactService = {
  async sendMessage(
    data: ContactMessageRequest,
    config?: RequestConfig
  ): Promise<ContactMessageResponse> {
    return apiClient.post<ContactMessageResponse>('/contact/send', data, {
      ...config,
      skipAuth: true,
      skipErrorToast: true,
    })
  },
}
