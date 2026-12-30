import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ClientChallengeDialog from '../ClientChallengeDialog.vue'

enableAutoUnmount(afterEach)

const mocks = vi.hoisted(() => ({
  getStatus: vi.fn(),
  verify: vi.fn(),
  resolveClientChallenge: vi.fn(),
  dismissClientChallenge: vi.fn(),
  setClientChallengeSiteKey: vi.fn(),
}))
const state = await vi.hoisted(async () => {
  const { ref } = await import('vue')
  return { isOpen: ref(false), turnstileSiteKey: ref('') }
})

vi.mock('@/api', () => ({ ApiError: class extends Error {} }))
vi.mock('@/api/clientSecurityService', () => ({
  clientSecurityService: { getStatus: mocks.getStatus, verify: mocks.verify },
}))
vi.mock('@/api/clientChallengeBridge', () => ({
  clientChallengeState: state,
  resolveClientChallenge: mocks.resolveClientChallenge,
  dismissClientChallenge: mocks.dismissClientChallenge,
  setClientChallengeSiteKey: mocks.setClientChallengeSiteKey,
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

function renderChallenge(siteKey = '') {
  state.isOpen.value = true
  state.turnstileSiteKey.value = siteKey
  return mount(ClientChallengeDialog, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        Dialog: { template: '<section><slot /><slot name="footer" /></section>' },
        TurnstileWidget: {
          name: 'TurnstileWidget',
          template: '<div data-testid="challenge-widget" />',
        },
      },
    },
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  state.isOpen.value = false
  state.turnstileSiteKey.value = ''
  mocks.getStatus.mockResolvedValue({ challenge_required: true, turnstile_site_key: 'site-key' })
  mocks.verify.mockResolvedValue({ success: true, trust_level: 'verified' })
  mocks.setClientChallengeSiteKey.mockImplementation((key: string) => {
    state.turnstileSiteKey.value = key
  })
})

describe('ClientChallengeDialog request lifecycle', () => {
  it.each(['close', 'unmount'])('ignores late widget callbacks after %s', async (change) => {
    const wrapper = renderChallenge('site-key')
    await flushPromises()
    const widget = wrapper.getComponent({ name: 'TurnstileWidget' })
    if (change === 'close') state.isOpen.value = false
    else wrapper.unmount()
    await flushPromises()
    widget.vm.$emit('verify', 'late-token')
    widget.vm.$emit('expire')
    widget.vm.$emit('error', new Error('late error'))
    await flushPromises()
    expect(mocks.verify).not.toHaveBeenCalled()
    expect(mocks.resolveClientChallenge).not.toHaveBeenCalled()
    expect(mocks.dismissClientChallenge).not.toHaveBeenCalled()
    expect(wrapper.find('.field-error').exists()).toBe(false)
  })
  it('loads the current site key and submits one verification at a time', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    mocks.verify.mockReturnValueOnce(pending.promise)
    const wrapper = renderChallenge()
    await flushPromises()
    expect(mocks.setClientChallengeSiteKey).toHaveBeenCalledExactlyOnceWith('site-key')
    const widget = wrapper.getComponent({ name: 'TurnstileWidget' })
    widget.vm.$emit('verify', 'fixture-token')
    widget.vm.$emit('verify', 'fixture-token')
    await flushPromises()
    expect(mocks.verify).toHaveBeenCalledOnce()

    pending.resolve({ success: true })
    await flushPromises()
    expect(mocks.resolveClientChallenge).toHaveBeenCalledOnce()
  })

  it.each(['close', 'unmount'])(
    'cancels site-key loading on %s and ignores the late result',
    async (change) => {
      const pending = Promise.withResolvers<{
        challenge_required: boolean
        turnstile_site_key: string
      }>()
      mocks.getStatus.mockReturnValueOnce(pending.promise)
      const wrapper = renderChallenge()
      const config = mocks.getStatus.mock.calls[0]?.[0] as { signal?: AbortSignal } | undefined
      if (change === 'close') state.isOpen.value = false
      else wrapper.unmount()
      await flushPromises()
      expect(config?.signal?.aborted).toBe(true)

      pending.resolve({ challenge_required: false, turnstile_site_key: 'old-key' })
      await flushPromises()
      expect(mocks.setClientChallengeSiteKey).not.toHaveBeenCalled()
      expect(mocks.resolveClientChallenge).not.toHaveBeenCalled()
    }
  )

  it.each(['close', 'unmount'])(
    'cancels verification on %s and ignores the late result',
    async (change) => {
      const pending = Promise.withResolvers<{ success: boolean }>()
      mocks.verify.mockReturnValueOnce(pending.promise)
      const wrapper = renderChallenge('site-key')
      wrapper.getComponent({ name: 'TurnstileWidget' }).vm.$emit('verify', 'fixture-token')
      await flushPromises()
      const config = mocks.verify.mock.calls[0]![1] as { signal?: AbortSignal } | undefined
      if (change === 'close') state.isOpen.value = false
      else wrapper.unmount()
      await flushPromises()
      expect(config?.signal?.aborted).toBe(true)

      pending.resolve({ success: true })
      await flushPromises()
      expect(mocks.resolveClientChallenge).not.toHaveBeenCalled()
    }
  )

  it('keeps the reopened challenge pending when an old verification fails', async () => {
    const first = Promise.withResolvers<{ success: boolean }>()
    const second = Promise.withResolvers<{ success: boolean }>()
    mocks.verify.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const wrapper = renderChallenge('site-key')
    const widget = () => wrapper.getComponent({ name: 'TurnstileWidget' })
    widget().vm.$emit('verify', 'old-token')
    await flushPromises()
    state.isOpen.value = false
    state.isOpen.value = true
    await flushPromises()
    widget().vm.$emit('verify', 'new-token')
    await flushPromises()

    first.reject(new Error('old failure'))
    await flushPromises()
    expect(wrapper.find('.field-error').exists()).toBe(false)
    widget().vm.$emit('verify', 'duplicate-token')
    expect(mocks.verify).toHaveBeenCalledTimes(2)
    second.resolve({ success: true })
    await flushPromises()
    expect(mocks.resolveClientChallenge).toHaveBeenCalledOnce()
  })

  it('shows a current failure and allows retry', async () => {
    mocks.getStatus.mockRejectedValueOnce(new Error('offline'))
    const wrapper = renderChallenge()
    await flushPromises()
    expect(wrapper.get('.field-error').text()).toBe('auth.error.turnstileFailed')
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(mocks.getStatus).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.find('[data-testid="challenge-widget"]').exists()).toBe(true)
  })
})
