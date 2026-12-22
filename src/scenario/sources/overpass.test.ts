import { describe, expect, it, vi } from 'vitest'
import { xToLng, yToLat } from '../../geo/mercator'
import type { FetchDeps } from '../../heightmap/fetch'
import { mapGrid } from '../../heightmap/tiles'
import {
  atLeastATile,
  createScenarioSource,
  scenarioPieces,
  forestsQuery,
  industriesQuery,
  industryStatements,
  scenarioCountQuery,
  roadsQuery,
  streetsQuery,
  WATER_AREA_BATCH,
  waterAreasQuery,
  waterQuery,
  zonesQuery,
} from './overpass'

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })

const grid = mapGrid({
  bounds: { west: 5, east: 5.5, north: 52.3, south: 52 },
  map: { width: 64, height: 64 },
})
/** Bounds of `w × h` cells from cell (0, 0). */
const cells = (w: number, h: number) => ({
  minlat: yToLat(grid.rect.top + h * grid.tileHeight),
  maxlat: yToLat(grid.rect.top),
  minlon: xToLng(grid.rect.left),
  maxlon: xToLng(grid.rect.left + w * grid.tileWidth),
})

function overpass(answer: (query: string) => Response) {
  const queries: string[] = []
  const fetch = vi.fn<FetchDeps['fetch']>(async (_url, init) => {
    const query = new URLSearchParams(String(init?.body)).get('data')!
    queries.push(query)
    return answer(query)
  })
  return { deps: { fetch, sleep: vi.fn<FetchDeps['sleep']>(async () => {}) }, queries }
}

describe('water queries', () => {
  it('asks for river lines with geometry and areas as boxes', () => {
    const q = waterQuery({ south: 52, west: 5, north: 52.3, east: 5.5 })
    expect(q).toContain('way["waterway"~"^(river|canal)$"](52,5,52.3,5.5);')
    expect(q).toContain('out body geom;')
    expect(q).toContain('wr["natural"="water"]["water"!~"^(canal|lagoon|moat)$"](52,5,52.3,5.5);')
    expect(q).toMatch(/out ids bb;$/)
    expect(
      waterAreasQuery([
        { type: 'way', id: 1 },
        { type: 'relation', id: 2 },
        { type: 'way', id: 3 },
      ]),
    ).toBe('[out:json][timeout:180];(way(id:1,3);rel(id:2););out body geom;')
  })

  it('keeps areas at least a tile across', () => {
    expect(atLeastATile(cells(1.2, 3), grid)).toBe(true)
    expect(atLeastATile(cells(0.8, 3), grid)).toBe(false)
    expect(atLeastATile(cells(3, 0.5), grid)).toBe(false)
  })
})

describe('fetchWater', () => {
  it('downloads the large areas’ geometry, once each, in batches', async () => {
    const pieces = [...scenarioPieces(grid), ...scenarioPieces(grid)] // the same piece twice
    const many = Array.from({ length: WATER_AREA_BATCH + 1 }, (_, k) => ({
      type: 'way',
      id: 100 + k,
      bounds: cells(2, 2),
    }))
    const { deps, queries } = overpass((q) =>
      q.includes('out ids bb')
        ? json({
            elements: [
              { type: 'way', id: 1, nodes: [1, 2], tags: { waterway: 'river' }, geometry: [] },
              { type: 'way', id: 50, bounds: cells(0.5, 0.5) },
              { type: 'relation', id: 51, bounds: cells(5, 5) },
              ...many,
            ],
          })
        : json({ elements: [{ type: 'way', id: 100, tags: { natural: 'water' } }] }),
    )
    const areas = vi.fn()
    const lines = vi.fn()
    const progress = vi.fn()
    const counts = await createScenarioSource({ deps }).fetchWater(
      grid,
      pieces,
      { areas, lines },
      { onPiece: progress },
    )
    expect(counts).toEqual({
      areas: WATER_AREA_BATCH + 3,
      largeAreas: WATER_AREA_BATCH + 2,
      lines: 1,
    })
    // Piece 1: the boxes, then two batches; piece 2: the boxes only, everything seen already.
    expect(queries).toHaveLength(4)
    expect(queries[1]).toContain('rel(id:51);')
    expect(queries[1]).not.toMatch(/\b50\b/)
    expect(areas).toHaveBeenCalledTimes(2)
    expect(lines.mock.calls.map((c) => c[0].length)).toEqual([1, 0])
    expect(progress).toHaveBeenLastCalledWith(2, 2)
  })
})

describe('roads', () => {
  it('asks for main roads with their nodes, secondary roads when asked for', () => {
    const piece = { south: 52, west: 5, north: 52.3, east: 5.5 }
    expect(roadsQuery(piece, false)).toBe(
      '[out:json][timeout:180];way["highway"~"^(motorway|trunk|primary)(_link)?$"](52,5,52.3,5.5);out body geom;',
    )
    expect(roadsQuery(piece, true)).toContain('motorway|trunk|primary|secondary')
  })

  it('hands over each piece’s ways', async () => {
    const { deps, queries } = overpass(() =>
      json({ elements: [{ type: 'way', id: 1, tags: { highway: 'primary' } }] }),
    )
    const onWays = vi.fn()
    await createScenarioSource({ deps }).fetchRoads(scenarioPieces(grid), true, onWays)
    expect(queries).toHaveLength(1)
    expect(onWays).toHaveBeenCalledWith([{ type: 'way', id: 1, tags: { highway: 'primary' } }])
  })
})

describe('streets', () => {
  const box = (west: number) => ({ south: 52, west, north: 52.1, east: west + 0.1 })

  it('asks for each town box’s streets of the given classes in one query', () => {
    expect(streetsQuery([box(5), box(6)], ['primary', 'residential'])).toBe(
      '[out:json][timeout:180];(' +
        'way["highway"~"^(primary|residential)(_link)?$"](52,5,52.1,5.1);' +
        'way["highway"~"^(primary|residential)(_link)?$"](52,6,52.1,6.1);' +
        ');out body geom;',
    )
  })

  it('downloads the boxes in batches', async () => {
    const { deps, queries } = overpass(() => json({ elements: [] }))
    const boxes = Array.from({ length: 30 }, (_, k) => box(5 + k * 0.1))
    const onPiece = vi.fn()
    await createScenarioSource({ deps }).fetchStreets(boxes, ['primary'], () => {}, { onPiece })
    expect(queries).toHaveLength(2) // 25 and 5
    expect(onPiece).toHaveBeenLastCalledWith(2, 2)
  })
})

describe('forests', () => {
  it('asks for forest and wood areas with their tags and geometry', () => {
    expect(forestsQuery({ south: 52, west: 5, north: 52.3, east: 5.5 })).toBe(
      '[out:json][timeout:180];(wr["landuse"="forest"](52,5,52.3,5.5);wr["natural"="wood"](52,5,52.3,5.5););out body geom;',
    )
  })

  it('hands over each piece’s areas', async () => {
    const area = { type: 'way', id: 1, tags: { landuse: 'forest' } }
    const { deps, queries } = overpass(() => json({ elements: [area] }))
    const onAreas = vi.fn()
    await createScenarioSource({ deps }).fetchForests(scenarioPieces(grid), onAreas)
    expect(queries).toHaveLength(1)
    expect(onAreas).toHaveBeenCalledWith([area])
  })
})

describe('desert and rainforest', () => {
  it('asks for barren ground, mangroves and swamps with their geometry', () => {
    expect(zonesQuery({ south: 52, west: 5, north: 52.3, east: 5.5 })).toBe(
      '[out:json][timeout:180];(wr["natural"~"^(desert|sand|dune|bare_rock|scree)$"](52,5,52.3,5.5);' +
        'wr["landcover"~"^(sand|bare_ground)$"](52,5,52.3,5.5);' +
        'wr["wetland"~"^(mangrove|swamp)$"](52,5,52.3,5.5););out body geom;',
    )
  })

  it('hands over each piece’s areas, and counts them', async () => {
    const area = { type: 'way', id: 1, tags: { natural: 'sand' } }
    const { deps, queries } = overpass(() => json({ elements: [area] }))
    const onAreas = vi.fn()
    await createScenarioSource({ deps }).fetchZones(scenarioPieces(grid), onAreas)
    expect(queries).toHaveLength(1)
    expect(onAreas).toHaveBeenCalledWith([area])
    const query = scenarioCountQuery([{ south: 52, west: 5, north: 52.3, east: 5.5 }], {
      zones: true,
    })
    expect(query).toContain('wr["wetland"~"^(mangrove|swamp)$"](52,5,52.3,5.5););out count;')
  })
})

describe('industries', () => {
  const piece = { south: 52, west: 5, north: 52.3, east: 5.5 }

  it('asks for the kinds of the climate, with geometry', () => {
    const temperate = industriesQuery(piece, 'temperate')!
    expect(temperate).toMatch(/^\[out:json\]\[timeout:180\];\(.*\);out body geom;$/)
    expect(temperate).toContain(
      'nwr["landuse"="quarry"]["resource"~"coal|lignite|iron_ore"](52,5,52.3,5.5);',
    )
    expect(temperate).toContain('nwr["man_made"="offshore_platform"]')
    expect(temperate).toContain('nwr["man_made"="works"](52,5,52.3,5.5);')
    expect(temperate).toContain('wr["landuse"~"^(farmland|farmyard|meadow)$"]')
    expect(temperate).not.toContain('orchard')
    expect(temperate).not.toContain('water_works')
    expect(temperate).not.toContain('forest')

    const arctic = industryStatements('arctic')
    expect(arctic).toContain('["resource"~"coal|lignite|gold"]')
    expect(arctic).toContain(
      'nwr["man_made"="works"]["product"~"oil|fuel|petroleum|paper|printing|newspapers|food|dairy|meat|beer"]',
    )
    expect(arctic).not.toContain('offshore')

    const tropic = industryStatements('tropic')
    expect(tropic).toContain('wr["landuse"~"^(orchard|plantation)$"]')
    expect(tropic).toContain('nwr["man_made"="water_works"]')
    expect(tropic).not.toContain('"power"')

    expect(industriesQuery(piece, 'toyland')).toBeNull()
  })

  it('hands over each piece’s elements, and fetches nothing in toyland', async () => {
    const well = { type: 'node', id: 1, lat: 52.1, lon: 5.2, tags: { man_made: 'petroleum_well' } }
    const { deps, queries } = overpass(() => json({ elements: [well] }))
    const source = createScenarioSource({ deps })
    const onElements = vi.fn()
    await source.fetchIndustries(scenarioPieces(grid), 'temperate', onElements)
    expect(queries).toHaveLength(1)
    expect(onElements).toHaveBeenCalledWith([well])
    await source.fetchIndustries(scenarioPieces(grid), 'toyland', onElements)
    expect(queries).toHaveLength(1)
  })

  it('counts them, and nothing in toyland', () => {
    const q = scenarioCountQuery([piece], { industries: { climate: 'tropic' } })
    expect(q).toMatch(/\);out count;$/)
    expect(q).toContain('water_works')
    expect(scenarioCountQuery([piece], { industries: { climate: 'toyland' } })).toBe(
      '[out:json][timeout:180];',
    )
  })
})

describe('counting', () => {
  const pieces = [
    { south: 52, west: 5, north: 52.3, east: 5.5 },
    { south: 52, west: 5.5, north: 52.3, east: 6 },
  ]
  const count = (total: number) => ({ type: 'count', tags: { total: String(total) } })

  it('counts only what is asked for, piece by piece', () => {
    const q = scenarioCountQuery(pieces, { forests: true })
    expect(q).toBe(
      '[out:json][timeout:180];' +
        '(wr["landuse"="forest"](52,5,52.3,5.5);wr["natural"="wood"](52,5,52.3,5.5););out count;' +
        '(wr["landuse"="forest"](52,5.5,52.3,6);wr["natural"="wood"](52,5.5,52.3,6););out count;',
    )
    expect(scenarioCountQuery(pieces, { roads: { includeSecondary: true } })).toContain(
      'motorway|trunk|primary|secondary',
    )
  })

  it('adds the counts up, and asks nothing when nothing is to be counted', async () => {
    const { deps, queries } = overpass(() =>
      json({
        elements: [
          count(1),
          count(2),
          count(3),
          count(4),
          count(10),
          count(20),
          count(30),
          count(40),
        ],
      }),
    )
    const source = createScenarioSource({ deps })
    const kinds = { roads: { includeSecondary: false }, water: true, forests: true }
    expect(await source.count(pieces, kinds)).toEqual({
      roads: 11,
      waterAreas: 22,
      riverLines: 33,
      forests: 44,
      zones: 0,
      industries: 0,
    })
    expect(queries).toHaveLength(1)
    expect(await source.count(pieces, {})).toEqual({
      roads: 0,
      waterAreas: 0,
      riverLines: 0,
      forests: 0,
      zones: 0,
      industries: 0,
    })
    expect(queries).toHaveLength(1)
  })

  it('fails on an answer it can’t read', async () => {
    const { deps } = overpass(() => json({ elements: [count(1)] }))
    await expect(
      createScenarioSource({ deps }).count(pieces, { forests: true }),
    ).rejects.toMatchObject({ kind: 'invalid' })
  })
})
