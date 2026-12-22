/// <reference types="node" />
/**
 * What the development sample scripts share (`samples.sample.ts`, `scenarios.sample.ts`): the
 * sample regions, a fetch that caches every download in `.samples/cache/`, and a small PNG
 * decoder. Not part of the app.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { unzlibSync } from 'fflate'
import { fromMercator, latToY, lngToX } from '../geo/mercator'
import { defaultFetchDeps, type FetchDeps } from '../heightmap/fetch'
import { OVERPASS_ENDPOINTS } from '../heightmap/sources/overpass'
import { setDefaultOverpassCache, type OverpassCache } from '../heightmap/sources/overpassCache'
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
const USER_AGENT = 'osm2ottd-samples/0.1 (development tool)'

const cacheFile = (url: string, body: string) =>
  `${CACHE}${createHash('sha1').update(url).update(body).digest('hex')}`

/**
 * Overpass answers on disk. Kept through the `OverpassCache` interface, which only stores answers
 * the request has checked, so a server's error page is never kept. Every server gives the same
 * answer, so entries are keyed by the main server's address, as older entries were.
 */
const overpassDiskCache: OverpassCache = {
  async get(query) {
    const file = cacheFile(OVERPASS_MAIN, new URLSearchParams({ data: query }).toString())
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined
  },
  async put(query, text) {
    mkdirSync(CACHE, { recursive: true })
    writeFileSync(cacheFile(OVERPASS_MAIN, new URLSearchParams({ data: query }).toString()), text)
  },
  async delete(query) {
    rmSync(cacheFile(OVERPASS_MAIN, new URLSearchParams({ data: query }).toString()), {
      force: true,
    })
  },
}
setDefaultOverpassCache(overpassDiskCache)

/** The size of an Overpass answer as served, from the cache; 0 if it isn't cached. */
export async function cachedOverpassBytes(query: string): Promise<number> {
  const text = await overpassDiskCache.get(query)
  return text === undefined ? 0 : new TextEncoder().encode(text).length
}

/**
 * Fetch that answers from the cache, or fetches and stores successful answers. Overpass requests
 * pass straight through: they are cached by `overpassDiskCache`.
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

/** Decodes an 8-bit, non-interlaced PNG (grey, RGB or RGBA) to RGBA. */
export function decodePng(bytes: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let width = 0
  let height = 0
  let colorType = 0
  const idat: Uint8Array[] = []
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    const data = bytes.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') {
      width = view.getUint32(at + 8)
      height = view.getUint32(at + 12)
      if (data[8] !== 8 || data[12] !== 0) throw new Error('Only 8-bit, non-interlaced PNGs')
      colorType = data[9]
    } else if (type === 'IDAT') idat.push(data)
    at += 12 + length
  }
  const channels = { 0: 1, 2: 3, 6: 4 }[colorType]
  if (!channels) throw new Error(`PNG colour type ${colorType} not supported`)
  const joined = new Uint8Array(idat.reduce((a, d) => a + d.length, 0))
  idat.reduce((at, d) => (joined.set(d, at), at + d.length), 0)
  const raw = unzlibSync(joined)
  const stride = width * channels
  const pixels = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? pixels[y * stride + x - channels] : 0
      const b = y > 0 ? pixels[(y - 1) * stride + x] : 0
      const c = x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels] : 0
      let predicted = 0
      if (filter === 1) predicted = a
      else if (filter === 2) predicted = b
      else if (filter === 3) predicted = (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]
        predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      pixels[y * stride + x] = (line[x] + predicted) & 0xff
    }
  }
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    for (let k = 0; k < 3; k++) rgba[i * 4 + k] = pixels[i * channels + (channels === 1 ? 0 : k)]
    rgba[i * 4 + 3] = channels === 4 ? pixels[i * channels + 3] : 255
  }
  return { width, height, rgba }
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
