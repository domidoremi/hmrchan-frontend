import {
  SITEMAP_COLLECTION_SOURCES,
  STATIC_SITEMAP_ENTRIES,
  createSitemapDetailEntries,
  mergeSitemapEntries,
  renderSitemap,
  type SitemapCollectionSource,
  type SitemapEntry,
} from '../src/edge/sitemap'
import { fetchEdgeMetadata, type EdgeMetadataEnv } from '../src/edge/metadataRequest'

type CollectionPage = {
  items: unknown[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function unwrapCollectionPage(payload: unknown): CollectionPage {
  let candidate = payload
  if (isRecord(payload) && 'data' in payload) {
    const data = payload['data']
    if (Array.isArray(data)) return { items: data }
    candidate = data
  }

  if (!isRecord(candidate) || !Array.isArray(candidate['items'])) {
    throw new Error('Sitemap collection response does not contain an items array')
  }
  return { items: candidate['items'] }
}

async function fetchCollectionPage(
  source: SitemapCollectionSource,
  env: EdgeMetadataEnv
): Promise<CollectionPage> {
  const response = await fetchEdgeMetadata(env, source.endpoint)
  if (!response.ok) {
    throw new Error(`Sitemap collection ${source.name} returned ${response.status}`)
  }
  return unwrapCollectionPage(response.data)
}

export async function onRequest(
  context: EventContext<EdgeMetadataEnv, string, unknown>
): Promise<Response> {
  if (context.request.method !== 'GET' && context.request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'GET, HEAD' },
    })
  }

  const results = await Promise.allSettled(
    SITEMAP_COLLECTION_SOURCES.map(async (source) => ({
      source,
      page: await fetchCollectionPage(source, context.env),
    }))
  )
  const detailEntries: SitemapEntry[] = []
  const degradedSources: string[] = []

  results.forEach((result, index) => {
    const source = SITEMAP_COLLECTION_SOURCES[index]
    if (!source) return
    if (result.status === 'rejected') {
      degradedSources.push(source.name)
      return
    }
    detailEntries.push(...createSitemapDetailEntries(source, result.value.page.items))
  })

  const body = renderSitemap(mergeSitemapEntries(STATIC_SITEMAP_ENTRIES, detailEntries))
  const headers = new Headers({
    'Cache-Control': 'public, max-age=900, s-maxage=3600, stale-if-error=86400',
    'Content-Type': 'application/xml; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Sitemap-Detail-Count': String(detailEntries.length),
  })
  if (degradedSources.length) {
    headers.set('X-Sitemap-Degraded-Sources', degradedSources.join(','))
  }

  return new Response(context.request.method === 'HEAD' ? null : body, { headers })
}
