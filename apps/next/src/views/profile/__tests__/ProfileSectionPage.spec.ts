import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ProfileLayout from '@/layouts/ProfileLayout.vue'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import ProfileSectionPage from '../ProfileSectionPage.vue'
import { profileSections } from '@/config/profileSections'

type RoutedProfileSectionId = InstanceType<typeof ProfileSectionPage>['$props']['sectionId']
const routedSectionIds = [
  'favorites',
  'comments',
  'likes',
  'comment-favorites',
  'history',
  'reports',
  'followers',
  'following',
  'blocked',
] as const satisfies readonly RoutedProfileSectionId[]
const routedSections = profileSections.filter(
  (section): section is typeof section & { id: RoutedProfileSectionId } =>
    routedSectionIds.some((id) => id === section.id)
)

enableAutoUnmount(afterEach)

const authStore = reactive<{ user: { id: string } | null }>({ user: null })
vi.mock('@/stores', () => ({
  useAuthStore: () => authStore,
  useToastStore: () => ({ success: vi.fn(), error: vi.fn() }),
}))
function setSession(owner: string | null) {
  authStore.user = owner ? { id: owner } : null
  transitionAuthSessionScope(owner)
}
const reports = vi.hoisted(() => ({ getMyReports: vi.fn(), getSummary: vi.fn() }))
vi.mock('@/api', () => ({ reportService: reports, ApiError: class extends Error {} }))
vi.mock('@/composables/usePreferredPageSize', () => ({ usePreferredPageSize: () => ref(20) }))
vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    te: () => false,
  }),
}))

vi.mock('@/components/profile/ProfileSubPageHeader.vue', () => ({
  default: {
    props: ['title', 'hint'],
    template:
      '<header class="profile-sub-page-header-stub"><h1>{{ title }}</h1><p>{{ hint }}</p></header>',
  },
}))

vi.mock('@/components/profile/ProfileFavoritesTab.vue', () => ({
  default: {
    props: ['showHeader'],
    template: '<div class="profile-favorites-tab-stub">favorites:{{ showHeader }}</div>',
  },
}))
vi.mock('@/components/profile/ProfileCommentsTab.vue', () => ({
  default: {
    props: ['showHeader'],
    template: '<div class="profile-comments-tab-stub">comments:{{ showHeader }}</div>',
  },
}))
vi.mock('@/components/profile/ProfileLikesTab.vue', () => ({
  default: {
    props: ['showHeader'],
    template: '<div class="profile-likes-tab-stub">likes:{{ showHeader }}</div>',
  },
}))
vi.mock('@/components/profile/ProfileCommentFavoritesTab.vue', () => ({
  default: {
    props: ['showHeader'],
    template:
      '<div class="profile-comment-favorites-tab-stub">comment-favorites:{{ showHeader }}</div>',
  },
}))
vi.mock('@/components/profile/ProfileHistoryTab.vue', () => ({
  default: {
    props: ['showHeader'],
    template: '<div class="profile-history-tab-stub">history:{{ showHeader }}</div>',
  },
}))

async function mountSection(sectionId: RoutedProfileSectionId) {
  const path = '/profile/' + sectionId
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path, name: sectionId, component: ProfileSectionPage, props: { sectionId } },
      { path: '/login', component: { template: '<h1>Login</h1>' } },
    ],
  })
  await router.push(path)
  return mount(ProfileLayout, {
    global: {
      plugins: [router],
      mocks: { $t: (key: string) => key },
      stubs: { StateIndicator: true },
    },
  })
}

function reportPage(id: string) {
  return {
    items: [
      {
        id,
        target_type: 'comment',
        target_id: 'comment-1',
        reason: 'spam',
        description: id,
        created_at: '2026-04-14T07:00:00.000Z',
      },
    ],
    has_more: false,
    next_cursor: null,
  }
}
vi.mock('@/components/profile/ProfileRelationsTab.vue', () => ({
  default: {
    props: ['mode', 'showHeader'],
    setup: () => ({ loadedFor: authStore.user?.id }),
    template:
      '<div class="profile-relations-tab-stub" :data-owner="loadedFor">relations:{{ mode }}:{{ showHeader }}</div>',
  },
}))

describe('ProfileSectionPage', () => {
  beforeEach(() => {
    setSession('user-a')
    reports.getMyReports.mockReset().mockResolvedValue(reportPage('first report'))
    reports.getSummary.mockReset().mockResolvedValue({ reports: 1 })
  })

  afterEach(() => {
    setSession(null)
  })

  it('does not request a private list when mounted without a session', async () => {
    setSession(null)
    const wrapper = await mountSection('reports')
    await flushPromises()
    expect(wrapper.find('[data-testid="profile-section-content"]').exists()).toBe(false)
    expect(wrapper.get('a').text()).toBe('auth.loginButton')
    expect(reports.getMyReports).not.toHaveBeenCalled()
  })

  it('removes records on sign-out and waits for a session before requesting them again', async () => {
    const wrapper = await mountSection('reports')
    await flushPromises()
    expect(wrapper.text()).toContain('first report')

    setSession(null)
    await nextTick()
    expect(wrapper.find('[data-testid="profile-reports-tab"]').exists()).toBe(false)
    expect(reports.getMyReports).toHaveBeenCalledTimes(1)

    reports.getMyReports.mockResolvedValueOnce(reportPage('next report'))
    setSession('user-b')
    await flushPromises()
    expect(wrapper.text()).toContain('next report')
    expect(wrapper.text()).not.toContain('first report')
    expect(reports.getMyReports).toHaveBeenCalledTimes(2)
  })

  it.each(['user-a', 'user-b'])('ignores a late page after re-entering as %s', async (owner) => {
    const oldPage = Promise.withResolvers<ReturnType<typeof reportPage>>()
    reports.getMyReports
      .mockReturnValueOnce(oldPage.promise)
      .mockResolvedValueOnce(reportPage('current report'))
    const wrapper = await mountSection('reports')
    const signal: AbortSignal = reports.getMyReports.mock.calls[0]![1].signal
    if (owner === 'user-a') setSession(null)
    setSession(owner)
    await flushPromises()
    expect(signal.aborted).toBe(true)
    expect(wrapper.text()).toContain('current report')
    oldPage.resolve(reportPage('stale report'))
    await flushPromises()
    expect(wrapper.text()).not.toContain('stale report')
    expect(reports.getSummary).toHaveBeenCalledTimes(1)
  })

  it('keeps the same list during profile refresh and reloads it for a new account', async () => {
    const wrapper = mount(ProfileSectionPage, { props: { sectionId: 'following' } })
    const list = wrapper.get('.profile-relations-tab-stub')
    expect(list.attributes('data-owner')).toBe('user-a')

    authStore.user = { id: 'user-a' }
    await nextTick()
    expect(wrapper.get('.profile-relations-tab-stub').element).toBe(list.element)

    authStore.user = { id: 'viewer-2' }
    await nextTick()
    expect(wrapper.get('.profile-relations-tab-stub').attributes('data-owner')).toBe('viewer-2')
  })

  it('unmounts private content on logout and waits for the next account', async () => {
    const wrapper = mount(ProfileSectionPage, { props: { sectionId: 'history' } })
    expect(wrapper.find('.profile-history-tab-stub').exists()).toBe(true)

    authStore.user = null
    await nextTick()
    expect(wrapper.find('.profile-history-tab-stub').exists()).toBe(false)

    authStore.user = { id: 'viewer-2' }
    await nextTick()
    expect(wrapper.find('.profile-history-tab-stub').exists()).toBe(true)
  })

  it.each(
    routedSections.map((section) => [section.id, section.labelKey, section.hintKey] as const)
  )('maps %s to the expected header and body component', async (sectionId, labelKey, hintKey) => {
    const wrapper = await mountSection(sectionId)

    const sectionShell = wrapper.get('[data-testid="profile-section-shell"]')
    expect(sectionShell.attributes('data-profile-section')).toBe(sectionId)

    const headerText = wrapper.find('.profile-sub-page-header-stub').text()
    expect(headerText).toContain(labelKey)
    expect(headerText.includes(hintKey ?? '')).toBe(hintKey ? true : true)

    const relationSection =
      sectionId === 'followers' || sectionId === 'following' || sectionId === 'blocked'

    const expectedStubClass = relationSection
      ? '.profile-relations-tab-stub'
      : {
          favorites: '.profile-favorites-tab-stub',
          comments: '.profile-comments-tab-stub',
          likes: '.profile-likes-tab-stub',
          'comment-favorites': '.profile-comment-favorites-tab-stub',
          history: '.profile-history-tab-stub',
          reports: '[data-testid="profile-reports-tab"]',
        }[sectionId]

    expect(expectedStubClass).toBeTruthy()
    expect(wrapper.find(expectedStubClass!).exists()).toBe(true)

    const relationWrapper = wrapper.find('.profile-relations-tab-stub')
    const relationText = relationWrapper.exists() ? relationWrapper.text() : ''
    expect(relationWrapper.exists()).toBe(relationSection)
    expect(relationText).toContain(relationSection ? `relations:${sectionId}:false` : '')
  })
})
