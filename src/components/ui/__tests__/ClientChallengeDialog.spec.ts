import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  clientSecurityService,
  ClientStatusResponse,
  ClientVerifyResponse,
} from '@/api/clientSecurityService'

const challengeMocks = vi.hoisted(() => ({
  getStatus: vi.fn<typeof clientSecurityService.getStatus>(),
  verify: vi.fn<typeof clientSecurityService.verify>(),
  rerender: vi.fn(),
}))

vi.mock('@/api', async () => {
  const { ApiError } = await import('@/api/client/error-mapping')
  return { ApiError }
})
vi.mock('@/api/clientSecurityService', () => ({ clientSecurityService: challengeMocks }))
vi.mock('@/utils/clientReporter', () => ({ reportClientEvent: vi.fn() }))

let bridge: typeof import('@/api/clientChallengeBridge')
let ClientChallengeDialog: (typeof import('../ClientChallengeDialog.vue'))['default']

enableAutoUnmount(afterEach)

beforeEach(async () => {
  vi.resetAllMocks()
  vi.resetModules()
  bridge = await import('@/api/clientChallengeBridge')
  ClientChallengeDialog = (await import('../ClientChallengeDialog.vue')).default
  challengeMocks.getStatus.mockResolvedValue({
    trust_level: 'basic',
    challenge_required: true,
    turnstile_site_key: 'fixture-site-key',
  })
  challengeMocks.verify.mockResolvedValue({ success: true, trust_level: 'verified' })
})

afterEach(() => bridge.dismissClientChallenge())

function mountDialog({ realWidget = false } = {}) {
  return mount(ClientChallengeDialog, {
    global: {
      plugins: [
        createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false }),
      ],
      stubs: {
        Dialog: {
          props: ['isOpen'],
          template: '<div v-if="isOpen"><slot /><slot name="footer" /></div>',
        },
        Button: {
          props: ['disabled'],
          template: '<button :disabled="disabled"><slot /></button>',
        },
        TurnstileWidget: realWidget
          ? false
          : {
              props: ['siteKey'],
              emits: ['verify', 'expire', 'error'],
              methods: { rerender: challengeMocks.rerender },
              template:
                '<button class="widget" :data-site-key="siteKey" @click="$emit(\'verify\', \'fixture-token\')">Verify</button>',
            },
      },
    },
  })
}

function actionButton(wrapper: VueWrapper, label: string) {
  const button = wrapper.findAll('button').find((node) => node.text() === label)
  if (!button) throw new Error(`Missing ${label} button`)
  return button
}

describe('ClientChallengeDialog request lifecycle', () => {
  it('loads the current site key and resolves the current verification', async () => {
    const result = bridge.requestClientChallenge()
    const wrapper = mountDialog()
    await flushPromises()

    expect(wrapper.get('.widget').attributes('data-site-key')).toBe('fixture-site-key')
    expect(challengeMocks.getStatus).toHaveBeenCalledWith({ signal: expect.any(AbortSignal) })
    await wrapper.get('.widget').trigger('click')
    await flushPromises()

    expect(challengeMocks.verify).toHaveBeenCalledExactlyOnceWith('fixture-token', {
      signal: expect.any(AbortSignal),
    })
    expect(await result).toBe(true)
    expect(bridge.clientChallengeState.isOpen.value).toBe(false)
  })

  it('resolves the current challenge when its status no longer requires verification', async () => {
    challengeMocks.getStatus.mockResolvedValueOnce({
      trust_level: 'verified',
      challenge_required: false,
    })
    const result = bridge.requestClientChallenge()
    mountDialog()
    await flushPromises()

    expect(await result).toBe(true)
    expect(challengeMocks.verify).not.toHaveBeenCalled()
  })

  it('allows cancelling a pending status lookup without changing a later challenge', async () => {
    const status = Promise.withResolvers<ClientStatusResponse>()
    challengeMocks.getStatus.mockReturnValueOnce(status.promise)
    const result = bridge.requestClientChallenge()
    const wrapper = mountDialog()
    const signal = challengeMocks.getStatus.mock.calls[0]?.[0]?.signal

    await actionButton(wrapper, 'common.cancel').trigger('click')
    expect(await result).toBe(false)

    bridge.requestClientChallenge('replacement-site-key')
    await nextTick()
    status.resolve({
      trust_level: 'verified',
      challenge_required: false,
      turnstile_site_key: 'old-site-key',
    })
    await flushPromises()

    expect(bridge.clientChallengeState.isOpen.value).toBe(true)
    expect(wrapper.get('.widget').attributes('data-site-key')).toBe('replacement-site-key')
    expect(signal?.aborted).toBe(true)
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores an old status %s while a replacement lookup is pending',
    async (outcome) => {
      const old = Promise.withResolvers<ClientStatusResponse>()
      const current = Promise.withResolvers<ClientStatusResponse>()
      challengeMocks.getStatus.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
      bridge.requestClientChallenge()
      const wrapper = mountDialog()
      const signal = challengeMocks.getStatus.mock.calls[0]?.[0]?.signal

      bridge.dismissClientChallenge()
      bridge.requestClientChallenge()
      await nextTick()
      expect(challengeMocks.getStatus).toHaveBeenCalledTimes(2)

      if (outcome === 'resolve') old.resolve({ trust_level: 'verified', challenge_required: false })
      else old.reject(new Error('Previous lookup failed'))
      await flushPromises()

      expect(signal?.aborted).toBe(true)
      expect(bridge.clientChallengeState.isOpen.value).toBe(true)
      expect(wrapper.find('.field-error').exists()).toBe(false)
      expect(wrapper.find('.widget').exists()).toBe(false)

      current.resolve({
        trust_level: 'basic',
        challenge_required: true,
        turnstile_site_key: 'current-site-key',
      })
      await flushPromises()
      expect(wrapper.get('.widget').attributes('data-site-key')).toBe('current-site-key')
    }
  )

  it('does not publish a late site key from an unmounted dialog', async () => {
    const old = Promise.withResolvers<ClientStatusResponse>()
    challengeMocks.getStatus.mockReturnValueOnce(old.promise)
    bridge.requestClientChallenge()
    const previous = mountDialog()
    const signal = challengeMocks.getStatus.mock.calls[0]?.[0]?.signal
    previous.unmount()
    bridge.dismissClientChallenge()
    bridge.requestClientChallenge('replacement-site-key')
    const current = mountDialog()

    old.resolve({
      trust_level: 'basic',
      challenge_required: true,
      turnstile_site_key: 'old-site-key',
    })
    await flushPromises()

    expect(current.get('.widget').attributes('data-site-key')).toBe('replacement-site-key')
    expect(signal?.aborted).toBe(true)
  })

  describe.each([
    { name: 'reopening the same dialog', remount: false },
    { name: 'replacing the dialog instance', remount: true },
  ])('$name', ({ remount }) => {
    it.each(['resolve', 'reject'] as const)(
      'ignores an old verification %s while a replacement submission is pending',
      async (outcome) => {
        const old = Promise.withResolvers<ClientVerifyResponse>()
        const current = Promise.withResolvers<ClientVerifyResponse>()
        challengeMocks.verify.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
        bridge.requestClientChallenge('fixture-site-key')
        const previous = mountDialog()
        await previous.get('.widget').trigger('click')
        const signal = challengeMocks.verify.mock.calls[0]?.[1]?.signal
        if (remount) previous.unmount()
        bridge.dismissClientChallenge()
        const result = bridge.requestClientChallenge('fixture-site-key')
        const wrapper = remount ? mountDialog() : previous
        await nextTick()
        await wrapper.get('.widget').trigger('click')

        if (outcome === 'resolve') old.resolve({ success: true, trust_level: 'verified' })
        else old.reject(new Error('Previous verification failed'))
        await flushPromises()

        expect(bridge.clientChallengeState.isOpen.value).toBe(true)
        expect(wrapper.find('.field-error').exists()).toBe(false)
        expect(actionButton(wrapper, 'common.cancel').element.disabled).toBe(true)
        await wrapper.get('.widget').trigger('click')
        expect(challengeMocks.verify).toHaveBeenCalledTimes(2)
        expect(signal?.aborted).toBe(true)

        current.resolve({ success: true, trust_level: 'verified' })
        await flushPromises()
        expect(await result).toBe(true)
      }
    )
  })

  it('shows a current lookup failure and retries with a new request', async () => {
    challengeMocks.getStatus.mockRejectedValueOnce(new Error('Current status failed'))
    bridge.requestClientChallenge()
    const wrapper = mountDialog()
    await flushPromises()

    expect(wrapper.get('.field-error').text()).toBe('auth.error.turnstileFailed')
    expect(wrapper.get('.client-challenge-dialog__detail').text()).toBe('Current status failed')
    await actionButton(wrapper, 'common.retry').trigger('click')
    await flushPromises()

    expect(challengeMocks.getStatus).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.get('.widget').attributes('data-site-key')).toBe('fixture-site-key')
  })

  it('shows a current verification failure and permits another widget attempt', async () => {
    challengeMocks.verify.mockRejectedValueOnce(new Error('Current verification failed'))
    const result = bridge.requestClientChallenge('fixture-site-key')
    const wrapper = mountDialog()
    await wrapper.get('.widget').trigger('click')
    await flushPromises()

    expect(wrapper.get('.client-challenge-dialog__detail').text()).toBe(
      'Current verification failed'
    )
    expect(actionButton(wrapper, 'common.cancel').element.disabled).toBe(false)
    await actionButton(wrapper, 'common.retry').trigger('click')
    expect(challengeMocks.rerender).toHaveBeenCalledOnce()
    expect(wrapper.find('.field-error').exists()).toBe(false)
    await wrapper.get('.widget').trigger('click')
    await flushPromises()

    expect(await result).toBe(true)
  })

  it('keeps retry available after repeated script failures and completes a later attempt', async () => {
    const TurnstileWidget = (await import('../TurnstileWidget.vue')).default
    vi.useFakeTimers()
    const selector = 'script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]'
    const result = bridge.requestClientChallenge('fixture-site-key')
    const wrapper = mountDialog({ realWidget: true })
    const widget = wrapper.getComponent(TurnstileWidget)
    let onVerify: ((token: string) => void) | undefined
    const turnstile = {
      render: vi.fn<NonNullable<Window['turnstile']>['render']>((_container, options) => {
        onVerify = options['callback'] as (token: string) => void
        return 'widget-1'
      }),
      execute: vi.fn(),
      reset: vi.fn(),
      remove: vi.fn(),
      getResponse: vi.fn(() => undefined),
    }

    try {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const script = document.querySelector(selector)
        expect(script).not.toBeNull()
        script!.dispatchEvent(new Event('error'))
        await flushPromises()

        expect(widget.emitted('error')).toHaveLength(attempt)
        expect(widget.attributes('data-status')).toBe('error')
        expect(wrapper.get('.field-error').text()).toBe('auth.error.turnstileFailed')
        expect(actionButton(wrapper, 'common.retry').element.disabled).toBe(false)
        expect(bridge.clientChallengeState.isOpen.value).toBe(true)
        expect(challengeMocks.verify).not.toHaveBeenCalled()
        await actionButton(wrapper, 'common.retry').trigger('click')
        await flushPromises()
      }

      window.turnstile = turnstile
      await vi.advanceTimersByTimeAsync(50)
      expect(turnstile.render).toHaveBeenCalledOnce()
      expect(turnstile.execute).toHaveBeenCalledOnce()
      expect(widget.emitted('error')).toHaveLength(2)
      expect(wrapper.find('.field-error').exists()).toBe(false)
      onVerify?.('fixture-token')
      await flushPromises()

      expect(widget.emitted('verify')).toEqual([['fixture-token']])
      expect(challengeMocks.verify).toHaveBeenCalledExactlyOnceWith('fixture-token', {
        signal: expect.any(AbortSignal),
      })
      expect(await result).toBe(true)
      expect(bridge.clientChallengeState.isOpen.value).toBe(false)
    } finally {
      wrapper.unmount()
      document.querySelectorAll(selector).forEach((script) => script.remove())
      delete window.turnstile
      vi.useRealTimers()
    }
  })
})
