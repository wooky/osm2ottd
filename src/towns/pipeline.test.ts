import { describe, expect, it, vi } from 'vitest'
import type { GenerateRequest } from '../generate/request'
import { findTowns, generateTowns, type TownDeps, type TownProgress } from './pipeline'
import type { OverpassLandUse } from './landuse'
import type { OverpassPlaceElement } from './places'
import type { CountedPiece, TownEstimate, TownSource } from './sources/overpass'

const request: GenerateRequest = {
  version: 1,
  bounds: { west: 5, east: 6, north: 52.5, south: 51.5 },
  projection: 'EPSG:3857',
  map: { width: 64, height: 64 },
  features: { towns: { includeVillages: false, englishNames: false } },
  accurateCoastlines: false,
  openttd: 16,
  startYear: 1950,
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

const piece: CountedPiece = {
  south: 51.5,
  west: 5,
  north: 52.5,
  east: 5.5,
  buildings: 9000,
  landUse: 1,
}

function source(opts: { places?: OverpassPlaceElement[]; estimate?: Partial<TownEstimate> } = {}) {
  const places = vi.fn<TownSource['places']>(async () => ({
    elements: opts.places ?? [utrecht, zeist],
  }))
  const count = vi.fn<TownSource['count']>(async (_pieces, o) => {
    o?.onPiece?.(1, 1)
    return {
      buildingPieces: [piece],
      landUsePieces: [piece],
      buildings: 9000,
      landUseAreas: 1,
      buildingMegabytes: 0.27,
      landUseMegabytes: 0.0016,
      ...opts.estimate,
    }
  })
  const s = {
    attribution: 'Town data: test',
    places,
    count,
    fetchBuildings: vi.fn<TownSource['fetchBuildings']>(async (pieces, onData, o) => {
      for (const p of pieces) {
        onData(csv, p)
        o?.onPiece?.(1, pieces.length)
      }
    }),
    fetchLandUse: vi.fn<TownSource['fetchLandUse']>(async (pieces, onData, o) => {
      for (const p of pieces) {
        onData(landUse, p)
        o?.onPiece?.(1, pieces.length)
      }
    }),
    survey: vi.fn<TownSource['survey']>(async (grid, villages, pieces, o) => {
      const found = await places(grid, villages, o?.signal)
      return { places: found, estimate: found.elements.length ? await count(pieces, o) : null }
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
    expect(s.places).toHaveBeenCalledWith(expect.anything(), false, undefined)
    expect(d.chooseLarge).not.toHaveBeenCalled()
    expect(s.fetchLandUse).not.toHaveBeenCalled()
    expect(r.sizing).toBe('buildings')
    expect(r.towns.map((t) => [t.name, t.city])).toEqual([
      ['Utrecht', true],
      ['Zeist', false],
    ])
    expect(r.towns[0].population).toBeGreaterThan(0)
    expect(r.towns[1].population).toBe(0)
    expect(r.fileName).toBe('osm2ottd-64x64-52.003_5.500-towns-ottd16.json')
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
    expect(s.places).toHaveBeenCalledWith(expect.anything(), true, undefined)
    expect(r.towns.map((t) => t.name)).toEqual(['Utrecht City', 'Bunnik'])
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

  it('writes the coordinates for the chosen version', async () => {
    const y = async (openttd: 15 | 16) =>
      JSON.parse((await generateTowns({ ...request, openttd }, deps(source()).deps)).json)[0].y
    expect(await y(15)).toBeCloseTo((await y(16)) + 1 / 63, 6)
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
