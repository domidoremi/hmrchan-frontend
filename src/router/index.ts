/**
 * Vue Router Configuration
 */

import {
  createRouter,
  createWebHistory,
  type RouteLocationNormalized,
  type RouteRecordRaw,
  type RouteLocationNormalizedLoadedGeneric,
} from 'vue-router'
import i18n from '@/i18n'
import { journalLegacyView } from '@/features/journal/legacyView'
import {
  getRiskMode,
  setCurrentSecurityLevel,
  type DataSensitivity,
  type SecurityLevel,
} from '@/security/runtimeState'
import { ensureAuthStoreLoaded } from '@/services/authSurface'
import { prefersReducedMotion } from '@/utils/performance'
import {
  cancelPendingCommentScroll,
  getCommentScrollPosition,
  getLinkedCommentId,
} from './commentAnchor'
import { syncRoutePageMeta, watchRoutePageMeta } from './routePageMeta'
import {
  buildLoginRedirect,
  getContractResourceRouteId,
  resolveInvalidContractResourceRedirect,
  resolveRouteAuthStoreLoadPolicy,
  resolveRouteSecurityLevel,
  resolveUnauthenticatedRouteRedirect,
  shouldRedirectAuthenticatedGuestRoute,
} from './routeSecurityPolicy'
import { buildSensitiveReauthRedirect, isSensitiveReauthLoginRoute } from './sensitiveReauth'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string | ((route: RouteLocationNormalizedLoadedGeneric) => string)
    description?: string
    requiresAuth?: boolean
    guestOnly?: boolean
    securityLevel?: SecurityLevel
    dataSensitivity?: DataSensitivity
    appUpdateMode?: 'auto' | 'prompt'
    /** Show global footer on this route */
    showFooter?: boolean
    /** Stable view key used to preserve component instance across modal/detail URL changes */
    viewKey?: string
    /** Preserve scroll position when navigating within the same stable view */
    preserveScrollOnIntraViewNav?: boolean
    /** Allow page content to render directly under the navbar without shell padding/background */
    extendContentUnderNavbar?: boolean
  }
}

function resolveViewKey(route: RouteLocationNormalized): string | null {
  const viewKey = route.meta.viewKey
  if (typeof viewKey !== 'string') return null
  const trimmed = viewKey.trim()
  return trimmed.length > 0 ? trimmed : null
}

function shouldPreserveIntraViewNavigation(
  to: RouteLocationNormalized,
  from: RouteLocationNormalized
): boolean {
  if (to.fullPath === from.fullPath) {
    return true
  }

  if (
    to.path === from.path &&
    to.hash === from.hash &&
    ['/explore', '/schedule', '/profile/favorites'].includes(to.path)
  )
    return true

  const toViewKey = resolveViewKey(to)
  if (!toViewKey || toViewKey !== resolveViewKey(from)) return false

  return Boolean(to.meta.preserveScrollOnIntraViewNav || from.meta.preserveScrollOnIntraViewNav)
}

export function shouldPreserveScrollForNavigation(
  to: Pick<RouteLocationNormalized, 'fullPath' | 'meta'> &
    Partial<Pick<RouteLocationNormalized, 'path' | 'hash'>>,
  from: Pick<RouteLocationNormalized, 'fullPath' | 'meta'> &
    Partial<Pick<RouteLocationNormalized, 'path' | 'hash'>>
): boolean {
  return shouldPreserveIntraViewNavigation(
    to as RouteLocationNormalized,
    from as RouteLocationNormalized
  )
}

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    component: () => import('@/features/journal/JournalPage.vue'),
    meta: {
      title: 'nav.home',
      showFooter: true,
      viewKey: 'home',
      preserveScrollOnIntraViewNav: true,
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/explore',
    name: 'explore',
    component: () => import('@/features/journal/JournalPage.vue'),
    meta: { title: 'nav.explore', securityLevel: 'public', dataSensitivity: 'none' },
  },
  {
    path: '/search',
    name: 'search',
    component: journalLegacyView(() => import('@/views/SearchPage.vue')),
    meta: {
      title: 'nav.search',
      appUpdateMode: 'prompt',
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/post/:id',
    name: 'post-detail',
    component: journalLegacyView(() => import('@/views/PostDetailPage.vue')),
    meta: {
      title: 'nav.postDetail',
      securityLevel: 'public',
      dataSensitivity: 'none',
      extendContentUnderNavbar: true,
    },
  },
  {
    path: '/authors',
    name: 'authors',
    component: journalLegacyView(() => import('@/views/AuthorsPage.vue')),
    meta: { title: 'nav.authors', securityLevel: 'public', dataSensitivity: 'none' },
  },
  {
    path: '/community',
    component: () => import('@/layouts/CommunityLayout.vue'),
    meta: {
      title: 'community.title',
      appUpdateMode: 'prompt',
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
    children: [
      {
        path: '',
        name: 'community',
        component: () => import('@/features/journal/JournalPage.vue'),
      },
      {
        path: 'discussions/:id',
        name: 'discussion-detail',
        component: journalLegacyView(() => import('@/views/DiscussionDetailPage.vue')),
        meta: {
          title: 'community.recentDiscussions',
          appUpdateMode: 'auto',
          securityLevel: 'public',
          dataSensitivity: 'none',
        },
      },
    ],
  },
  {
    path: '/discussion/:id',
    redirect: (to) => ({
      name: 'discussion-detail',
      params: { id: to.params['id'] },
      query: to.query,
      hash: to.hash,
    }),
  },
  {
    path: '/discussions/:id',
    redirect: (to) => ({
      name: 'discussion-detail',
      params: { id: to.params['id'] },
      query: to.query,
      hash: to.hash,
    }),
  },
  {
    path: '/author/:id',
    name: 'author-detail',
    component: journalLegacyView(() => import('@/views/AuthorDetailPage.vue')),
    meta: { title: 'nav.authorDetail', securityLevel: 'public', dataSensitivity: 'none' },
  },
  {
    path: '/users/:id',
    name: 'user-public-profile',
    component: journalLegacyView(() => import('@/views/UserPublicProfilePage.vue')),
    meta: {
      title: 'nav.userProfile',
      requiresAuth: true,
      appUpdateMode: 'prompt',
      securityLevel: 'authenticated',
      dataSensitivity: 'profile',
    },
  },
  {
    path: '/profile',
    component: () => import('@/layouts/ProfileLayout.vue'),
    meta: {
      requiresAuth: true,
      appUpdateMode: 'prompt',
      securityLevel: 'authenticated',
      dataSensitivity: 'profile',
    },
    children: [
      {
        path: '',
        name: 'profile',
        component: journalLegacyView(() => import('@/views/ProfilePage.vue')),
        meta: { title: 'nav.profile', securityLevel: 'authenticated', dataSensitivity: 'profile' },
      },
      {
        path: 'notifications',
        name: 'profile-notifications',
        component: journalLegacyView(() => import('@/views/ProfileNotificationsPage.vue')),
        meta: {
          title: 'profile.tabs.notifications',
          securityLevel: 'authenticated',
          dataSensitivity: 'profile',
        },
      },
      {
        path: 'security',
        name: 'profile-security',
        component: journalLegacyView(() => import('@/views/ProfileSecurityPage.vue')),
        meta: {
          title: 'profile.securityHubTitle',
          securityLevel: 'sensitive',
          dataSensitivity: 'security',
        },
      },
      {
        path: 'devices',
        name: 'profile-devices',
        redirect: {
          name: 'profile-security',
          hash: '#devices',
        },
        meta: {
          title: 'profile.securityHubTitle',
          securityLevel: 'sensitive',
          dataSensitivity: 'security',
        },
      },
      {
        path: 'settings',
        name: 'profile-settings',
        component: journalLegacyView(() => import('@/views/ProfileSettingsPage.vue')),
        meta: {
          title: 'nav.profileSettings',
          securityLevel: 'sensitive',
          dataSensitivity: 'security',
        },
      },
      {
        path: 'favorites',
        name: 'profile-favorites',
        component: () => import('@/features/journal/JournalPage.vue'),
        meta: {
          title: 'profile.tabs.favorites',
          securityLevel: 'authenticated',
          dataSensitivity: 'profile',
        },
      },
      {
        path: 'comments',
        name: 'profile-comments',
        component: journalLegacyView(() => import('@/views/profile/ProfileSectionPage.vue')),
        props: { sectionId: 'comments' },
        meta: {
          title: 'profile.tabs.comments',
          securityLevel: 'authenticated',
          dataSensitivity: 'profile',
        },
      },
      {
        path: 'likes',
        name: 'profile-likes',
        component: journalLegacyView(() => import('@/views/profile/ProfileSectionPage.vue')),
        props: { sectionId: 'likes' },
        meta: {
          title: 'profile.tabs.likes',
          securityLevel: 'authenticated',
          dataSensitivity: 'profile',
        },
      },
      {
        path: 'comment-favorites',
        name: 'profile-comment-favorites',
        component: journalLegacyView(() => import('@/views/profile/ProfileSectionPage.vue')),
        props: { sectionId: 'comment-favorites' },
        meta: {
          title: 'profile.tabs.commentFavorites',
          securityLevel: 'authenticated',
          dataSensitivity: 'profile',
        },
      },
      {
        path: 'history',
        name: 'profile-history',
        component: journalLegacyView(() => import('@/views/profile/ProfileSectionPage.vue')),
        props: { sectionId: 'history' },
        meta: {
          title: 'profile.tabs.history',
          securityLevel: 'authenticated',
          dataSensitivity: 'profile',
        },
      },
      {
        path: 'reports',
        name: 'profile-reports',
        component: journalLegacyView(() => import('@/views/profile/ProfileSectionPage.vue')),
        props: { sectionId: 'reports' },
        meta: {
          title: 'profile.tabs.reports',
          securityLevel: 'authenticated',
          dataSensitivity: 'profile',
        },
      },
      {
        path: 'security-activity',
        name: 'profile-security-activity',
        redirect: {
          name: 'profile-security',
          hash: '#activity',
        },
        meta: {
          title: 'profile.securityHubTitle',
          securityLevel: 'sensitive',
          dataSensitivity: 'security',
        },
      },
      {
        path: 'followers',
        name: 'profile-followers',
        component: journalLegacyView(() => import('@/views/profile/ProfileSectionPage.vue')),
        props: { sectionId: 'followers' },
        meta: {
          title: 'profile.tabs.followers',
          securityLevel: 'authenticated',
          dataSensitivity: 'profile',
        },
      },
      {
        path: 'following',
        name: 'profile-following',
        component: journalLegacyView(() => import('@/views/profile/ProfileSectionPage.vue')),
        props: { sectionId: 'following' },
        meta: {
          title: 'profile.tabs.following',
          securityLevel: 'authenticated',
          dataSensitivity: 'profile',
        },
      },
      {
        path: 'blocked',
        name: 'profile-blocked',
        component: journalLegacyView(() => import('@/views/profile/ProfileSectionPage.vue')),
        props: { sectionId: 'blocked' },
        meta: {
          title: 'profile.tabs.blocked',
          securityLevel: 'authenticated',
          dataSensitivity: 'profile',
        },
      },
    ],
  },
  {
    path: '/favorites',
    redirect: (to) => ({
      path: '/profile/favorites',
      query: to.query,
      hash: to.hash,
    }),
  },
  {
    path: '/settings/profile',
    redirect: '/profile/settings',
  },
  {
    path: '/login',
    name: 'login',
    component: journalLegacyView(() => import('@/views/LoginPage.vue')),
    meta: {
      title: 'nav.login',
      guestOnly: true,
      appUpdateMode: 'prompt',
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/session-unavailable',
    name: 'session-unavailable',
    component: journalLegacyView(() => import('@/views/SessionUnavailablePage.vue')),
    meta: {
      title: 'auth.sessionUnavailable.title',
      appUpdateMode: 'prompt',
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/auth/callback',
    name: 'auth-callback',
    component: journalLegacyView(() => import('@/views/AuthCallbackPage.vue')),
    meta: {
      title: 'auth.callback.title',
      appUpdateMode: 'prompt',
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/auth/passkeys/recovery',
    name: 'passkey-recovery',
    component: journalLegacyView(() => import('@/views/PasskeyRecoveryPage.vue')),
    meta: {
      title: 'auth.passkeyRecovery.title',
      guestOnly: true,
      appUpdateMode: 'prompt',
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/auth/passkeys/recovery/:id',
    name: 'passkey-recovery-detail',
    component: journalLegacyView(() => import('@/views/PasskeyRecoveryStatusPage.vue')),
    meta: {
      title: 'auth.passkeyRecovery.statusTitle',
      guestOnly: true,
      appUpdateMode: 'prompt',
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/register',
    name: 'register',
    component: journalLegacyView(() => import('@/views/RegisterPage.vue')),
    meta: {
      title: 'nav.register',
      guestOnly: true,
      appUpdateMode: 'prompt',
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/forgot-password',
    name: 'forgot-password',
    component: journalLegacyView(() => import('@/views/ForgotPasswordPage.vue')),
    meta: {
      title: 'email.forgotPasswordTitle',
      guestOnly: true,
      appUpdateMode: 'prompt',
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/reset-password',
    name: 'reset-password',
    component: journalLegacyView(() => import('@/views/ResetPasswordPage.vue')),
    meta: {
      title: 'email.resetPasswordTitle',
      guestOnly: true,
      appUpdateMode: 'prompt',
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/verify-email',
    name: 'verify-email',
    component: journalLegacyView(() => import('@/views/VerifyEmailPage.vue')),
    meta: {
      title: 'email.verifyTitle',
      appUpdateMode: 'prompt',
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/contact',
    name: 'contact',
    component: journalLegacyView(() => import('@/views/ContactPage.vue')),
    meta: {
      title: 'nav.contact',
      showFooter: true,
      appUpdateMode: 'prompt',
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/schedule',
    name: 'schedule',
    component: () => import('@/features/journal/JournalPage.vue'),
    meta: {
      title: 'nav.schedule',
      viewKey: 'schedule',
      preserveScrollOnIntraViewNav: true,
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/schedule/:id',
    name: 'schedule-detail',
    component: journalLegacyView(() => import('@/views/SchedulePage.vue')),
    meta: {
      title: 'nav.schedule',
      viewKey: 'schedule',
      preserveScrollOnIntraViewNav: true,
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/about',
    name: 'about',
    component: journalLegacyView(() => import('@/views/AboutPage.vue')),
    meta: {
      title: 'nav.about',
      showFooter: true,
      securityLevel: 'public',
      dataSensitivity: 'none',
    },
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: journalLegacyView(() => import('@/views/NotFoundPage.vue')),
    meta: { title: 'error.notFound', securityLevel: 'public', dataSensitivity: 'none' },
  },
]

function getNavigationScrollBehavior(): ScrollBehavior {
  if (typeof document === 'undefined') return 'smooth'
  const root = document.documentElement
  const motion = root.dataset['motion']
  const journalMotion = document.body.dataset['motion']
  if (
    motion === 'none' ||
    motion === 'reduced' ||
    journalMotion === 'reduced' ||
    (journalMotion !== 'full' && prefersReducedMotion())
  ) {
    return 'instant'
  }
  return root.dataset['smoothScroll'] ? 'auto' : 'smooth'
}

let cancelSavedScroll: (() => void) | undefined

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    cancelSavedScroll?.()
    cancelPendingCommentScroll()
    const smoothBehavior = getNavigationScrollBehavior()

    if (savedPosition) {
      return new Promise((resolve) => {
        const targetLeft = savedPosition.left ?? 0
        const targetTop = savedPosition.top ?? 0
        const maxWaitMs = 2000
        let frame: number
        const cancel = () => finish(false)
        const finish = (restore: boolean) => {
          cancelAnimationFrame(frame)
          window.clearTimeout(timeout)
          window.removeEventListener('wheel', cancel)
          window.removeEventListener('touchmove', cancel)
          cancelSavedScroll = undefined
          resolve(restore ? { left: targetLeft, top: targetTop, behavior: 'auto' } : false)
        }

        const check = () => {
          const maxScrollable = Math.max(
            0,
            document.documentElement.scrollHeight - window.innerHeight
          )
          if (maxScrollable >= targetTop) {
            finish(true)
            return
          }

          frame = requestAnimationFrame(check)
        }

        cancelSavedScroll = cancel
        window.addEventListener('wheel', cancel, { passive: true })
        window.addEventListener('touchmove', cancel, { passive: true })
        const timeout = window.setTimeout(() => finish(true), maxWaitMs)
        frame = requestAnimationFrame(check)
      })
    }
    if (shouldPreserveIntraViewNavigation(to, from)) {
      return false
    }
    if (to.name === 'post-detail' || to.name === 'discussion-detail') {
      const commentId = getLinkedCommentId(to.hash)
      if (commentId) return getCommentScrollPosition(commentId, smoothBehavior)
    }
    if (to.hash && to.name !== 'not-found') {
      return { el: to.hash, behavior: smoothBehavior }
    }
    return { top: 0, behavior: smoothBehavior }
  },
})

if (import.meta.env.DEV) {
  router.addRoute({
    path: '/__journal/:page',
    component: () => import('@/features/journal/JournalPage.vue'),
    meta: { securityLevel: 'public', dataSensitivity: 'none' },
  })
}

router.beforeEach(async (to) => {
  const invalidContractResourceRedirect = resolveInvalidContractResourceRedirect(to)
  if (invalidContractResourceRedirect) return invalidContractResourceRedirect

  const securityLevel = resolveRouteSecurityLevel(to)
  const authLoadPolicy = resolveRouteAuthStoreLoadPolicy(to)
  const authStore = authLoadPolicy.load
    ? await ensureAuthStoreLoaded({ initialize: authLoadPolicy.initialize })
    : null
  const isAuthenticated = authStore?.isAuthenticated ?? false

  const unauthenticatedRedirect = resolveUnauthenticatedRouteRedirect({
    route: to,
    isAuthenticated,
    isInitialized: authStore?.isInitialized,
  })
  if (unauthenticatedRedirect) return unauthenticatedRedirect

  if (securityLevel === 'authenticated' && authStore?.isAuthenticated) {
    await authStore.ensureFreshAuthz('authenticated')
  }

  if (securityLevel === 'sensitive') {
    if (!authStore?.isAuthenticated) {
      return buildLoginRedirect(to.fullPath)
    }
    if (getRiskMode() === 'degraded') {
      return buildSensitiveReauthRedirect(to)
    }

    const allowed = await authStore.ensureFreshAuthz('sensitive')
    if (!allowed) {
      return buildLoginRedirect(to.fullPath)
    }
  }

  if (
    shouldRedirectAuthenticatedGuestRoute({
      guestOnly: to.meta.guestOnly ?? false,
      isAuthenticated,
      sensitiveReauthLogin: isSensitiveReauthLoginRoute(to),
    })
  ) {
    return '/'
  }

  return true
})

let finishPostVisit: ((leftAt: number) => void) | undefined

router.afterEach((to, from, failure) => {
  if (failure) return

  setCurrentSecurityLevel(
    to.meta.securityLevel ?? (to.meta.requiresAuth ? 'authenticated' : 'public')
  )
  syncRoutePageMeta(to, i18n.global)

  const id = getContractResourceRouteId(to)
  if (to.name === from.name && id === getContractResourceRouteId(from)) return

  const now = performance.now()
  finishPostVisit?.(now)
  finishPostVisit = undefined

  if (typeof id !== 'string') return
  if (to.name === 'post-detail') {
    const visit = import('@/utils/cache/smartPrefetch')
      .then(({ startPostVisit }) => startPostVisit(id))
      .catch(() => undefined)
    finishPostVisit = (leftAt) => {
      void visit.then((finish) => finish?.(leftAt - now)).catch(() => undefined)
    }
  } else if (to.name === 'author-detail') {
    void import('@/utils/cache/smartPrefetch')
      .then(({ recordAccess }) => recordAccess('author', id))
      .catch(() => undefined)
  }
})

watchRoutePageMeta(router.currentRoute, i18n.global)

export default router
