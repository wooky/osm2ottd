import { describe, expect, it, vi } from 'vitest'
import { fromMercator, toMercator } from '../../geo/mercator'
import type { FetchDeps } from '../fetch'
import { mapGrid } from '../tiles'
import { cellBounds } from '../../cache/cells'
import { batchQuery } from '../../cache/cellFetch'
import { boxCells } from '../../cache/downloads'
import { createMemoryStore } from '../../cache/store'
import { fakeOverpass } from '../../test/fakeOverpass'
import {
  BYTES_PER_WAY,
  coastlineArea,
  COASTLINES,
  createOverpassSource,
  nearestQuery,
  needsConfirmation,
  OVERPASS_BUSY_MESSAGE,
  OVERPASS_RETRY_DELAYS_MS,
  OVERPASS_ENDPOINTS,
} from './overpass'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Deps whose fetch answers from `answer(query)` and records each query. */
function overpass(answer: (query: string) => Response) {
  const queries: string[] = []
  const fetch = vi.fn<FetchDeps['fetch']>(async (url, init) => {
    expect(OVERPASS_ENDPOINTS).toContain(url)
    expect(init?.method).toBe('POST')
    const query = new URLSearchParams(String(init?.body)).get('data')!
    queries.push(query)
    return answer(query)
  })
  const sleep = vi.fn<FetchDeps['sleep']>(async () => {})
  return { deps: { fetch, sleep }, queries, fetch, sleep }
}

const way = (...coords: [number, number][]) => ({
  type: 'way',
  id: 1,
  nodes: coords.map((_, i) => i),
  geometry: coords.map(([lat, lon]) => ({ lat, lon })),
})

/** A square map grid over `box`. */
function gridFor(
  width: 64 | 256,
  box: { west: number; east: number; north: number; south: number },
) {
  return mapGrid({ bounds: box, map: { width, height: width } })
}

describe('coastlineArea', () => {
  it('pads the box by two tiles', () => {
    const grid = gridFor(64, { west: 4, east: 5, north: 52.5, south: 51.9 })
    const r = toMercator(coastlineArea(grid))
    expect(r.left).toBeCloseTo(grid.rect.left - 2 * grid.tileWidth, 12)
    expect(r.right).toBeCloseTo(grid.rect.right + 2 * grid.tileWidth, 12)
    expect(r.top).toBeCloseTo(grid.rect.top - 2 * grid.tileHeight, 12)
    expect(r.bottom).toBeCloseTo(grid.rect.bottom + 2 * grid.tileHeight, 12)
  })

  it('keeps longitudes unwrapped across the antimeridian', () => {
    const rect = toMercator({ west: 178, east: 180, north: 1, south: -1 })
    const grid = mapGrid({ bounds: fromMercator(rect), map: { width: 64, height: 64 } })
    const area = coastlineArea(grid)
    expect(area.east).toBeGreaterThan(180)
    // Its cells are on both sides.
    const cells = boxCells(COASTLINES, area)
    expect(cells.some((c) => cellBounds(c).west < -179)).toBe(true)
    expect(cells.some((c) => cellBounds(c).east > 179)).toBe(true)
  })

  it('stays within the Mercator latitude limit', () => {
    const grid = gridFor(64, { west: 0, east: 1, north: 85.05, south: 84.5 })
    expect(coastlineArea(grid).north).toBeLessThanOrEqual(85.0511287798066)
  })
})

describe('queries', () => {
  it('asks for coastline geometry without tags, a cell at a time', () => {
    expect(batchQuery(COASTLINES, [{ level: 1, i: 104, j: 8 }])).toBe(
      '[out:json][timeout:180];way["natural"="coastline"](52,4,52.5,4.5);out skel geom;out count;',
    )
  })

  it('looks around a point', () => {
    expect(nearestQuery({ lat: 31.5, lng: 35.4 }, 20000)).toBe(
      '[out:json][timeout:90];way["natural"="coastline"](around:20000,31.5,35.4);out skel geom;',
    )
  })
})

describe('createOverpassSource', () => {
  // A 0.6° box: cells of a quarter degree.
  const grid = gridFor(64, { west: 4, east: 4.6, north: 52.6, south: 52 })
  const line = (id: number, ...coords: [number, number][]) => ({
    type: 'way' as const,
    id,
    geometry: coords.map(([lat, lon]) => ({ lat, lon })),
  })
  const world = {
    coastlines: [
      // Across two cells.
      line(1, [52.1, 4.1], [52.1, 4.4]),
      line(2, [52.4, 4.3], [52.45, 4.35]),
      // In a cell the box needs, but well outside the padded box.
      line(3, [52.7, 4.1], [52.72, 4.12]),
    ],
  }

  it('estimates the download from the way counts of the cells', async () => {
    const server = fakeOverpass(world)
    const estimate = await createOverpassSource({ deps: server.deps, cache: null }).estimate(grid)
    expect(server.dataBoxes).toEqual([])
    expect(server.countBoxes).toHaveLength(1)
    // Way 1 is counted in both its cells.
    expect(estimate.ways).toBe(4)
    expect(estimate.megabytes).toBeCloseTo((4 * BYTES_PER_WAY) / 1e6, 9)
    expect(estimate.cachedMegabytes).toBe(0)
    expect(estimate.cells.length).toBeGreaterThan(0)
    expect(needsConfirmation(estimate)).toBe(false)
    const big = { ...estimate, ways: 0, megabytes: 101, seconds: 10 }
    expect(needsConfirmation(big)).toBe(true)
    expect(needsConfirmation({ ...big, megabytes: 10, seconds: 121 })).toBe(true)
  })

  it('hands over each way in the padded box once, in one request', async () => {
    const server = fakeOverpass(world)
    const source = createOverpassSource({ deps: server.deps, cache: null })
    const estimate = await source.estimate(grid)
    const got: number[][] = []
    const progress: [number, number][] = []
    await source.fetchCoastlines(grid, estimate, (w) => got.push(w.map((p) => p.lng)), {
      onPiece: (done, total) => progress.push([done, total]),
    })
    expect(server.dataBoxes).toHaveLength(1)
    expect(got.sort()).toEqual([
      [4.1, 4.4],
      [4.3, 4.35],
    ])
    expect(progress).toEqual([
      [0, 1],
      [1, 1],
    ])
  })

  it('downloads nothing the second time, and counts the cache', async () => {
    const cache = createMemoryStore()
    const first = fakeOverpass(world)
    const one = createOverpassSource({ deps: first.deps, cache })
    await one.fetchCoastlines(grid, await one.estimate(grid), () => {})
    const again = fakeOverpass(world)
    const two = createOverpassSource({ deps: again.deps, cache })
    const estimate = await two.estimate(grid)
    let ways = 0
    await two.fetchCoastlines(grid, estimate, () => ways++)
    expect(again.queries).toEqual([])
    expect(estimate.ways).toBe(0)
    expect(estimate.cachedMegabytes).toBeGreaterThan(0)
    expect(ways).toBe(2)
  })

  it('tries a busy Overpass 3 times with exponential backoff, then shows the busy message', async () => {
    for (const status of [429, 502, 504]) {
      const o = overpass(() => new Response('busy', { status }))
      await expect(
        createOverpassSource({ deps: o.deps, cache: null }).estimate(grid),
      ).rejects.toMatchObject({ kind: 'busy', message: OVERPASS_BUSY_MESSAGE })
      expect(o.fetch).toHaveBeenCalledTimes(3 * OVERPASS_ENDPOINTS.length)
      expect(o.sleep.mock.calls.map(([ms]) => ms)).toEqual([...OVERPASS_RETRY_DELAYS_MS])
      expect(OVERPASS_RETRY_DELAYS_MS).toEqual([2000, 4000])
    }
  })

  it('carries on when a busy Overpass recovers', async () => {
    const answers = [new Response('', { status: 502 }), new Response('', { status: 429 })]
    const o = overpass(() => answers.shift() ?? json({ elements: [] }))
    await createOverpassSource({ deps: o.deps }).nearest({ lat: 0, lng: 0 }, 20000)
    expect(o.fetch).toHaveBeenCalledTimes(3)
  })

  it('retries other failures twice', async () => {
    const answers = [new TypeError('Failed to fetch'), new Response('', { status: 500 })]
    const o = overpass(() => {
      const next = answers.shift()
      if (next instanceof Error) throw next
      return next ?? json({ elements: [] })
    })
    await createOverpassSource({ deps: o.deps }).nearest({ lat: 0, lng: 0 }, 20000)
    expect(o.fetch).toHaveBeenCalledTimes(3)
  })

  it('reports a query the server gave up on', async () => {
    const o = overpass(() =>
      json({ elements: [], remark: 'runtime error: Query timed out in "query" at line 1' }),
    )
    await expect(
      createOverpassSource({ deps: o.deps, cache: null }).estimate(grid),
    ).rejects.toMatchObject({
      kind: 'invalid',
      message: expect.stringMatching(/too large.*timed out/),
    })
  })

  it('reports an answer that is not JSON', async () => {
    const o = overpass(() => new Response('<html>oops</html>'))
    await expect(
      createOverpassSource({ deps: o.deps, cache: null }).estimate(grid),
    ).rejects.toMatchObject({
      kind: 'invalid',
    })
  })

  it('returns the nearest coastline ways', async () => {
    const o = overpass(() => json({ elements: [way([31.6, 34.5], [31.7, 34.55])] }))
    const ways = await createOverpassSource({ deps: o.deps }).nearest(
      { lat: 31.5, lng: 35.4 },
      200000,
    )
    expect(o.queries).toEqual([nearestQuery({ lat: 31.5, lng: 35.4 }, 200000)])
    expect(ways).toEqual([
      [
        { lat: 31.6, lng: 34.5 },
        { lat: 31.7, lng: 34.55 },
      ],
    ])
  })
})
