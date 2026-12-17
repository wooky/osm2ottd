import { describe, expect, it, vi } from 'vitest'
import type { FetchDeps } from '../fetch'
import type { SourceTile } from '../tiles'
import {
  createTerrariumSource,
  TERRARIUM_ATTRIBUTION,
  TERRARIUM_CONCURRENCY,
  TERRARIUM_MAX_ZOOM,
  terrariumUrl,
} from './terrarium'

const PIXELS = 256 * 256

/** RGBA bytes for a tile whose every pixel is (r, g, b). */
function solid(r: number, g: number, b: number): Uint8Array {
  const out = new Uint8Array(PIXELS * 4)
  for (let i = 0; i < PIXELS; i++) out.set([r, g, b, 255], i * 4)
  return out
}

const tile = (x: number, y = 7, z = 10): SourceTile => ({ z, x, y, column: x })

describe('terrariumUrl', () => {
  it('uses the wrapped column', () => {
    expect(terrariumUrl({ z: 10, x: 525, y: 337 })).toBe(
      'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/10/525/337.png',
    )
  })
})

describe('createTerrariumSource', () => {
  it('describes itself', () => {
    const source = createTerrariumSource()
    expect(source.maxZoom).toBe(TERRARIUM_MAX_ZOOM)
    expect(source.attribution).toBe(TERRARIUM_ATTRIBUTION)
    expect(TERRARIUM_ATTRIBUTION).toMatch(/U\.S\. Geological Survey/)
    expect(TERRARIUM_ATTRIBUTION).toMatch(/resampled/)
  })

  it('downloads, decodes and hands over every tile', async () => {
    const urls: string[] = []
    const deps: FetchDeps = {
      fetch: async (url) => {
        urls.push(String(url))
        return new Response(new Blob([String(url)]))
      },
      sleep: async () => {},
    }
    // 1.5 m everywhere: R 128, G 1, B 128.
    const decodePng = vi.fn(async () => solid(128, 1, 128))
    const source = createTerrariumSource({ deps, decodePng })
    const got: [number, number][] = []
    await source.fetchTiles([tile(1), tile(2), tile(3)], (t, elevations) => {
      got.push([t.x, elevations[0]])
      expect(elevations.length).toBe(PIXELS)
    })
    expect(urls).toEqual([1, 2, 3].map((x) => terrariumUrl(tile(x))))
    expect(got.sort()).toEqual([
      [1, 384],
      [2, 384],
      [3, 384],
    ])
  })

  it(`downloads at most ${TERRARIUM_CONCURRENCY} tiles at once`, async () => {
    let running = 0
    let peak = 0
    const deps: FetchDeps = {
      fetch: async () => {
        running++
        peak = Math.max(peak, running)
        await new Promise((r) => setTimeout(r, 2))
        running--
        return new Response(new Blob(['png']))
      },
      sleep: async () => {},
    }
    const source = createTerrariumSource({ deps, decodePng: async () => solid(128, 0, 0) })
    const tiles = Array.from({ length: 20 }, (_, i) => tile(i))
    await source.fetchTiles(tiles, () => {})
    expect(peak).toBe(TERRARIUM_CONCURRENCY)
  })

  it('retries a failed tile twice, then fails the run naming the source', async () => {
    const fetch = vi.fn<FetchDeps['fetch']>(async () => new Response('', { status: 503 }))
    const sleep = vi.fn<FetchDeps['sleep']>(async () => {})
    const source = createTerrariumSource({
      deps: { fetch, sleep },
      decodePng: async () => solid(0, 0, 0),
    })
    await expect(source.fetchTiles([tile(1)], () => {})).rejects.toMatchObject({
      kind: 'http',
      message: 'Elevation data: the server answered 503.',
    })
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([500, 1000])
  })

  it('fails on a tile that cannot be decoded', async () => {
    const deps: FetchDeps = { fetch: async () => new Response('junk'), sleep: async () => {} }
    const source = createTerrariumSource({
      deps,
      decodePng: async () => {
        throw new Error('bad PNG')
      },
    })
    await expect(source.fetchTiles([tile(4, 5, 6)], () => {})).rejects.toMatchObject({
      kind: 'invalid',
      message: 'Elevation data: tile 6/4/5 could not be decoded (bad PNG).',
    })
  })

  it('fails on a tile of the wrong size', async () => {
    const deps: FetchDeps = { fetch: async () => new Response('png'), sleep: async () => {} }
    const source = createTerrariumSource({ deps, decodePng: async () => new Uint8Array(16) })
    await expect(source.fetchTiles([tile(1)], () => {})).rejects.toMatchObject({ kind: 'invalid' })
  })

  it('stops downloading when cancelled', async () => {
    const controller = new AbortController()
    const fetch = vi.fn<FetchDeps['fetch']>(async (_url, init) => {
      controller.abort()
      expect(init?.signal?.aborted).toBe(true)
      throw new DOMException('aborted', 'AbortError')
    })
    const source = createTerrariumSource({
      deps: { fetch, sleep: async () => {} },
      decodePng: async () => solid(0, 0, 0),
    })
    const tiles = Array.from({ length: 20 }, (_, i) => tile(i))
    await expect(source.fetchTiles(tiles, () => {}, controller.signal)).rejects.toMatchObject({
      kind: 'aborted',
    })
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(TERRARIUM_CONCURRENCY)
  })
})
