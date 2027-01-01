/**
 * Vue Router Configuration
 */

import {
  createRouter,
  createWebHistory,
  isNavigationFailure,
  NavigationFailureType,
  type RouteLocationNormalized,
  type RouteRecordRaw,
  type RouterScrollBehavior,
  type RouteLocationNormalizedLoadedGeneric,
} from 'vue-router'
import { ApiError } from '@/api/client/error-mapping'
import i18n from '@/i18n'
import { prefersReducedMotion } from '@/utils/performance'
import { findSecurityPanelByHash } from '@/views/profile-security/profileSecurityPageModel'
import { resolveCommentAnchor } from '@/composables/useCommentAnchor'
import {
  isHomeSectionRoute,
  requestHomeSectionAnchor,
  restoreHomeChapterFocus,
} from '@/features/journal/editions/homeAnchor'
import { journalLegacyView } from '@/features/journal/legacyView'
import {
  getRiskMode,
  setCurrentSecurityLevel,
  type DataSensitivity,
  type SecurityLevel,
} from '@/security/runtimeState'
import { isRetryableSessionStatus } from '@/services/authSessionRetry'
import { captureAuthSessionSnapshot } from '@/services/authSessionScope'
import { ensureAuthStoreLoaded } from '@/services/authSurface'
import { useToastStore } from '@/stores/toast'
import { syncRoutePageMeta, watchRoutePageMeta } from './routePageMeta'
import {
  buildSessionUnavailableRedirect,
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
    sensitiveSessionEpoch?: number
    dataSensitivity?: DataSensitivity
    appUpdateMode?: 'auto' | 'prompt'
    /** Show global footer on this route */
    showFooter?: boolean
    /** Stable view key used to preserve component instance across modal/detail URL changes */
    viewKey?: string
    /** Preserve scroll position when navigating within the same stable view */
    preserveScrollOnIntraViewNav?: boolean
    /** Exact fragment or resolver for anchors rendered after a page's data loads. */
    deferredAnchor?: string | ((hash: string) => string | undefined)
    /** One-shot scroll request on this navigation's merged meta, never the route record. */
    onAnchorMounted?: (element: HTMLElement) => void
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

function resolveDeferredAnchor(route: RouteLocationNormalized): string | undefined {
  const anchor = route.meta.deferredAnchor
  if (typeof anchor === 'function') return anchor(route.hash)
  return anchor === route.hash ? anchor : undefined
}

function shouldPreserveIntraViewNavigation(
  to: RouteLocationNormalized,
  from: RouteLocationNormalized
): boolean {
  if (to.fullPath === from.fullPath) {
    return true
  }

  if (isHomeSectionRoute(to) && to.hash !== from.hash) return false

  if (to.path === from.path && !to.hash && from.hash && from.hash === to.meta.deferredAnchor) {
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
      deferredAnchor: resolveCommentAnchor,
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
          deferredAnchor: resolveCommentAnchor,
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
          deferredAnchor: (hash) => findSecurityPanelByHash(hash)?.hash,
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
          deferredAnchor: '#basic-info',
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

export function createScrollBehavior(): RouterScrollBehavior {
  let cancelPendingRestore: (() => void) | null = null

  return (to, from, savedPosition) => {
    cancelPendingRestore?.()
    cancelPendingRestore = null

    const smoothBehavior: ScrollBehavior = prefersReducedMotion()
      ? 'instant'
      : typeof document !== 'undefined' && document.documentElement.dataset['smoothScroll']
        ? 'auto'
        : 'smooth'

    if (savedPosition) {
      return new Promise((resolve) => {
        const targetLeft = savedPosition.left ?? 0
        const targetTop = savedPosition.top ?? 0
        const maxWaitMs = 2000
        const startTime = Date.now()
        let frameId: number | undefined
        let settled = false
        let cancelRestore: () => void = () => {}

        const finish = (position: false | { left: number; top: number; behavior: 'auto' }) => {
          if (settled) return
          settled = true
          if (frameId !== undefined) cancelAnimationFrame(frameId)
          if (cancelPendingRestore === cancelRestore) cancelPendingRestore = null
          resolve(position)
        }

        cancelRestore = () => finish(false)
        cancelPendingRestore = cancelRestore

        const check = () => {
          frameId = undefined
          const maxScrollable = Math.max(
            0,
            document.documentElement.scrollHeight - window.innerHeight
          )
          const waitedTooLong = Date.now() - startTime > maxWaitMs

          if (maxScrollable >= targetTop || waitedTooLong) {
            if (to.path === from.path && to.hash !== from.hash) restoreHomeChapterFocus(targetTop)
            finish({ left: targetLeft, top: targetTop, behavior: 'auto' })
            return
          }

          frameId = requestAnimationFrame(check)
        }

        frameId = requestAnimationFrame(check)
      })
    }
    if (
      isHomeSectionRoute(to) &&
      (to.path !== from.path || to.hash !== from.hash || to.fullPath === from.fullPath)
    ) {
      cancelPendingRestore = requestHomeSectionAnchor(to)
      return false
    }
    if (shouldPreserveIntraViewNavigation(to, from)) {
      return false
    }
    if (to.hash) {
      const deferred = resolveDeferredAnchor(to)
      const hash = deferred ?? to.hash
      const id = hash.slice(1)
      const focused = typeof document === 'undefined' ? null : document.activeElement
      if (
        to.path === from.path &&
        focused?.matches('[role="tab"][aria-selected="true"]') &&
        focused.getAttribute('aria-controls') === id
      ) {
        return false
      }
      if (deferred && typeof document !== 'undefined' && !document.getElementById(id)) {
        to.meta.onAnchorMounted = (element) => {
          if (element.id !== id) return
          delete to.meta.onAnchorMounted
          element.scrollIntoView({ behavior: smoothBehavior, block: 'start' })
        }
        return false
      }
      return { el: hash, behavior: smoothBehavior }
    }
    return { top: 0, behavior: smoothBehavior }
  }
}
const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: createScrollBehavior(),
})

if (import.meta.env.DEV) {
  router.addRoute({
    path: '/__journal/:page',
    component: () => import('@/features/journal/JournalPage.vue'),
    meta: { securityLevel: 'public', dataSensitivity: 'none' },
  })
}

// Vue Router follows a guard redirect before checking whether a newer navigation won.
let navigationId = 0
router.beforeEach(async (to, from) => {
  const id = ++navigationId
  const invalidContractResourceRedirect = resolveInvalidContractResourceRedirect(to)
  if (invalidContractResourceRedirect) return invalidContractResourceRedirect

  const securityLevel = resolveRouteSecurityLevel(to)
  const authLoadPolicy = resolveRouteAuthStoreLoadPolicy(to)
  const authStore = authLoadPolicy.load
    ? await ensureAuthStoreLoaded({ initialize: authLoadPolicy.initialize })
    : null
  if (id !== navigationId) return true

  let isAuthenticated = authStore?.isAuthenticated ?? false
  if (authStore && isAuthenticated && securityLevel !== 'public') {
    if (securityLevel === 'sensitive') {
      if (getRiskMode() === 'degraded') return buildSensitiveReauthRedirect(to)
      // Associate this check with the session that started it, even if the page loads later.
      to.meta.sensitiveSessionEpoch = captureAuthSessionSnapshot().epoch
    }

    try {
      const allowed = await authStore.ensureFreshAuthz(securityLevel)
      if (id !== navigationId) return true
      isAuthenticated = allowed && authStore.isAuthenticated
    } catch (error) {
      if (!(error instanceof ApiError) || !isRetryableSessionStatus(error.status)) throw error
      if (id !== navigationId) return true

      // Leaving an open settings form for the recovery page would discard unsaved fields.
      if (from.meta.securityLevel === 'sensitive') {
        useToastStore().warning(i18n.global.t('auth.sessionUnavailable.description'), undefined, {
          title: i18n.global.t('auth.sessionUnavailable.title'),
        })
        return false
      }
      return buildSessionUnavailableRedirect(to.fullPath)
    }
  }

  const unauthenticatedRedirect = resolveUnauthenticatedRouteRedirect({
    route: to,
    isAuthenticated,
    isInitialized: authStore?.isInitialized,
  })
  if (unauthenticatedRedirect) return unauthenticatedRedirect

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

router.afterEach((to, _from, failure) => {
  // Re-selecting the current route supersedes pending navigation but skips beforeEach.
  if (isNavigationFailure(failure, NavigationFailureType.duplicated)) navigationId++
  if (failure) return

  setCurrentSecurityLevel(
    to.meta.securityLevel ?? (to.meta.requiresAuth ? 'authenticated' : 'public')
  )
  syncRoutePageMeta(to, i18n.global)

  if (to.name === 'post-detail' && to.params['id']) {
    import('@/utils/cache/smartPrefetch').then(({ recordAccess }) => {
      recordAccess('post', String(to.params['id'])).catch(() => {})
    })
  } else if (to.name === 'author-detail' && to.params['id']) {
    import('@/utils/cache/smartPrefetch').then(({ recordAccess }) => {
      recordAccess('author', String(to.params['id'])).catch(() => {})
    })
  }
})

watchRoutePageMeta(router.currentRoute, i18n.global)

export default router
