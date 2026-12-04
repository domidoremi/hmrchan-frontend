import { describe, expect, it } from 'vitest'

import router from '../../../src/router'
import {
  DEFAULT_SAMPLE_DISCUSSION_ROUTE,
  DEFAULT_SAMPLE_POST_ROUTE,
  buildProfileSectionShellSelector,
  getAuthenticatedRouteDefinitions,
  getGuestBrowserRouteDefinitions,
  getManualRunnerProtectedRoutes,
  getReleaseRouteContractOverview,
  getSmokeRouteMatrix,
  validateReleaseRouteContract,
} from '../../../scripts/lib/release-route-contract.js'

const ROUTER_PATH_ALIAS: Record<string, string> = {
  '/favorites': '/profile/favorites',
}

function resolveRouterMeta(path: string) {
  const resolved = router.resolve(ROUTER_PATH_ALIAS[path] ?? path)
  return resolved.name
    ? {
        name: String(resolved.name),
        securityLevel: resolved.meta.securityLevel,
        dataSensitivity: resolved.meta.dataSensitivity,
      }
    : null
}

describe('release route contract', () => {
  it('validates the shared contract without drift', () => {
    expect(validateReleaseRouteContract()).toEqual([])
  })

  it('resolves sample route placeholders for smoke route matrices', () => {
    const matrix = getSmokeRouteMatrix({
      samplePostRoute: '/post/sample-post',
      sampleDiscussionRoute: '/community/discussions/sample-discussion',
    })

    expect(matrix.guest.some((route) => route.path === '/post/sample-post')).toBe(true)
    expect(
      matrix.auth.some((route) => route.path === '/community/discussions/sample-discussion')
    ).toBe(true)
  })

  it('uses the repository default sample detail routes when callers omit overrides', () => {
    const matrix = getSmokeRouteMatrix()

    expect(matrix.guest.some((route) => route.path === DEFAULT_SAMPLE_POST_ROUTE)).toBe(true)
    expect(matrix.auth.some((route) => route.path === DEFAULT_SAMPLE_DISCUSSION_ROUTE)).toBe(true)
  })

  it('keeps profile section routes aligned with section shell selectors', () => {
    const standaloneProfilePages = new Set([
      '/profile/security',
      '/profile/security-activity',
      '/profile/devices',
      '/profile/settings',
      '/profile/notifications',
    ])
    const routes = getAuthenticatedRouteDefinitions().filter((route) => route.sectionId)

    for (const route of routes) {
      if (standaloneProfilePages.has(route.path)) continue
      expect(route.shellSelector).toBe(buildProfileSectionShellSelector(route.sectionId!))
    }
  })

  it('keeps a single favorites redirect rule and excludes detail routes from manual runner coverage', () => {
    const authRoutes = getAuthenticatedRouteDefinitions()
    const favoritesRedirects = authRoutes.filter((route) => route.path === '/favorites')
    const manualRunnerRoutes = getManualRunnerProtectedRoutes()

    expect(favoritesRedirects).toHaveLength(1)
    expect(favoritesRedirects[0]?.expectedPath).toBe('/profile/favorites')
    expect(manualRunnerRoutes.some((route) => route.name === 'authenticated sample post')).toBe(
      false
    )
    expect(
      manualRunnerRoutes.some((route) => route.name === 'authenticated sample discussion')
    ).toBe(false)
  })

  it('tracks route coverage counts for smoke and manual runner consumers', () => {
    const overview = getReleaseRouteContractOverview()

    expect(overview.guestRouteCount).toBeGreaterThan(5)
    expect(overview.authRouteCount).toBeGreaterThan(10)
    expect(overview.manualRunnerRouteCount).toBeGreaterThan(10)
    expect(overview.detailReadinessRouteCount).toBe(2)
    expect(overview.productionReportRouteCount).toBeGreaterThan(10)
    expect(overview.riskTagCounts['authenticated']).toBeGreaterThan(10)
    expect(overview.riskTagCounts['public']).toBeGreaterThan(5)
  })

  it('keeps detail readiness aligned with lazy comments and discussion thread mounting', () => {
    const [postRoute, discussionRoute] = getAuthenticatedRouteDefinitions().filter((route) =>
      ['authenticated sample post', 'authenticated sample discussion'].includes(route.name)
    )

    expect(postRoute?.sampleDataPolicy).toBe('data-dependent')
    expect(discussionRoute?.sampleDataPolicy).toBe('data-dependent')
    expect(postRoute?.readinessSelectorsAll).toEqual([
      '.post-comments',
      '[data-testid="comment-thread-header"]',
    ])
    expect(postRoute?.readinessSelectorsAny).toEqual(['[data-testid="comment-composer"]'])
    expect(discussionRoute?.readinessSelectorsAll).toEqual([
      '.discussion-comments',
      '[data-testid="comment-thread-header"]',
    ])
    expect(discussionRoute?.readinessSelectorsAny).toEqual([
      '[data-testid="discussion-comment-composer"]',
    ])
  })

  it('marks step-up profile routes as sensitive for local audit skip logic', () => {
    const sensitiveRoutes = getAuthenticatedRouteDefinitions()
      .filter((route) => route.securityLevel === 'sensitive')
      .map((route) => route.path)

    expect(sensitiveRoutes).toEqual(
      expect.arrayContaining(['/profile/security', '/profile/settings'])
    )
  })

  it('keeps release auth route security metadata aligned with Vue Router', () => {
    const mismatches = getAuthenticatedRouteDefinitions()
      .filter((route) => !route.path.startsWith('__'))
      .flatMap((route) => {
        const meta = resolveRouterMeta(route.expectedPath ?? route.path)
        const expectedSecurityLevel = route.securityLevel ?? 'authenticated'
        if (!meta) return [`${route.path}:missing-router-route`]
        if (meta.securityLevel !== expectedSecurityLevel) {
          return [`${route.path}:security:${meta.securityLevel ?? 'missing'}`]
        }
        if (expectedSecurityLevel === 'sensitive' && meta.dataSensitivity !== 'security') {
          return [`${route.path}:sensitivity:${meta.dataSensitivity ?? 'missing'}`]
        }
        return []
      })

    expect(mismatches).toEqual([])
  })

  it('keeps release guest route security metadata aligned with Vue Router', () => {
    const mismatches = getGuestBrowserRouteDefinitions()
      .filter((route) => !route.path.startsWith('__'))
      .flatMap((route) => {
        const meta = resolveRouterMeta(route.path)
        if (!meta) return [`${route.path}:missing-router-route`]

        const expectsLoginRedirect = route.expectedPath === '/login'
        if (expectsLoginRedirect) {
          if (meta.securityLevel === 'public') return [`${route.path}:expected-protected-route`]
          return []
        }

        if (meta.securityLevel !== 'public') {
          return [`${route.path}:security:${meta.securityLevel ?? 'missing'}`]
        }
        if (meta.dataSensitivity !== 'none') {
          return [`${route.path}:sensitivity:${meta.dataSensitivity ?? 'missing'}`]
        }
        return []
      })

    expect(mismatches).toEqual([])
  })

  it('treats legacy devices and security-activity paths as security-center redirects', () => {
    const authRoutes = getAuthenticatedRouteDefinitions()
    const legacyDevices = authRoutes.find((route) => route.path === '/profile/devices')
    const legacyActivity = authRoutes.find((route) => route.path === '/profile/security-activity')
    const securityRoute = authRoutes.find((route) => route.path === '/profile/security')

    expect(securityRoute?.shellSelector).toBe('[data-testid="profile-security-page"]')
    expect(legacyDevices?.expectedPath).toBe('/profile/security#devices')
    expect(legacyActivity?.expectedPath).toBe('/profile/security#activity')
  })

  it('attaches risk tags and production-report flags to shared route definitions', () => {
    const guestRoute = getSmokeRouteMatrix().guest.find((route) => route.path === '/')
    const sensitiveAuthRoute = getAuthenticatedRouteDefinitions().find(
      (route) => route.path === '/profile/devices'
    )
    const detailRoute = getAuthenticatedRouteDefinitions().find(
      (route) => route.name === 'authenticated sample post'
    )

    expect(guestRoute?.riskTags).toEqual(expect.arrayContaining(['public', 'seo-critical']))
    expect(sensitiveAuthRoute?.riskTags).toEqual(
      expect.arrayContaining(['authenticated', 'sensitive', 'edge-critical'])
    )
    expect(sensitiveAuthRoute?.includeInProductionReport).toBe(true)
    expect(detailRoute?.includeInProductionReport).toBe(false)
  })
})
