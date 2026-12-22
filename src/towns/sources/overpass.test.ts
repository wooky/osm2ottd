import { describe, expect, it, vi } from 'vitest'
import { cellBounds, cellName } from '../../cache/cells'
import { createMemoryStore } from '../../cache/store'
import { FINEST_LEVEL } from '../../cache/tuning'
import type { FetchDeps } from '../../heightmap/fetch'
import { OVERPASS_ENDPOINTS, OVERPASS_RETRY_DELAYS_MS } from '../../heightmap/sources/overpass'
import { fromMercator } from '../../geo/mercator'
import { mapGrid } from '../../heightmap/tiles'
import { fakeOverpass, type FakeBuilding, type FakeElement } from '../../test/fakeOverpass'
import { TileCounts } from '../buildings'
import {
  BYTES_PER_BUILDING,
  BYTES_PER_LAND_USE_AREA,
  createTownSource,
  MAX_CELL_BUILDINGS,
  needsConfirmation,
  TOWN_BUSY_MESSAGE,
} from './overpass'

/** A 0.38° × 0.28° box away from cell edges: cells of 1/8°, four by four. */
const grid = mapGrid({
  bounds: { west: 5.01, east: 5.39, north: 52.39, south: 52.11 },
  map: { width: 64, height: 64 },
})
/** The same box 0.15° east, which takes in one more column of cells. */
const nudged = mapGrid({
  bounds: { west: 5.16, east: 5.54, north: 52.39, south: 52.11 },
  map: { width: 64, height: 64 },
})

/** A building every 1/64° over the box and around it, off the cell edges: 64 a cell. */
const buildings: FakeBuilding[] = []
for (let i = 0; i < 40; i++) {
  for (let j = 0; j < 48; j++) {
    buildings.push({ lat: 52 + (i + 0.5) / 64, lon: 4.875 + (j + 0.5) / 64, building: 'house' })
  }
}

/** The buildings on a map. */
const onMap = (g: typeof grid) => {
  const a = fromMercator(g.rect)
  return buildings.filter(
    (b) => b.lat > a.south && b.lat < a.north && b.lon > a.west && b.lon < a.east,
  ).length
}

const square = (id: number, lat: number, lon: number, d: number, tags: Record<string, string>) => ({
  type: 'way' as const,
  id,
  tags,
  geometry: [
    { lat, lon },
    { lat, lon: lon + d },
    { lat: lat + d, lon: lon + d },
    { lat: lat + d, lon },
  ],
})

const places: FakeElement[] = [
  { type: 'node', id: 1, lat: 52.2, lon: 5.2, tags: { place: 'town', name: 'A' } },
  // An area across four cells, which arrives with each.
  square(2, 52.2, 5.2, 0.1, { place: 'village', name: 'B' }),
]
const landUse: FakeElement[] = [square(10, 52.112, 5.02, 0.01, { landuse: 'residential' })]
const world = { buildings, places, landUse }

describe('createTownSource', () => {
  it('fetches places in one request, each once, villages too', async () => {
    const server = fakeOverpass(world)
    const found = await createTownSource({ deps: server.deps, cache: null }).places(grid)
    expect(server.queries).toHaveLength(1)
    expect(server.queries[0]).toContain('nwr["place"~"^(city|town|village)$"]')
    expect(found.elements.map((e) => e.id).sort()).toEqual([1, 2])
  })

  it('asks for the cells on both sides of the antimeridian', async () => {
    const server = fakeOverpass({ places: [] })
    const across = mapGrid({
      bounds: { west: 179, east: 181, north: 1, south: -1 },
      map: { width: 64, height: 64 },
    })
    await createTownSource({ deps: server.deps, cache: null }).places(across)
    const wests = server.dataBoxes.flat().map((b) => b.west)
    expect(Math.min(...wests)).toBe(-180)
    expect(Math.max(...wests)).toBeGreaterThanOrEqual(179)
  })

  it('counts buildings and land use of every cell in one request', async () => {
    const server = fakeOverpass(world)
    const progress: [number, number][] = []
    const e = await createTownSource({ deps: server.deps, cache: null }).count(grid, {
      onPiece: (done, total) => progress.push([done, total]),
    })
    expect(server.countBoxes).toHaveLength(1)
    expect(server.countBoxes[0]).toHaveLength(32)
    expect(server.dataBoxes).toEqual([])
    expect(progress).toEqual([
      [0, 1],
      [1, 1],
    ])
    expect(e.buildingCells).toHaveLength(16)
    // The land-use area is in one cell; the empty ones aren't fetched.
    expect(e.landUseCells.map(cellName)).toEqual(['52,5/222'])
    expect(e.buildings).toBe(16 * 64)
    expect(e.buildingMegabytes).toBeCloseTo((e.buildings * BYTES_PER_BUILDING) / 1e6, 9)
    expect(e.landUseAreas).toBe(1)
    expect(e.landUseMegabytes).toBeCloseTo(BYTES_PER_LAND_USE_AREA / 1e6, 9)
    expect(e.buildingCachedMegabytes).toBe(0)
    expect(needsConfirmation(e)).toBe(false)
    expect(needsConfirmation({ ...e, buildingMegabytes: 101 })).toBe(true)
  })

  it('downloads a cell with too many buildings as its four children', async () => {
    /** A server counting buildings from `dense(box)`: too many, or one; land use, none. */
    const counting = (dense: (box: string) => boolean) =>
      vi.fn<FetchDeps['fetch']>(async (_url, init) => {
        const query = new URLSearchParams(String(init?.body)).get('data')!
        const parts = query.split('out count;').slice(0, -1)
        const total = (part: string) => {
          if (!part.includes('building')) return 0
          return dense(/\(([-\d.,]+)\)/.exec(part)![1]) ? MAX_CELL_BUILDINGS + 1 : 1
        }
        const elements = parts.map((p) => ({ type: 'count', tags: { total: String(total(p)) } }))
        return new Response(JSON.stringify({ elements }))
      })
    const sleep = async () => {}

    // The 1/8° cell at 52° N, 5° E is dense: its four 1/16° children are fetched instead.
    const fetch = counting((box) => box === '52,5,52.125,5.125')
    const e = await createTownSource({ deps: { fetch, sleep }, cache: null }).count(grid)
    expect(fetch).toHaveBeenCalledTimes(2)
    const names = e.buildingCells.map(cellName)
    expect(names).toHaveLength(15 + 4)
    expect(names.filter((n) => n.startsWith('52,5/222'))).toHaveLength(4)
    expect(names).not.toContain('52,5/222')

    // Splitting stops at the finest level.
    const always = counting(() => true)
    const finest = await createTownSource({ deps: { fetch: always, sleep }, cache: null }).count(
      grid,
    )
    expect(finest.buildingCells.every((c) => c.level === FINEST_LEVEL)).toBe(true)
    expect(finest.buildingCells).toHaveLength(16 * 4 ** (FINEST_LEVEL - 3))
  })

  it('downloads every building once, in one request, counted in its own cell', async () => {
    const server = fakeOverpass(world)
    const source = createTownSource({ deps: server.deps, cache: null })
    const estimate = await source.count(grid)
    const counts = new TileCounts(grid)
    let counted = 0
    await source.fetchBuildings(estimate, (csv, cell) => {
      counted += counts.addCsv(csv, cellBounds(cell))
    })
    expect(server.dataBoxes).toHaveLength(1)
    // Every building on the map, once.
    expect(counted).toBe(onMap(grid))
  })

  it('reuses the cache: the same box downloads nothing, a nudged one only its new column', async () => {
    const cache = createMemoryStore()
    const first = fakeOverpass(world)
    const one = createTownSource({ deps: first.deps, cache })
    await one.fetchBuildings(await one.count(grid), () => {})

    const again = fakeOverpass(world)
    const two = createTownSource({ deps: again.deps, cache })
    const same = await two.count(grid)
    await two.fetchBuildings(same, () => {})
    expect(again.dataBoxes).toEqual([])
    // The land-use counts are cached too; nothing is counted again.
    expect(again.countBoxes).toEqual([])
    expect(same.buildings).toBe(0)
    expect(same.buildingCachedMegabytes).toBeGreaterThan(0)

    const moved = fakeOverpass(world)
    const three = createTownSource({ deps: moved.deps, cache })
    const estimate = await three.count(nudged)
    // Three columns of four cells cached, one to download: 64 buildings a cell.
    expect(estimate.buildings).toBe(4 * 64)
    expect(estimate.buildingMegabytes).toBeCloseTo((4 * 64 * BYTES_PER_BUILDING) / 1e6)
    expect(estimate.buildingCachedMegabytes).toBeCloseTo(
      (same.buildingCachedMegabytes * 12) / 16,
      3,
    )
    expect(needsConfirmation({ ...estimate, buildingCachedMegabytes: 5000 })).toBe(false)
    const counts = new TileCounts(nudged)
    let counted = 0
    await three.fetchBuildings(estimate, (csv, cell) => {
      counted += counts.addCsv(csv, cellBounds(cell))
    })
    expect(moved.dataBoxes).toHaveLength(1)
    expect(moved.dataBoxes[0].map((b) => b.west)).toEqual([5.5, 5.5, 5.5, 5.5])
    expect(counted).toBe(onMap(nudged))
  })

  it('downloads a batch from the next server when one cuts it short', async () => {
    const server = fakeOverpass(world)
    const real = server.deps.fetch
    let calls = 0
    const fetch = vi.fn<FetchDeps['fetch']>(async (url, init) => {
      const res = await real(url, init)
      const text = await res.text()
      // The first data answer loses a row.
      if (calls++ === 1) return new Response(text.replace(/^[^\n]*\n/, ''))
      return new Response(text)
    })
    const source = createTownSource({ deps: { ...server.deps, fetch }, cache: null })
    const estimate = await source.count(grid)
    let rows = 0
    await source.fetchBuildings(estimate, (csv) => (rows += csv.split('\n').length - 1))
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(server.deps.sleep).not.toHaveBeenCalled()
    expect(rows).toBe(estimate.buildings)
  })

  it('hands over each land-use cell', async () => {
    const server = fakeOverpass(world)
    const source = createTownSource({ deps: server.deps, cache: null })
    const got: number[][] = []
    await source.fetchLandUse(await source.count(grid), (j) =>
      got.push(j.elements.map((e) => e.id)),
    )
    expect(got).toEqual([[10]])
  })

  it('reports a query the server gave up on', async () => {
    const o = vi.fn<FetchDeps['fetch']>(
      async () =>
        new Response(
          JSON.stringify({ elements: [], remark: 'runtime error: Query run out of memory' }),
        ),
    )
    await expect(
      createTownSource({ deps: { fetch: o, sleep: async () => {} }, cache: null }).places(grid),
    ).rejects.toMatchObject({
      kind: 'invalid',
      message: expect.stringMatching(/^Town data: .*memory/),
    })
  })

  it('retries a busy server, then shows the town data busy message', async () => {
    const fetch = vi.fn<FetchDeps['fetch']>(async () => new Response('', { status: 504 }))
    const sleep = vi.fn<FetchDeps['sleep']>(async () => {})
    await expect(
      createTownSource({ deps: { fetch, sleep }, cache: null }).count(grid),
    ).rejects.toMatchObject({ kind: 'busy', message: TOWN_BUSY_MESSAGE })
    expect(fetch).toHaveBeenCalledTimes(3 * OVERPASS_ENDPOINTS.length)
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([...OVERPASS_RETRY_DELAYS_MS])
  })

  it('reports retries and recovers', async () => {
    const server = fakeOverpass(world)
    const real = server.deps.fetch
    const answers = [new Response('', { status: 429 })]
    const fetch = vi.fn<FetchDeps['fetch']>(async (url, init) => answers.shift() ?? real(url, init))
    const onRetry = vi.fn()
    await createTownSource({ deps: { ...server.deps, fetch }, cache: null, onRetry }).places(grid)
    expect(onRetry).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'Town data', attempt: 1 }),
    )
  })

  it('stops when aborted', async () => {
    const controller = new AbortController()
    const server = fakeOverpass(world)
    const source = createTownSource({ deps: server.deps, cache: null })
    const estimate = await source.count(grid)
    controller.abort()
    const onData = vi.fn()
    await expect(
      source.fetchBuildings(estimate, onData, { signal: controller.signal }),
    ).rejects.toMatchObject({ kind: 'aborted' })
    expect(onData).not.toHaveBeenCalled()
  })
})
