import { describe, expect, it, vi } from 'vitest'
import type { GenerateRequest } from '../generate/request'
import { findTowns, generateTowns, type TownDeps, type TownProgress } from './pipeline'
import type { OverpassLandUse } from './landuse'
import type { OverpassPlaceElement } from './places'
import type { Cell } from '../cache/cells'
import { createMemoryStore, type DownloadCache } from '../cache/store'
import { fakeOverpass, type FakeBuilding } from '../test/fakeOverpass'
import { createTownSource, type TownEstimate, type TownSource } from './sources/overpass'

const request: GenerateRequest = {
  version: 1,
  bounds: { west: 5, east: 6, north: 52.5, south: 51.5 },
  projection: 'EPSG:3857',
  map: { width: 64, height: 64 },
  features: { towns: { includeVillages: false, englishNames: false } },
  accurateCoastlines: false,
  startYear: 1950,
  orientation: 0,
  climate: 'temperate',
  snowCoverage: 40,
}

const utrecht: OverpassPlaceElement = {
  type: 'node',
  id: 1,
  lat: 52.0,
  lon: 5.5,
  tags: { place: 'city', name: 'Utrecht', 'name:en': 'Utrecht City' },
}
const zeist: OverpassPlaceElement = {
  type: 'node',
  id: 2,
  lat: 52.2,
  lon: 5.8,
  tags: { place: 'town', name: 'Zeist' },
}

/** 9,000 houses in about 0.02° around Utrecht: a few dense tiles. */
const csv = Array.from({ length: 9000 }, (_, i) => {
  const lat = 52 + ((i % 97) / 97 - 0.5) * 0.02
  const lon = 5.5 + ((i % 89) / 89 - 0.5) * 0.02
  return `${lat}\t${lon}\thouse\t\t`
}).join('\n')

/** A residential area over the same spot. */
const landUse: OverpassLandUse = {
  elements: [
    {
      type: 'way',
      id: 10,
      tags: { landuse: 'residential' },
      geometry: [
        { lat: 52.03, lon: 5.47 },
        { lat: 52.03, lon: 5.53 },
        { lat: 51.97, lon: 5.53 },
        { lat: 51.97, lon: 5.47 },
      ],
    },
  ],
}

/** The 1° cells on either side of 52° N, which share the houses between them. */
const cells: Cell[] = [
  { level: 0, i: 51, j: 5 },
  { level: 0, i: 52, j: 5 },
]

function source(opts: { places?: OverpassPlaceElement[]; estimate?: Partial<TownEstimate> } = {}) {
  const places = vi.fn<TownSource['places']>(async () => ({
    elements: opts.places ?? [utrecht, zeist],
  }))
  const count = vi.fn<TownSource['count']>(async (_grid, o) => {
    o?.onPiece?.(1, 1)
    return {
      buildingCells: cells,
      landUseCells: cells,
      buildingCounts: new Map(),
      landUseCounts: new Map(),
      buildings: 9000,
      landUseAreas: 1,
      buildingMegabytes: 0.27,
      landUseMegabytes: 0.0016,
      buildingCachedMegabytes: 0,
      landUseCachedMegabytes: 0,
      ...opts.estimate,
    }
  })
  const s = {
    attribution: 'Town data: test',
    places,
    count,
    fetchBuildings: vi.fn<TownSource['fetchBuildings']>(async (estimate, onData, o) => {
      for (const c of estimate.buildingCells) onData(csv, c)
      o?.onPiece?.(1, 1)
    }),
    fetchLandUse: vi.fn<TownSource['fetchLandUse']>(async (estimate, onData, o) => {
      // Each cell's answer has the area that meets it: both have this one.
      for (const c of estimate.landUseCells) onData(landUse, c)
      o?.onPiece?.(1, 1)
    }),
  } satisfies TownSource
  return s
}

const large = { buildingMegabytes: 480, buildings: 16e6 }

function deps(s: TownSource, patch: Partial<TownDeps> = {}) {
  const progress: TownProgress[] = []
  const d: TownDeps = {
    source: s,
    chooseLarge: vi.fn(async () => 'buildings' as const),
    onProgress: (p) => progress.push(p),
    ...patch,
  }
  return { deps: d, progress }
}

describe('generateTowns', () => {
  it('sizes towns from their buildings and writes the file', async () => {
    const s = source()
    const { deps: d, progress } = deps(s)
    const r = await generateTowns(request, d)
    expect(s.places).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ signal: undefined }),
    )
    expect(d.chooseLarge).not.toHaveBeenCalled()
    expect(s.fetchLandUse).not.toHaveBeenCalled()
    expect(r.sizing).toBe('buildings')
    expect(r.towns.map((t) => [t.name, t.city])).toEqual([
      ['Utrecht', true],
      ['Zeist', false],
    ])
    expect(r.towns[0].population).toBeGreaterThan(0)
    expect(r.towns[1].population).toBe(0)
    expect(r.fileName).toBe('osm2ottd-64x64-52.003_5.500-towns.json')
    expect(JSON.parse(r.json).map((t: { osm: string }) => t.osm)).toEqual(['node/1', 'node/2'])
    expect(r.attribution).toEqual(['Town data: test'])
    expect([...new Set(progress.map((p) => p.stage))]).toEqual([
      'places',
      'count',
      'buildings',
      'towns',
      'write',
    ])
  })

  it('passes the name and village options on', async () => {
    const s = source({
      places: [utrecht, { ...zeist, id: 3, tags: { place: 'village', name: 'Bunnik' } }],
    })
    const r = await generateTowns(
      { ...request, features: { towns: { includeVillages: true, englishNames: true } } },
      deps(s).deps,
    )
    expect(r.towns.map((t) => t.name)).toEqual(['Utrecht City', 'Bunnik'])
  })

  it('drops villages when not asked for, counting nothing for villages alone', async () => {
    const s = source({ places: [{ ...zeist, id: 3, tags: { place: 'village', name: 'Bunnik' } }] })
    const r = await generateTowns(request, deps(s).deps)
    expect(r.towns).toEqual([])
    expect(s.count).not.toHaveBeenCalled()
  })

  it('finds nothing without places, and downloads no buildings', async () => {
    const s = source({ places: [] })
    const r = await generateTowns(request, deps(s).deps)
    expect(r.towns).toEqual([])
    expect(r.json).toBe('')
    expect(s.count).not.toHaveBeenCalled()
  })

  it('asks before a large download, and sizes from land use when told to', async () => {
    const s = source({ estimate: large })
    const chooseLarge = vi.fn(async () => 'land-use' as const)
    const { deps: d, progress } = deps(s, { chooseLarge })
    const r = await generateTowns(request, d)
    expect(chooseLarge).toHaveBeenCalledWith(expect.objectContaining({ buildings: 16e6 }))
    expect(s.fetchBuildings).not.toHaveBeenCalled()
    expect(r.sizing).toBe('land-use')
    expect(r.towns[0].population).toBeGreaterThan(0)
    expect(progress.some((p) => p.stage === 'land-use')).toBe(true)
  })

  it('makes places only when told to', async () => {
    const s = source({ estimate: large })
    const r = await generateTowns(request, deps(s, { chooseLarge: async () => 'places' }).deps)
    expect(s.fetchBuildings).not.toHaveBeenCalled()
    expect(s.fetchLandUse).not.toHaveBeenCalled()
    expect(r.sizing).toBe('places')
    expect(r.towns.map((t) => t.population)).toEqual([0, 0])
  })

  it('stops when the player cancels the large download', async () => {
    const s = source({ estimate: large })
    await expect(
      generateTowns(request, deps(s, { chooseLarge: async () => null }).deps),
    ).rejects.toMatchObject({ kind: 'aborted' })
    expect(s.fetchBuildings).not.toHaveBeenCalled()
  })

  it('stops when aborted during the download', async () => {
    const controller = new AbortController()
    const s = source()
    s.fetchBuildings.mockImplementation(async () => controller.abort())
    await expect(
      generateTowns(request, deps(s, { signal: controller.signal }).deps),
    ).rejects.toMatchObject({ kind: 'aborted' })
  })
})

describe('findTowns', () => {
  it('hands over the towns with each cell’s density and town, for the scenario', async () => {
    const r = await findTowns(request, deps(source()).deps)
    expect(r.towns.map((t) => t.name)).toEqual(['Utrecht', 'Zeist'])
    expect(r.tiles).toHaveLength(64 * 64)
    expect(r.owners).toHaveLength(64 * 64)
    const owned = [...r.owners!].filter((o) => o === 0).length
    expect(owned).toBe([...r.tiles!].filter((d) => d > 0).length) // Zeist has no tiles
  })

  it('has no land with places only', async () => {
    const s = source({ estimate: large })
    const r = await findTowns(request, deps(s, { chooseLarge: async () => 'places' }).deps)
    expect(r.towns).toHaveLength(2)
    expect(r.tiles).toBeUndefined()
    expect(r.owners).toBeUndefined()
  })
})

describe('generateTowns with the download cache', () => {
  /** Houses around Utrecht and Zeist. */
  const houses: FakeBuilding[] = []
  for (let i = 0; i < 60; i++) {
    for (let j = 0; j < 60; j++) {
      houses.push({ lat: 51.97 + i / 1000, lon: 5.47 + j / 1000, building: 'house' })
      if (i < 20 && j < 20)
        houses.push({ lat: 52.19 + i / 1000, lon: 5.79 + j / 1000, building: 'yes' })
    }
  }
  const world = { places: [utrecht, zeist], buildings: houses }
  const run = async (req: GenerateRequest, cache: DownloadCache) => {
    const server = fakeOverpass(world)
    const r = await generateTowns(req, deps(createTownSource({ deps: server.deps, cache })).deps)
    return { json: r.json, queries: server.queries }
  }
  const moved = (west: number, south: number, size: number): GenerateRequest => ({
    ...request,
    bounds: { west, east: west + size, south, north: south + size },
  })

  it('writes the same file whatever the cache holds, and downloads nothing the second time', async () => {
    const empty = await run(request, createMemoryStore())
    expect(JSON.parse(empty.json).length).toBe(2)

    const cache = createMemoryStore()
    // Coarser cells from a larger box, finer ones from a smaller one, and a neighbour's.
    for (const other of [moved(4, 50.5, 3), moved(5.45, 51.95, 0.1), moved(5.3, 51.7, 1)]) {
      await run(other, cache)
    }
    const filled = await run(request, cache)
    expect(filled.json).toBe(empty.json)
    expect(filled.queries.length).toBeLessThan(empty.queries.length)

    const again = await run(request, cache)
    expect(again.queries).toEqual([])
    expect(again.json).toBe(empty.json)
  })
})
