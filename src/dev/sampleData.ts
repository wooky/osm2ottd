/// <reference types="node" />
/**
 * What the development sample scripts share (`samples.sample.ts`, `scenarios.sample.ts`): the
 * sample regions, a fetch that caches every download in `.samples/cache/`, and a small PNG
 * decoder. Not part of the app.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fromMercator, latToY, lngToX } from '../geo/mercator'
import { defaultFetchDeps, type FetchDeps } from '../heightmap/fetch'
export { decodePng } from '../heightmap/png'
import { OVERPASS_ENDPOINTS } from '../heightmap/sources/overpass'
import { cellName, type Cell } from '../cache/cells'
import { cellKey, queryKey, setDefaultDownloadCache } from '../cache/store'
import { createDiskStore, requestFile } from './diskStore'
import { createAriditySource } from '../scenario/sources/aridity'
import type { MapSize } from '../state/mapSize'

export interface Region {
  id: string
  name: string
  lat: number
  lon: number
  /** Side of the square box, in km. */
  km: number
}

export const REGIONS: Region[] = [
  {
    id: 'nl',
    name: 'Utrecht and Amersfoort (dense, typed buildings, polders)',
    lat: 52.13,
    lon: 5.25,
    km: 40,
  },
  { id: 'cluj', name: 'Cluj-Napoca (mostly untyped buildings)', lat: 46.77, lon: 23.6, km: 30 },
  { id: 'alps', name: 'Innsbruck (towns in an Alpine valley)', lat: 47.27, lon: 11.4, km: 40 },
  { id: 'hk', name: 'Hong Kong (high-rise)', lat: 22.33, lon: 114.17, km: 30 },
  {
    id: 'vegas',
    name: 'Las Vegas (desert mapped as sand and rock, for sub-tropical)',
    lat: 36.15,
    lon: -115.15,
    km: 40,
  },
]
export const SIZES: MapSize[] = [256, 1024, 2048]

export const ROOT = new URL('../../.samples/', import.meta.url).pathname
const CACHE = `${ROOT}cache/`
const OVERPASS_MAIN = 'https://overpass-api.de/api/interpreter'
/** Overpass rejects Node's default User-Agent. */
export const USER_AGENT = 'osm2ottd-samples/0.1 (development tool)'

const cacheFile = (url: string, body: string) => requestFile(CACHE, url, body)

/**
 * Downloads on disk, through the `DownloadCache` interface, which only stores answers the request
 * has checked, so a server's error page is never kept. Every server gives the same answer, so
 * queries are filed under the main server's address, as older entries were.
 */
const diskCache = createDiskStore(CACHE, OVERPASS_MAIN)
setDefaultDownloadCache(diskCache)

/** The bytes of a download's cells in the cache. */
export async function cachedCellBytes(kind: string, cells: readonly Cell[]): Promise<number> {
  const rows = await diskCache.rows(cells.map((c) => cellKey(kind, cellName(c))))
  return rows.reduce((a, r) => a + r.size, 0)
}

/** The size of an Overpass answer as served, from the cache; 0 if it isn't cached. */
export async function cachedOverpassBytes(query: string): Promise<number> {
  const [row] = await diskCache.rows([queryKey(query)])
  return row?.size ?? 0
}

/**
 * Fetch that answers from the cache, or fetches and stores successful answers. Overpass requests
 * pass straight through: they are cached by `diskCache`.
 */
export const cachedDeps: FetchDeps = {
  ...defaultFetchDeps,
  fetch: async (input, init) => {
    const url = String(input)
    const overpass = (OVERPASS_ENDPOINTS as readonly string[]).includes(url)
    const file = cacheFile(url, String(init?.body ?? ''))
    if (!overpass && existsSync(file)) return new Response(readFileSync(file))
    const res = await fetch(url, {
      ...init,
      headers: { ...(init?.headers as Record<string, string>), 'User-Agent': USER_AGENT },
    })
    if (!res.ok || overpass) return res
    const bytes = new Uint8Array(await res.arrayBuffer())
    mkdirSync(CACHE, { recursive: true })
    writeFileSync(file, bytes)
    return new Response(bytes, { status: res.status, headers: res.headers })
  },
}

/** The dry-region grid, read from the repo rather than fetched. */
export function diskAridity() {
  const file = new URL('../scenario/data/aridity.png', import.meta.url).pathname
  return createAriditySource({ read: async () => new Uint8Array(readFileSync(file)) })
}

/** A square box of `km` around the centre, square in Mercator so square maps have square tiles. */
export function regionBounds(r: Region) {
  const side = (r.km * 1000) / (40_075_016.686 * Math.cos((r.lat * Math.PI) / 180))
  const x = lngToX(r.lon)
  const y = latToY(r.lat)
  return fromMercator({
    left: x - side / 2,
    right: x + side / 2,
    top: y - side / 2,
    bottom: y + side / 2,
  })
}
