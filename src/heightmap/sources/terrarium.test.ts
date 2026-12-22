import { describe, expect, it, vi } from 'vitest'
import { createMemoryStore, tileKey } from '../../cache/store'
import { CACHE_MAX_AGE_MS } from '../../cache/tuning'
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

describe('createTerrariumSource with the download cache', () => {
  /** A server whose tile x is x metres high everywhere, and which records the tiles asked for. */
  function server() {
    const fetched: number[] = []
    const deps: FetchDeps = {
      fetch: async (url) => {
        const x = Number(/\/(\d+)\/\d+\.png$/.exec(String(url))![1])
        fetched.push(x)
        return new Response(`tile ${x}`)
      },
      sleep: async () => {},
    }
    // The "PNG" is the text `tile x`: x metres is R 128, G x, B 0.
    const decodePng = vi.fn(async (png: Blob) => {
      const x = Number((await png.text()).split(' ')[1])
      if (Number.isNaN(x)) throw new Error('not a tile')
      return solid(128, x, 0)
    })
    return { deps, decodePng, fetched }
  }
  const heights = async (
    source: ReturnType<typeof createTerrariumSource>,
    xs: number[],
  ): Promise<Map<number, number>> => {
    const out = new Map<number, number>()
    await source.fetchTiles(
      xs.map((x) => tile(x)),
      (t, e) => out.set(t.x, e[0]),
    )
    return out
  }

  it('fetches each tile once, and a moved box only its new tiles', async () => {
    const cache = createMemoryStore()
    const s = server()
    const source = createTerrariumSource({ ...s, cache })
    const first = await heights(source, [1, 2, 3])
    expect(s.fetched.sort()).toEqual([1, 2, 3])
    expect(await cache.get(tileKey(10, 2, 7))).toBeInstanceOf(ArrayBuffer)

    // A second run, from another source object as a new run would make.
    const again = await heights(createTerrariumSource({ ...s, cache }), [1, 2, 3])
    expect(s.fetched).toHaveLength(3)
    // Decoded the same from the cache as from the network.
    expect(again).toEqual(first)
    expect(first.get(2)).toBe(2 * 256)

    // The tiles the cache holds, and each tile's size, from the cache or not.
    const moved = createTerrariumSource({ ...s, cache })
    expect(await moved.cachedTiles!([2, 3, 4].map((x) => tile(x)))).toBe(2)
    const sizes: [number, number, boolean][] = []
    await moved.fetchTiles(
      [2, 3, 4].map((x) => tile(x)),
      (t, _e, b) => sizes.push([t.x, b!.bytes, b!.cached]),
    )
    expect(s.fetched.sort()).toEqual([1, 2, 3, 4])
    expect(sizes.sort()).toEqual([
      [2, 6, true],
      [3, 6, true],
      [4, 6, false],
    ])
    expect(await createTerrariumSource({ ...s, cache: null }).cachedTiles!([tile(2)])).toBe(0)
  })

  it('fetches an expired tile again', async () => {
    let t = 0
    const cache = createMemoryStore({ now: () => t })
    const s = server()
    await heights(createTerrariumSource({ ...s, cache }), [1])
    t = CACHE_MAX_AGE_MS - 1
    await heights(createTerrariumSource({ ...s, cache }), [1])
    expect(s.fetched).toEqual([1])
    t += CACHE_MAX_AGE_MS + 1
    await heights(createTerrariumSource({ ...s, cache }), [1])
    expect(s.fetched).toEqual([1, 1])
  })

  it('keeps no tile that fails to decode, and fetches a damaged one again', async () => {
    const cache = createMemoryStore()
    const bad: FetchDeps = { fetch: async () => new Response('junk'), sleep: async () => {} }
    const s = server()
    const source = createTerrariumSource({ deps: bad, decodePng: s.decodePng, cache })
    await expect(heights(source, [1])).rejects.toMatchObject({ kind: 'invalid' })
    expect(await cache.get(tileKey(10, 1, 7))).toBeUndefined()

    await cache.put(tileKey(10, 5, 7), 'terrarium', new TextEncoder().encode('junk').buffer)
    const got = await heights(createTerrariumSource({ ...s, cache }), [5])
    expect(s.fetched).toEqual([5])
    expect(got.get(5)).toBe(5 * 256)
    expect(await cache.get(tileKey(10, 5, 7))).toBeInstanceOf(ArrayBuffer)
  })

  it('works without a cache', async () => {
    const s = server()
    const source = createTerrariumSource({ ...s, cache: null })
    await heights(source, [1])
    await heights(source, [1])
    expect(s.fetched).toEqual([1, 1])
  })
})
