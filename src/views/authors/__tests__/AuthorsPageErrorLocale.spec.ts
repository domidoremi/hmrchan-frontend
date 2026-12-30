import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { ApiError, handleTransportError } from '@/api/client/error-mapping'
import AuthorsPage from '@/views/AuthorsPage.vue'

const mocks = vi.hoisted(() => ({
  listAuthors: vi.fn(),
  getList: vi.fn(),
  setList: vi.fn(),
  getPublicSnapshot: vi.fn(),
  setPublicSnapshot: vi.fn(),
  routerPush: vi.fn(),
}))

vi.mock('@/i18n', async () => {
  const { createI18n } = await import('vue-i18n')
  return {
    default: createI18n({
      legacy: false,
      locale: 'ja',
      fallbackLocale: 'en',
      messages: {
        en: (await import('@/i18n/locales/en.json')).default,
        ja: (await import('@/i18n/locales/ja.json')).default,
        'zh-CN': (await import('@/i18n/locales/zh-CN.json')).default,
        'zh-TW': (await import('@/i18n/locales/zh-TW.json')).default,
      },
    }),
  }
})
vi.mock('@/api', async () => {
  const { ApiError } = await import('@/api/client/error-mapping')
  return { authorService: { listAuthors: mocks.listAuthors }, ApiError }
})
vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@/api/client/error-mapping')
  return { ApiError }
})
vi.mock('@/utils/cache', () => ({
  authorCache: { getList: mocks.getList, setList: mocks.setList },
  getPublicSnapshot: mocks.getPublicSnapshot,
  setPublicSnapshot: mocks.setPublicSnapshot,
}))
vi.mock('@/composables/useInfiniteScroll', () => ({ useInfiniteScroll: vi.fn() }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ fullPath: '/authors' }),
  useRouter: () => ({ push: mocks.routerPush }),
}))
vi.mock('@/components/appearance', () => ({
  PageHeroShell: { template: '<header><slot name="heading" /><slot name="actions" /></header>' },
  ControlButton: { template: '<button type="button"><slot /></button>' },
}))
vi.mock('@/components/business/AuthorCard.vue', () => ({
  default: {
    props: ['author'],
    template: '<article class="test-author-card">{{ author.username }}</article>',
  },
}))
vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    emits: ['load-more'],
    template: '<button class="load-more" @click="$emit(\'load-more\')" />',
  },
}))
vi.mock('@/components/ui/Skeleton.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/ui/Button.vue', () => ({
  default: { props: ['loading'], template: '<button type="button"><slot /></button>' },
}))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({ default: { template: '<span />' } }))

const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
type TestLocale = keyof typeof translations
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'en'] as const

enableAutoUnmount(afterEach)
let pinia: ReturnType<typeof createPinia>
beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  i18n.global.locale.value = 'ja'
  mocks.listAuthors.mockReset().mockRejectedValue(new Error('Unexpected author page request'))
  mocks.getList.mockReset().mockResolvedValue(undefined)
  mocks.setList.mockReset().mockResolvedValue(undefined)
  mocks.getPublicSnapshot.mockReset().mockResolvedValue(undefined)
  mocks.setPublicSnapshot.mockReset().mockResolvedValue(undefined)
  mocks.routerPush.mockReset()
})

async function interruptedResponseError(): Promise<ApiError> {
  const body = new ReadableStream({
    start(controller) {
      controller.error(new Error('Response body interrupted'))
    },
  })
  try {
    await new Response(body).json()
  } catch (readError) {
    try {
      await handleTransportError(readError, true)
    } catch (error) {
      if (error instanceof ApiError) return error
      throw error
    }
  }
  throw new Error('Expected an interrupted response to produce an ApiError')
}

const render = () => mount(AuthorsPage, { attachTo: document.body, global: { plugins: [i18n] } })

async function switchErrorLanguages(
  wrapper: VueWrapper,
  expectedDescription: (locale: TestLocale) => string
) {
  const state = wrapper.get('.state-indicator--error')
  const description = state.get('.state-indicator__description')
  const retry = state.get<HTMLButtonElement>('.state-indicator__actions button')
  expect(description.text()).toBe(expectedDescription('ja'))
  retry.element.focus()
  for (const locale of languageChanges) {
    i18n.global.locale.value = locale
    await nextTick()
    expect(wrapper.get('.state-indicator--error').element).toBe(state.element)
    expect(wrapper.get('.state-indicator__description').element).toBe(description.element)
    expect(description.text()).toBe(expectedDescription(locale))
    expect(wrapper.get('.state-indicator__actions button').element).toBe(retry.element)
    expect(retry.text()).toBe(translations[locale].common.retry)
    expect(document.activeElement).toBe(retry.element)
    expect(mocks.listAuthors).toHaveBeenCalledOnce()
  }
  return retry
}

describe('AuthorsPage error language', () => {
  it('restores the directory snapshot and its cursor after an interrupted response', async () => {
    mocks.listAuthors
      .mockRejectedValueOnce(await interruptedResponseError())
      .mockResolvedValueOnce({
        items: [{ id: 'second', platform: 'youtube', username: 'Live', is_verified: false }],
        next_cursor: null,
        has_more: false,
      })
    mocks.getPublicSnapshot.mockResolvedValueOnce({
      items: [{ id: 'first', platform: 'youtube', username: 'Saved', is_verified: false }],
      next_cursor: 'saved-cursor',
      has_more: true,
    })
    const wrapper = render()
    await flushPromises()
    expect(mocks.getPublicSnapshot).toHaveBeenCalledExactlyOnceWith('authors/list', {
      cursor: null,
      limit: 24,
    })
    expect(wrapper.get('.test-author-card').text()).toBe('Saved')
    expect(mocks.setList).not.toHaveBeenCalled()
    await wrapper.get('.load-more').trigger('click')
    await flushPromises()
    expect(mocks.listAuthors).toHaveBeenLastCalledWith(
      { cursor: 'saved-cursor', limit: 24 },
      expect.anything()
    )
    expect(wrapper.findAll('.test-author-card').map((card) => card.text())).toEqual([
      'Saved',
      'Live',
    ])
  })

  it('does not replace an unmarked status-zero directory error with a snapshot', async () => {
    const message = 'Directory request failed'
    mocks.listAuthors.mockRejectedValueOnce(new ApiError(message, 0))
    const wrapper = render()
    await flushPromises()
    expect(mocks.getPublicSnapshot).not.toHaveBeenCalled()
    expect(wrapper.get('.state-indicator__description').text()).toBe(message)
  })

  it('retranslates a response-body transport failure without a new request or lost retry focus', async () => {
    const error = await interruptedResponseError()
    expect(error.status).toBe(0)
    expect(error.message).toBe(ja.error.networkError)
    mocks.listAuthors.mockRejectedValueOnce(error)
    const wrapper = render()
    await flushPromises()

    const retry = await switchErrorLanguages(
      wrapper,
      (locale) => translations[locale].error.networkError
    )
    mocks.listAuthors.mockResolvedValueOnce({
      items: [
        {
          id: '019b316a-7c00-7000-8000-000000000001',
          platform: 'youtube',
          username: 'Recovered author',
          is_verified: false,
        },
      ],
      next_cursor: null,
      has_more: false,
    })
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
    expect(wrapper.get('.test-author-card').text()).toBe('Recovered author')
    expect(mocks.listAuthors).toHaveBeenCalledTimes(2)
  })

  it('preserves an unmarked custom ApiError message while the surrounding controls change language', async () => {
    const message = 'The author directory cannot be shown for this request.'
    const error = new ApiError(message, 400, 'DIRECTORY_UNAVAILABLE')
    expect(error.messageKey).toBeUndefined()
    mocks.listAuthors.mockRejectedValueOnce(error)
    const wrapper = render()
    await flushPromises()

    await switchErrorLanguages(wrapper, () => message)
  })
})

afterEach(() => disposePinia(pinia))
