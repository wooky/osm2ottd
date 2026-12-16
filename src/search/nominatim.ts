/**
 * Place search through OSM's Nominatim service.
 *
 * Follows the usage policy (https://operations.osmfoundation.org/policies/nominatim/):
 * searches run only when the user submits (never as they type), at most one request per
 * second, and repeated queries are answered from a cache. The browser identifies the app
 * through the Referer header it sends with every request.
 */
import type { Bounds, LatLng } from '../geo/mercator'

export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search'
export const MIN_INTERVAL_MS = 1000
const MAX_RESULTS = 5

export interface Place {
  name: string
  /** What kind of place it is, e.g. "city", "county" or "river", when Nominatim says. */
  kind?: string
  center: LatLng
  bounds: Bounds
}

export class SearchError extends Error {}

/** The subset of Nominatim's jsonv2 result this app reads. */
interface NominatimResult {
  display_name: string
  addresstype?: string
  type?: string
  lat: string
  lon: string
  /** [south, north, west, east] as strings. */
  boundingbox: [string, string, string, string]
}

export function parseResult(r: NominatimResult): Place {
  const [south, north, west, east] = r.boundingbox.map(Number)
  const kind = r.addresstype ?? r.type
  return {
    name: r.display_name,
    ...(kind && { kind: kind.replaceAll('_', ' ') }),
    center: { lat: Number(r.lat), lng: Number(r.lon) },
    bounds: { north, south, east, west },
  }
}

export interface SearchDeps {
  fetch: typeof fetch
  now: () => number
  sleep: (ms: number) => Promise<void>
}

const defaultDeps: SearchDeps = {
  fetch: (...args) => fetch(...args),
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

export type SearchPlaces = (query: string) => Promise<Place[]>

/** Make a search function with its own rate limit and cache. */
export function createPlaceSearch(deps: SearchDeps = defaultDeps): SearchPlaces {
  const cache = new Map<string, Place[]>()
  let nextAllowedAt = 0

  return async (query) => {
    const q = query.trim()
    if (!q) return []
    const key = q.toLowerCase()
    const cached = cache.get(key)
    if (cached) return cached

    // Reserve the next slot before waiting, so overlapping calls queue up a second apart.
    const now = deps.now()
    const startAt = Math.max(now, nextAllowedAt)
    nextAllowedAt = startAt + MIN_INTERVAL_MS
    if (startAt > now) await deps.sleep(startAt - now)

    const url = new URL(NOMINATIM_URL)
    url.searchParams.set('q', q)
    url.searchParams.set('format', 'jsonv2')
    url.searchParams.set('limit', String(MAX_RESULTS))

    let response: Response
    try {
      response = await deps.fetch(url, { headers: { Accept: 'application/json' } })
    } catch {
      throw new SearchError('Search failed. Check your connection and try again.')
    }
    if (response.status === 429) {
      throw new SearchError('Too many searches. Wait a moment and try again.')
    }
    if (!response.ok) {
      throw new SearchError(`The search service returned an error (${response.status}).`)
    }

    const places = ((await response.json()) as NominatimResult[]).map(parseResult)
    cache.set(key, places)
    return places
  }
}

export const searchPlaces = createPlaceSearch()
