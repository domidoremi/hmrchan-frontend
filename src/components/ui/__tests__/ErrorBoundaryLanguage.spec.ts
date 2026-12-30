import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { defineComponent, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { copyToClipboard } from '@/utils/modernAPIs'
import ErrorBoundary from '../ErrorBoundary.vue'

vi.mock('@/utils/modernAPIs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/modernAPIs')>()),
  copyToClipboard: vi.fn(),
}))

enableAutoUnmount(afterEach)
afterEach(() => vi.resetAllMocks())

const messages = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
const localeSequence = ['zh-CN', 'zh-TW', 'ja', 'en'] as const

async function mountFailedBoundary(options: { thrown?: unknown; fallbackMessage?: string } = {}) {
  const pinia = createPinia()
  onTestFinished(() => disposePinia(pinia))
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { render: () => null } }],
  })
  await router.push('/')
  const i18n = createI18n({ legacy: false, locale: 'en', messages })
  const thrown = 'thrown' in options ? options.thrown : new Error('The page could not render')
  const child = defineComponent({
    setup: () => () => {
      throw thrown
    },
  })
  const wrapper = mount(ErrorBoundary, {
    props: {
      logError: false,
      ...(options.fallbackMessage === undefined
        ? {}
        : { fallbackMessage: options.fallbackMessage }),
    },
    slots: { default: child },
    global: {
      plugins: [pinia, router, i18n],
      stubs: { AnimatedIcon: { template: '<span />' } },
    },
  })
  await nextTick()
  const copyButton = wrapper.get('.error-actions button:nth-child(2)')
  return { wrapper, copyButton, i18n }
}

describe('ErrorBoundary message language', () => {
  it.each([
    { label: 'null', thrown: null },
    { label: 'undefined', thrown: undefined },
    { label: 'a number', thrown: 42 },
    { label: 'an empty string', thrown: '' },
    { label: 'a whitespace-only string', thrown: ' \t ' },
    { label: 'an empty object message', thrown: { message: '' } },
    { label: 'a whitespace-only object message', thrown: { message: ' \t ' } },
    { label: 'a non-string object message', thrown: { message: 42 } },
    { label: 'an empty Error message', thrown: new Error('') },
  ])('localizes $label without recreating the captured error', async ({ thrown }) => {
    const { wrapper, i18n } = await mountFailedBoundary({ thrown })
    const messageElement = wrapper.get('.error-message').element
    const event = wrapper.emitted('error')?.[0]
    const details = wrapper.get('.error-stack').element.textContent
    const timestamp = wrapper.get('.error-meta span:last-child').text()
    expect(messageElement.textContent).toBe(messages.en.common.error)
    expect(event?.[0]).toBeInstanceOf(Error)

    for (const locale of localeSequence) {
      i18n.global.locale.value = locale
      await nextTick()
      expect(wrapper.get('.error-message').element).toBe(messageElement)
      expect(messageElement.textContent).toBe(messages[locale].common.error)
      expect(wrapper.get('.error-stack').element.textContent).toBe(details)
      expect(wrapper.get('.error-meta span:last-child').text()).toBe(timestamp)
      expect(wrapper.emitted('error')).toHaveLength(1)
      expect(wrapper.emitted('error')?.[0]).toBe(event)
    }
    expect(copyToClipboard).not.toHaveBeenCalled()
  })

  it.each([
    {
      label: 'an Error with generic-looking text',
      thrown: new Error('An unexpected error occurred'),
      message: 'An unexpected error occurred',
    },
    {
      label: 'an Error with key-like text',
      thrown: new Error('common.error'),
      message: 'common.error',
    },
    { label: 'an Error with only whitespace', thrown: new Error(' \t '), message: ' \t ' },
    {
      label: 'a string with generic-looking text',
      thrown: 'An unexpected error occurred',
      message: 'An unexpected error occurred',
    },
    { label: 'a string with key-like text', thrown: 'common.error', message: 'common.error' },
    {
      label: 'a string with surrounding whitespace',
      thrown: '  The detail is unavailable \n',
      message: '  The detail is unavailable \n',
    },
    {
      label: 'an object with generic-looking text',
      thrown: { message: 'An unexpected error occurred' },
      message: 'An unexpected error occurred',
    },
    {
      label: 'an object with key-like text',
      thrown: { message: 'common.error' },
      message: 'common.error',
    },
    {
      label: 'an object with surrounding whitespace',
      thrown: { message: '  The preview failed \n' },
      message: '  The preview failed \n',
    },
  ])('preserves $label when the language changes', async ({ thrown, message }) => {
    const { wrapper, i18n } = await mountFailedBoundary({ thrown })
    const messageElement = wrapper.get('.error-message').element
    const event = wrapper.emitted('error')?.[0]
    const details = wrapper.get('.error-stack').element.textContent
    expect(messageElement.textContent).toBe(message)

    for (const locale of localeSequence) {
      i18n.global.locale.value = locale
      await nextTick()
      expect(wrapper.get('.error-message').element).toBe(messageElement)
      expect(messageElement.textContent).toBe(message)
      expect(wrapper.get('.error-stack').element.textContent).toBe(details)
      expect(wrapper.emitted('error')).toHaveLength(1)
      expect(wrapper.emitted('error')?.[0]).toBe(event)
    }
    expect(copyToClipboard).not.toHaveBeenCalled()
  })

  it('updates a later fallback and restores the localized generic message when it is cleared', async () => {
    const { wrapper, i18n } = await mountFailedBoundary({ thrown: undefined })
    const details = wrapper.get('.error-stack').element.textContent
    const timestamp = wrapper.get('.error-meta span:last-child').text()
    const event = wrapper.emitted('error')?.[0]
    await wrapper.setProps({ fallbackMessage: 'A later fallback' })
    i18n.global.locale.value = 'zh-CN'
    await nextTick()

    expect(wrapper.get('.error-message').text()).toBe('A later fallback')
    await wrapper.setProps({ fallbackMessage: '' })
    expect(wrapper.get('.error-message').text()).toBe(messages['zh-CN'].common.error)
    expect(wrapper.get('.error-stack').element.textContent).toBe(details)
    expect(wrapper.get('.error-meta span:last-child').text()).toBe(timestamp)
    expect(wrapper.emitted('error')).toHaveLength(1)
    expect(wrapper.emitted('error')?.[0]).toBe(event)
  })

  it('updates an explicit fallback across languages without rewriting the captured report', async () => {
    const fallbackMessage = '  common.error  '
    const { wrapper, i18n } = await mountFailedBoundary({ thrown: undefined, fallbackMessage })
    const details = wrapper.get('.error-stack').element.textContent
    const timestamp = wrapper.get('.error-meta span:last-child').text()
    const event = wrapper.emitted('error')?.[0]
    expect(wrapper.get('.error-message').element.textContent).toBe(fallbackMessage)
    await wrapper.setProps({ fallbackMessage: 'A later fallback' })

    for (const locale of localeSequence) {
      i18n.global.locale.value = locale
      await nextTick()
      expect(wrapper.get('.error-message').element.textContent).toBe('A later fallback')
      expect(wrapper.get('.error-stack').element.textContent).toBe(details)
      expect(wrapper.get('.error-meta span:last-child').text()).toBe(timestamp)
      expect(wrapper.emitted('error')).toHaveLength(1)
      expect(wrapper.emitted('error')?.[0]).toBe(event)
    }
    expect(copyToClipboard).not.toHaveBeenCalled()
  })

  it('copies the current generic translation while retaining the captured technical report', async () => {
    vi.mocked(copyToClipboard).mockResolvedValueOnce(true)
    const { wrapper, copyButton, i18n } = await mountFailedBoundary({ thrown: undefined })
    const details = wrapper.get('.error-stack').element.textContent
    const timestamp = wrapper.get('.error-meta span:last-child').text()
    const event = wrapper.emitted('error')?.[0]
    i18n.global.locale.value = 'ja'
    await nextTick()
    await copyButton.trigger('click')
    await flushPromises()

    expect(copyToClipboard).toHaveBeenCalledExactlyOnceWith(
      [messages.ja.common.error, details, 'Time: ' + timestamp].join('\n'),
      expect.any(AbortSignal)
    )
    expect(vi.mocked(copyToClipboard).mock.calls[0]?.[1]?.aborted).toBe(false)
    expect(details).toContain('Error: An unexpected error occurred')
    expect(wrapper.get('.error-stack').element.textContent).toBe(details)
    expect(wrapper.emitted('error')).toHaveLength(1)
    expect(wrapper.emitted('error')?.[0]).toBe(event)
    expect(copyButton.text()).toBe(messages.ja.error.copySuccess)
  })
})

describe('ErrorBoundary report language', () => {
  it.each(['idle', 'success', 'failure'] as const)(
    'updates the %s copy label without recreating the error or copying again',
    async (state) => {
      const { wrapper, copyButton, i18n } = await mountFailedBoundary()
      const key =
        state === 'idle' ? 'copyReport' : state === 'success' ? 'copySuccess' : 'copyFailed'
      if (state !== 'idle') {
        vi.mocked(copyToClipboard).mockResolvedValueOnce(state === 'success')
        await copyButton.trigger('click')
        await flushPromises()
      }
      expect(copyButton.text()).toBe(messages.en.error[key])

      for (const locale of localeSequence) {
        i18n.global.locale.value = locale
        await nextTick()
        expect(copyButton.text()).toBe(messages[locale].error[key])
        expect(wrapper.get('.error-message').text()).toBe('The page could not render')
        expect(wrapper.emitted('error')).toHaveLength(1)
      }
      expect(copyToClipboard).toHaveBeenCalledTimes(state === 'idle' ? 0 : 1)
    }
  )

  it.each([true, false])(
    'uses the active language when a pending copy returns %s',
    async (success) => {
      const pending = Promise.withResolvers<boolean>()
      vi.mocked(copyToClipboard).mockReturnValueOnce(pending.promise)
      const { wrapper, copyButton, i18n } = await mountFailedBoundary()
      await copyButton.trigger('click')
      i18n.global.locale.value = 'ja'
      await nextTick()
      expect(copyButton.text()).toBe(messages.ja.error.copyReport)

      pending.resolve(success)
      await flushPromises()
      const key = success ? 'copySuccess' : 'copyFailed'
      expect(copyButton.text()).toBe(messages.ja.error[key])
      i18n.global.locale.value = 'en'
      await nextTick()
      expect(copyButton.text()).toBe(messages.en.error[key])
      expect(wrapper.emitted('error')).toHaveLength(1)
      expect(copyToClipboard).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('The page could not render'),
        expect.any(AbortSignal)
      )
      expect(vi.mocked(copyToClipboard).mock.calls[0]?.[1]?.aborted).toBe(false)
    }
  )
})
