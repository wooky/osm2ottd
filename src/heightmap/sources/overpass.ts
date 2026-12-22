/**
 * OSM coastlines from the Overpass API (docs/heightmap/spec.md, "Coastline queries"), and the
 * Overpass requests every source makes.
 *
 * Coastlines come on the fixed world cells of the download cache (docs/caching/spec.md), so a
 * moved box reuses the cells it has. Requests run one at a time (Overpass gives each client only
 * a couple of slots), and each cell's ways are handed over as soon as it arrives.
 */
import { fromMercator, type Bounds, type LatLng } from '../../geo/mercator'
import {
  defaultFetchDeps,
  FetchError,
  fetchWithRetry,
  type FetchDeps,
  type RetryInfo,
} from '../fetch'
import type { MapGrid } from '../tiles'
import { fetchCells } from '../../cache/cellFetch'
import type { ByteProgress } from '../../cache/progress'
import type { Cell } from '../../cache/cells'
import { elementIn } from '../../cache/clip'
import { boxCells, JSON_HEADER, type CellDownload } from '../../cache/downloads'
import { defaultDownloadCache, queryKey, storeOf, type DownloadCache } from '../../cache/store'
import { surveyCells } from '../../cache/survey'
import { COARSEST_LEVELS } from '../../cache/tuning'

/**
 * Public Overpass servers with world coverage, no key and answers for browsers (CORS), tried in
 * this order (checked December 2026, policies from the OSM wiki's list of instances). VK Maps and
 * Private.coffee welcome use by any project. overpass.openstreetmap.fr (overpass-rust) is fast but
 * asks projects to stay under about 1,000 queries a day. overpass-api.de, the main instance, asks
 * websites and apps not to rely on it, so it comes last.
 */
export const OVERPASS_ENDPOINTS = [
  'https://maps.vk.com/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass-api.de/api/interpreter',
] as const
export const OVERPASS_ATTRIBUTION =
  'Coastline data © OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright), via the Overpass API.'
export const OVERPASS_BUSY_STATUSES = [429, 502, 504] as const
export const OVERPASS_BUSY_MESSAGE =
  'The OpenStreetMap coastline server is busy right now. Try again in a moment.'
/** Waits between rounds over every server: three rounds in all, with exponential backoff. */
export const OVERPASS_RETRY_DELAYS_MS = [2000, 4000] as const
const SOURCE = 'Coastline data'

/** Tiles of padding around the box, so coastlines just outside still give crossings. */
export const COASTLINE_PAD_TILES = 2

/**
 * Download cost per coastline way, measured on western Norway (December 2026): 30,684 ways,
 * about 53 MB without tags, 38 s.
 */
export const BYTES_PER_WAY = 1730
export const SECONDS_PER_WAY = 38 / 30684
/**
 * Above either, the player is asked before the download starts. Kept in Phase 9: a whole fjord box
 * (about 50–60 MB) stays below it. The server's queue time can't be estimated.
 */
export const CONFIRM_ABOVE_MB = 100
export const CONFIRM_ABOVE_SECONDS = 120

/** A query box in degrees, with longitudes in [-180, 180]. */
export interface QueryBox {
  south: number
  west: number
  north: number
  east: number
}

export interface CoastlineEstimate {
  /** Ways to download (the cached ones aren't counted). */
  ways: number
  megabytes: number
  seconds: number
  /** What the cache already holds. */
  cachedMegabytes: number
  /** The cells to fetch: cached, or to download with coastline in them. */
  cells: Cell[]
  /** The counts of the cells to download, by cell name. */
  counts: ReadonlyMap<string, number>
}

export function needsConfirmation(estimate: CoastlineEstimate): boolean {
  return estimate.megabytes > CONFIRM_ABOVE_MB || estimate.seconds > CONFIRM_ABOVE_SECONDS
}

/** Split [from, to] into at most `max`-sized equal steps. */
function split(from: number, to: number, max: number): [number, number][] {
  const n = Math.max(1, Math.ceil((to - from) / max - 1e-9))
  return Array.from({ length: n }, (_, i) => [
    from + ((to - from) * i) / n,
    i === n - 1 ? to : from + ((to - from) * (i + 1)) / n,
  ])
}

/**
 * The area coastlines are downloaded for: the box padded by `COASTLINE_PAD_TILES` (longitudes
 * unwrapped, latitudes within the Mercator world).
 */
export function coastlineArea(grid: MapGrid): Bounds {
  const padX = COASTLINE_PAD_TILES * grid.tileWidth
  const padY = COASTLINE_PAD_TILES * grid.tileHeight
  return fromMercator({
    left: grid.rect.left - padX,
    right: grid.rect.right + padX,
    top: Math.max(0, grid.rect.top - padY),
    bottom: Math.min(1, grid.rect.bottom + padY),
  })
}

/**
 * `bounds` (longitudes unwrapped, `west < east`) as query boxes: cut at ±180° into pieces within
 * the world, then into equal pieces of at most `maxDegrees` on each side. Ordered north to south,
 * then west to east.
 */
export function splitBounds(bounds: Bounds, maxDegrees: number): QueryBox[] {
  const pieces: QueryBox[] = []
  // North to south: split() steps down when given a negative size.
  for (const [north, south] of split(bounds.north, bounds.south, -maxDegrees)) {
    for (const [lngFrom, lngTo] of worldRanges(bounds)) {
      for (const [west, east] of split(lngFrom, lngTo, maxDegrees)) {
        pieces.push({ south, west, north, east })
      }
    }
  }
  return pieces
}

/** Longitude ranges within [-180, 180], one per world copy the unwrapped bounds touch. */
function worldRanges(bounds: Bounds): [number, number][] {
  const ranges: [number, number][] = []
  const firstCopy = Math.floor((bounds.west + 180) / 360)
  const lastCopy = Math.floor((bounds.east + 180) / 360 - 1e-12)
  for (let k = firstCopy; k <= lastCopy; k++) {
    const west = Math.max(bounds.west, -180 + 360 * k) - 360 * k
    const east = Math.min(bounds.east, 180 + 360 * k) - 360 * k
    if (east > west) ranges.push([west, east])
  }
  return ranges
}

export const fmt = (n: number) => String(Math.round(n * 1e7) / 1e7)
export const bbox = (b: QueryBox) =>
  `(${fmt(b.south)},${fmt(b.west)},${fmt(b.north)},${fmt(b.east)})`
const COASTLINE = 'way["natural"="coastline"]'

/** The coastline ways of a cell, with their points and no tags. */
export const COASTLINES: CellDownload = {
  name: 'coastlines',
  kind: 'coastlines.1',
  format: 'json',
  header: JSON_HEADER,
  statements: (b) => `${COASTLINE}${bbox(b)};`,
  output: 'out skel geom;',
  coarsest: COARSEST_LEVELS.coastlines,
}

export function nearestQuery(center: LatLng, radiusM: number): string {
  return `[out:json][timeout:90];${COASTLINE}(around:${Math.round(radiusM)},${fmt(center.lat)},${fmt(center.lng)});out skel geom;`
}

interface OverpassElement {
  type: string
  id: number
  geometry?: ({ lat: number; lon: number } | null)[]
  tags?: Record<string, string>
}

interface OverpassResponse {
  remark?: string
  elements?: OverpassElement[]
}

export interface CoastlineSource {
  readonly attribution: string
  /** Which cells the map's coastlines need, and how much of them is to download. */
  estimate(grid: MapGrid, signal?: AbortSignal): Promise<CoastlineEstimate>
  /**
   * Fetch the estimate's cells, calling `onWay` once for each coastline way that meets the
   * padded box (whatever cells it came in) and `onPiece` after each request.
   */
  fetchCoastlines(
    grid: MapGrid,
    estimate: CoastlineEstimate,
    onWay: (way: LatLng[]) => void,
    opts?: ByteProgress & { signal?: AbortSignal },
  ): Promise<void>
  /** Coastline ways within `radiusM` metres of `center`. */
  nearest(center: LatLng, radiusM: number, signal?: AbortSignal): Promise<LatLng[][]>
}

export interface OverpassRequestOptions {
  /** Name shown to the player, e.g. "Coastline data". */
  source: string
  busyMessage: string
  deps?: FetchDeps
  /** Servers to try, in order of preference; `OVERPASS_ENDPOINTS` by default. */
  endpoints?: readonly string[]
  /** Where answers are kept; the IndexedDB cache by default, none with null. */
  cache?: DownloadCache | null
  onRetry?: (info: RetryInfo) => void
  signal?: AbortSignal
}

/** The server that answered last, tried first next time. */
let lastGood: string | undefined

/** `endpoints`, starting from the one that answered last. */
function endpointOrder(endpoints: readonly string[]): string[] {
  const at = lastGood === undefined ? -1 : endpoints.indexOf(lastGood)
  return at <= 0 ? [...endpoints] : [...endpoints.slice(at), ...endpoints.slice(0, at)]
}

/** A failure another server could do better: busy, down, unreadable or cut short. */
function worthAnotherServer(e: FetchError): boolean {
  // 400 is a malformed query, which every server rejects.
  return e.kind !== 'aborted' && !(e.kind === 'http' && e.status === 400)
}

/**
 * POST `query` to Overpass and return the answer's text once `check` accepts it (it throws a
 * FetchError otherwise). An answer cached from an earlier run is used if `check` accepts it.
 *
 * The public servers are often busy or down, so a failure moves straight on to the next server in
 * `endpoints`, starting with the one that answered last. Only after every server has failed does
 * it wait, `OVERPASS_RETRY_DELAYS_MS` in turn, before going round again. The player is told about
 * each failure through `onRetry`, with a delay of 0 when the next server is tried at once.
 */
export async function overpassText(
  query: string,
  opts: OverpassRequestOptions,
  check: (text: string) => void = () => {},
): Promise<string> {
  const { source, signal } = opts
  const deps = opts.deps ?? defaultFetchDeps
  const cache = opts.cache === undefined ? defaultDownloadCache() : opts.cache
  const key = queryKey(query)
  const cancelled = () => new FetchError('The run was cancelled.', 'aborted', source)

  const cached = await cache?.get(key)
  if (typeof cached === 'string') {
    try {
      check(cached)
      return cached
    } catch {
      await cache?.delete(key)
    }
  }

  const order = endpointOrder(opts.endpoints ?? OVERPASS_ENDPOINTS)
  const rounds = OVERPASS_RETRY_DELAYS_MS.length + 1
  const attempts = rounds * order.length
  let attempt = 0
  for (let round = 0; ; round++) {
    let failure: FetchError | undefined
    for (let i = 0; i < order.length; i++) {
      attempt++
      try {
        const res = await fetchWithRetry(
          order[i],
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ data: query }).toString(),
          },
          {
            source,
            retryDelaysMs: [],
            busyStatuses: OVERPASS_BUSY_STATUSES,
            busyMessage: opts.busyMessage,
            signal,
            deps,
          },
        )
        let text: string
        try {
          text = await res.text()
        } catch {
          if (signal?.aborted) throw cancelled()
          throw new FetchError(`${source}: the answer was cut off.`, 'network', source)
        }
        check(text)
        lastGood = order[i]
        await cache?.put(key, 'query', text)
        return text
      } catch (e) {
        if (signal?.aborted) throw cancelled()
        if (!(e instanceof FetchError)) throw e
        if (!worthAnotherServer(e)) throw e
        failure = e
      }
      const last = i === order.length - 1
      if (last && round === rounds - 1) throw failure
      const delayMs = last ? OVERPASS_RETRY_DELAYS_MS[round] : 0
      opts.onRetry?.({ source, attempt, attempts, delayMs, error: failure })
      if (delayMs) {
        try {
          await deps.sleep(delayMs, signal)
        } catch {
          throw cancelled()
        }
      }
    }
  }
}

/**
 * `overpassText` for a JSON query, parsed. Overpass reports timeouts and memory limits as a
 * remark on an otherwise normal answer; those count as failures, and another server is tried.
 */
export async function overpassJson<T extends { remark?: string }>(
  query: string,
  opts: OverpassRequestOptions,
): Promise<T> {
  const { source } = opts
  let json: T | undefined
  await overpassText(query, opts, (text) => {
    try {
      json = JSON.parse(text) as T
    } catch {
      // A busy server sometimes answers 200 with an HTML error page.
      throw new FetchError(`${source}: the server's answer could not be read.`, 'invalid', source)
    }
    if (json.remark && /error/i.test(json.remark)) {
      throw new FetchError(
        `${source}: the query was too large for the server (${json.remark.trim()}).`,
        'invalid',
        source,
      )
    }
  })
  return json!
}

/** What a source passes on to every request it makes. */
export type OverpassSourceOptions = Pick<
  OverpassRequestOptions,
  'deps' | 'endpoints' | 'cache' | 'onRetry'
>

export function createOverpassSource(opts: OverpassSourceOptions = {}): CoastlineSource {
  const store = storeOf(opts.cache)
  const request = (signal?: AbortSignal): OverpassRequestOptions => ({
    ...opts,
    source: SOURCE,
    busyMessage: OVERPASS_BUSY_MESSAGE,
    signal,
  })
  const query = (q: string, signal?: AbortSignal) =>
    overpassJson<OverpassResponse>(q, request(signal))

  const toLatLng = (e: OverpassElement): LatLng[] =>
    e.geometry!.filter((g) => g !== null).map((g) => ({ lat: g.lat, lng: g.lon }))
  const ways = (json: OverpassResponse): LatLng[][] =>
    (json.elements ?? []).filter((e) => e.type === 'way' && e.geometry).map(toLatLng)

  return {
    attribution: OVERPASS_ATTRIBUTION,

    async estimate(grid, signal) {
      const [found] = await surveyCells(
        [{ download: COASTLINES, cells: boxCells(COASTLINES, coastlineArea(grid)) }],
        { store, request: request(signal) },
      )
      const n = found.count
      return {
        ways: n,
        megabytes: (n * BYTES_PER_WAY) / 1e6,
        seconds: n * SECONDS_PER_WAY,
        cachedMegabytes: found.cachedBytes / 1e6,
        cells: found.cells,
        counts: found.counts,
      }
    },

    async fetchCoastlines(grid, estimate, onWay, { signal, onPiece, onBytes } = {}) {
      const area = coastlineArea(grid)
      // A way in more than one cell's answer is handed over once.
      const seen = new Set<number>()
      await fetchCells(COASTLINES, estimate.cells, {
        store,
        request: request(signal),
        estimates: new Map([...estimate.counts].map(([c, n]) => [c, n * BYTES_PER_WAY])),
        onCell: ({ text }) => {
          for (const e of (JSON.parse(text) as OverpassResponse).elements ?? []) {
            if (e.type !== 'way' || !e.geometry || seen.has(e.id)) continue
            seen.add(e.id)
            if (elementIn(area, e)) onWay(toLatLng(e))
          }
        },
        onBatch: onPiece,
        onBytes,
      })
    },

    async nearest(center, radiusM, signal) {
      return ways(await query(nearestQuery(center, radiusM), signal))
    },
  }
}
