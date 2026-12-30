import { enableAutoUnmount, flushPromises, RouterLinkStub, shallowMount } from '@vue/test-utils'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import en from '@/i18n/locales/en.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import ProfileCommentsTab from '../ProfileCommentsTab.vue'
import ProfileLikesTab from '../ProfileLikesTab.vue'
import ProfileCommentFavoritesTab from '../ProfileCommentFavoritesTab.vue'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  getMyComments: vi.fn(),
  getMyLikes: vi.fn(),
  getMyCommentFavorites: vi.fn(),
  getSummary: vi.fn(),
}))

vi.mock('@/api', () => ({
  ApiError: class extends Error {},
  historyService: state,
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => ({ user: { id: 'language-owner' } }),
  useToastStore: () => ({ success: vi.fn(), error: vi.fn() }),
}))
vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => ref(20),
}))

describe('profile comment history language', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-17T15:05:00Z'))
    state.getSummary.mockResolvedValue({
      comments_count: 1,
      likes_count: 1,
      comment_favorites_count: 1,
    })
  })

  afterEach(() => vi.useRealTimers())

  const tabs = [
    {
      name: 'comments',
      component: ProfileCommentsTab,
      list: state.getMyComments,
      action: '.delete-btn',
      actionKey: 'common.delete',
      actionAttribute: 'aria-label',
      time: '.card-time',
      source: '.reply-count',
      sourceKey: 'comment.replies',
    },
    {
      name: 'likes',
      component: ProfileLikesTab,
      list: state.getMyLikes,
      action: '.unlike-btn',
      actionKey: 'profile.unlike',
      actionAttribute: null,
      time: '.comment-date',
      source: '.comment-source',
      sourceKey: 'profile.likedOn',
    },
    {
      name: 'comment favorites',
      component: ProfileCommentFavoritesTab,
      list: state.getMyCommentFavorites,
      action: '.unfav-btn',
      actionKey: 'profile.unfavorite',
      actionAttribute: null,
      time: '.card-date',
      source: '.card-source',
      sourceKey: 'profile.commentOn',
    },
  ]

  it.each(tabs)('updates loaded $name rows without refetching', async (tab) => {
    tab.list.mockResolvedValue({
      items: [
        {
          id: '019ab001-0000-7000-8000-000000000001',
          post_id: '019ab001-0000-7000-8000-000000000002',
          content: 'Original comment',
          created_at: '2026-12-17T15:00:00Z',
          reply_count: 2,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en, 'zh-CN': zhCN },
    })
    const wrapper = shallowMount(tab.component, {
      global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } },
    })
    await flushPromises()

    const row = wrapper.get('.timeline-item')
    const actionLabel = () => {
      const action = row.get(tab.action)
      return tab.actionAttribute ? action.attributes(tab.actionAttribute) : action.text()
    }
    expect(actionLabel()).toBe(i18n.global.t(tab.actionKey))
    expect(row.get(tab.time).text()).toBe('5 minutes ago')
    expect(row.get('.post-link').text()).toBe('Post Detail')
    expect(row.get(tab.source).text()).toContain(i18n.global.t(tab.sourceKey))

    i18n.global.locale.value = 'zh-CN'
    await flushPromises()

    expect(actionLabel()).toBe(i18n.global.t(tab.actionKey))
    expect(row.get(tab.time).text()).toBe('5 分钟前')
    expect(row.get('.post-link').text()).toBe('帖子详情')
    expect(row.get(tab.source).text()).toContain(i18n.global.t(tab.sourceKey))
    expect(wrapper.get('.timeline-item').element).toBe(row.element)
    expect(row.text()).toContain('Original comment')
    expect(tab.list).toHaveBeenCalledOnce()
    expect(state.getSummary).toHaveBeenCalledOnce()
  })

  describe.each(tabs)('$name load failures', (tab) => {
    it.each(['first page', 'next page'])(
      'updates a generic %s error when language changes without refetching',
      async (page) => {
        if (page === 'next page')
          tab.list.mockResolvedValueOnce({
            items: [
              {
                id: '019ab001-0000-7000-8000-000000000001',
                content: 'Original comment',
                created_at: '2026-12-17T15:00:00Z',
              },
            ],
            has_more: true,
            next_cursor: 'page-2',
          })
        tab.list.mockRejectedValueOnce(new Error('History unavailable'))
        const i18n = createI18n({
          legacy: false,
          locale: 'en',
          messages: { en, 'zh-CN': zhCN },
        })
        const wrapper = shallowMount(tab.component, {
          global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } },
        })
        await flushPromises()
        if (page === 'next page') {
          wrapper.getComponent(LoadMoreSection).vm.$emit('load-more')
          await flushPromises()
        }
        const errorText = () =>
          page === 'first page'
            ? wrapper.getComponent(StateIndicator).props('description')
            : wrapper.getComponent(LoadMoreSection).props('errorMessage')
        const initialError = errorText()
        expect(initialError).toBe(i18n.global.t('common.error'))

        i18n.global.locale.value = 'zh-CN'
        await flushPromises()

        expect(errorText()).toBe(i18n.global.t('common.error'))
        expect(errorText()).not.toBe(initialError)
        expect(tab.list).toHaveBeenCalledTimes(page === 'first page' ? 1 : 2)
      }
    )

    it('keeps a server error message when the language changes', async () => {
      tab.list.mockRejectedValueOnce(new ApiError('History unavailable', 503))
      const i18n = createI18n({
        legacy: false,
        locale: 'en',
        messages: { en, 'zh-CN': zhCN },
      })
      const wrapper = shallowMount(tab.component, {
        global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } },
      })
      await flushPromises()
      expect(wrapper.getComponent(StateIndicator).props('description')).toBe('History unavailable')

      i18n.global.locale.value = 'zh-CN'
      await flushPromises()

      expect(wrapper.getComponent(StateIndicator).props('description')).toBe('History unavailable')
      expect(tab.list).toHaveBeenCalledOnce()
    })
  })
})
