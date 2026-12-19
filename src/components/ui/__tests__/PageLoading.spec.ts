import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import PageLoading from '../PageLoading.vue'

enableAutoUnmount(afterEach)

function mountPageLoading(text?: string) {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: { common: { loading: 'Loading...' } },
      'zh-CN': { common: { loading: '加载中...' } },
    },
  })
  const wrapper = mount(PageLoading, {
    props: text === undefined ? {} : { text },
    global: { plugins: [i18n], stubs: { AnimatedIcon: true } },
  })
  return { wrapper, i18n }
}

describe('PageLoading status', () => {
  it('exposes the loading message as a status and hides the decorative spinner', () => {
    const { wrapper } = mountPageLoading()

    expect(wrapper.get('[role="status"]').text()).toBe('Loading...')
    expect(wrapper.get('.page-loading__visual').attributes('aria-hidden')).toBe('true')
  })

  it('updates the same status region when a custom loading message changes', async () => {
    const { wrapper } = mountPageLoading('Loading photos...')
    const status = wrapper.get('[role="status"]')
    expect(status.text()).toBe('Loading photos...')

    await wrapper.setProps({ text: 'Preparing photos...' })

    expect(wrapper.get('[role="status"]').element).toBe(status.element)
    expect(status.text()).toBe('Preparing photos...')
  })

  it('updates the default loading status when the language changes', async () => {
    const { wrapper, i18n } = mountPageLoading()
    const status = wrapper.get('[role="status"]')

    i18n.global.locale.value = 'zh-CN'
    await nextTick()

    expect(wrapper.get('[role="status"]').element).toBe(status.element)
    expect(status.text()).toBe('加载中...')
  })
})
