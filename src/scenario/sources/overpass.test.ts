import { describe, expect, it, vi } from 'vitest'
import { cellName, cellSize } from '../../cache/cells'
import { createMemoryStore } from '../../cache/store'
import type { FetchDeps } from '../../heightmap/fetch'
import { mapGrid } from '../../heightmap/tiles'
import { fakeOverpass, type FakeElement } from '../../test/fakeOverpass'
import { climateSiteKinds } from '../industryInput'
import {
  createScenarioSource,
  FORESTS,
  GREEN,
  industryStatements,
  INDUSTRIES,
  layersFor,
  ROAD_LAYERS,
  roadLayer,
  streetCells,
  WATER,
  ZONES,
} from './overpass'

/** A 0.38° × 0.28° box away from cell edges: cells of 1/8°, four by four. */
const grid = mapGrid({
  bounds: { west: 5.01, east: 5.39, north: 52.39, south: 52.11 },
  map: { width: 64, height: 64 },
})
const cell = { south: 52, west: 5, north: 53, east: 6 }

const way = (id: number, tags: Record<string, string>, lat: number, lon: number): FakeElement => ({
  type: 'way',
  id,
  tags,
  geometry: [
    { lat, lon },
    { lat: lat + 0.01, lon: lon + 0.01 },
  ],
})

const world = {
  roads: [
    way(1, { highway: 'primary' }, 52.2, 5.2),
    way(2, { highway: 'motorway_link' }, 52.3, 5.3),
    way(3, { highway: 'secondary' }, 52.2, 5.1),
    way(4, { highway: 'residential' }, 52.15, 5.15),
    way(5, { highway: 'service' }, 52.15, 5.15),
  ],
  water: [way(10, { waterway: 'river' }, 52.2, 5.2), way(11, { natural: 'water' }, 52.3, 5.1)],
  forests: [way(20, { landuse: 'forest' }, 52.27, 5.27)],
  zones: [way(30, { natural: 'sand' }, 52.27, 5.27)],
  green: [way(35, { leisure: 'park' }, 52.15, 5.3)],
  industries: [
    { type: 'node', id: 40, lat: 52.2, lon: 5.2, tags: { man_made: 'petroleum_well' } },
    way(41, { landuse: 'farmland' }, 52.3, 5.3),
  ],
}

const ids = (calls: { id: number }[][]) =>
  calls
    .flat()
    .map((e) => e.id)
    .sort((a, b) => a - b)

describe('downloads', () => {
  it('asks for each road layer’s classes with their links', () => {
    const major = roadLayer(ROAD_LAYERS[0], 'roads')
    expect(major.kind).toBe('roads.major.1')
    expect(major.statements(cell)).toBe(
      'way["highway"~"^(motorway|trunk|primary)(_link)?$"](52,5,53,6);',
    )
    expect(major.output).toBe('out body geom;')
    // Main roads and streets share a layer's cells.
    expect(roadLayer(ROAD_LAYERS[3], 'streets').kind).toBe('roads.minor.1')
    expect(layersFor(['primary', 'residential']).map((l) => l.id)).toEqual(['major', 'minor'])
    expect(layersFor(['tertiary']).map((l) => l.id)).toEqual(['tertiary'])
  })

  it('asks for river lines and every water area in one download', () => {
    const q = WATER.statements(cell)
    expect(q).toContain('way["waterway"~"^(river|canal)$"](52,5,53,6);')
    expect(q).toContain('wr["natural"="water"]["water"!~"^(canal|lagoon|moat)$"](52,5,53,6);')
    expect(q).toContain('wr["waterway"="riverbank"](52,5,53,6);')
    expect(WATER.output).toBe('out body geom;')
  })

  it('asks for forests, and the desert and rainforest areas', () => {
    expect(FORESTS.statements(cell)).toBe(
      '(wr["landuse"="forest"](52,5,53,6);wr["natural"="wood"](52,5,53,6););',
    )
    expect(ZONES.statements(cell)).toBe(
      '(wr["natural"~"^(desert|sand|dune|bare_rock|scree)$"](52,5,53,6);' +
        'wr["landcover"~"^(sand|bare_ground)$"](52,5,53,6);' +
        'wr["wetland"~"^(mangrove|swamp)$"](52,5,53,6););',
    )
  })

  it('asks for the green areas: farmland, grass and parks, wild green land', () => {
    expect(GREEN.kind).toBe('green.1')
    expect(GREEN.statements(cell)).toBe(
      '(wr["landuse"~"^(farmland|farmyard|meadow|orchard|vineyard|plantation|grass|village_green|' +
        'recreation_ground|allotments|cemetery)$"](52,5,53,6);' +
        'wr["leisure"~"^(park|garden|golf_course|pitch)$"](52,5,53,6);' +
        'wr["natural"~"^(grassland|heath|wetland)$"](52,5,53,6););',
    )
    expect(GREEN.output).toBe('out body geom;')
  })

  it('asks for each climate’s site kinds, and the industries download for all of them', () => {
    const temperate = industryStatements(climateSiteKinds('temperate'))
    expect(temperate).toContain(
      'nwr["landuse"="quarry"]["resource"~"coal|lignite|iron_ore"]{bbox};',
    )
    expect(temperate).toContain('nwr["man_made"="offshore_platform"]')
    expect(temperate).toContain('nwr["man_made"="works"]{bbox};')
    expect(temperate).toContain('wr["landuse"~"^(farmland|farmyard|meadow)$"]')
    expect(temperate).not.toContain('orchard')
    expect(temperate).not.toContain('forest')

    const arctic = industryStatements(climateSiteKinds('arctic'))
    expect(arctic).toContain('["resource"~"coal|lignite|gold"]')
    expect(arctic).toContain(
      'nwr["man_made"="works"]["product"~"oil|fuel|petroleum|paper|printing|newspapers|food|dairy|meat|beer"]',
    )
    expect(industryStatements(climateSiteKinds('toyland'))).toBe('')

    const all = INDUSTRIES.statements(cell)
    expect(all).not.toContain('{bbox}')
    for (const part of ['offshore_platform', 'water_works', 'orchard', 'gold', 'diamond']) {
      expect(all).toContain(part)
    }
  })
})

describe('createScenarioSource', () => {
  const everything = {
    roads: { includeSecondary: true },
    water: true,
    forests: true,
    zones: true,
    green: true,
    industries: true,
  }

  it('counts every wanted download in few requests, and asks nothing when nothing is wanted', async () => {
    const server = fakeOverpass(world)
    const source = createScenarioSource({ deps: server.deps, cache: null })
    const onPiece = vi.fn()
    const survey = await source.count(grid, everything, { onPiece })
    // 7 downloads of 16 cells, 80 counts a request.
    expect(server.queries).toHaveLength(2)
    expect(onPiece).toHaveBeenLastCalledWith(2, 2)
    // Each element is counted in every cell it touches; the fake's ways sit within one cell.
    expect(survey.counts).toEqual({
      roads: 3,
      water: 2,
      forests: 1,
      zones: 1,
      green: 1,
      industries: 2,
    })
    expect(survey.parts.roads?.map((p) => p.download.kind)).toEqual([
      'roads.major.1',
      'roads.secondary.1',
    ])
    // Only the cells holding something are kept: the two with water.
    expect(survey.parts.water?.[0].result.cells).toHaveLength(2)
    expect(cellSize(survey.parts.water![0].result.cells[0].level)).toBe(1 / 8)

    const none = await source.count(grid, {})
    expect(none.counts).toEqual({
      roads: 0,
      water: 0,
      forests: 0,
      zones: 0,
      green: 0,
      industries: 0,
    })
    expect(server.queries).toHaveLength(2)
  })

  it('hands each download’s elements to its callback', async () => {
    const server = fakeOverpass(world)
    const source = createScenarioSource({ deps: server.deps, cache: null })
    const survey = await source.count(grid, everything)
    const roads = vi.fn()
    const lines = vi.fn()
    const areas = vi.fn()
    const forests = vi.fn()
    const zones = vi.fn()
    const green = vi.fn()
    const industries = vi.fn()
    const onPiece = vi.fn()
    await source.fetchRoads(survey, roads, { onPiece })
    // Two layers, one request each: the second layer's requests add to the first's.
    expect(onPiece.mock.calls).toEqual([
      [0, 1],
      [1, 1],
      [1, 2],
      [2, 2],
    ])
    await source.fetchWater(survey, { lines, areas })
    await source.fetchForests(survey, forests)
    await source.fetchZones(survey, zones)
    await source.fetchGreen(survey, green)
    await source.fetchIndustries(survey, industries)
    expect(ids(roads.mock.calls.map((c) => c[0]))).toEqual([1, 2, 3])
    // Both sides of the water get every element and take their own.
    expect(ids(lines.mock.calls.map((c) => c[0]))).toEqual([10, 11])
    expect(ids(areas.mock.calls.map((c) => c[0]))).toEqual([10, 11])
    expect(ids(forests.mock.calls.map((c) => c[0]))).toEqual([20])
    expect(ids(zones.mock.calls.map((c) => c[0]))).toEqual([30])
    expect(ids(green.mock.calls.map((c) => c[0]))).toEqual([35])
    expect(ids(industries.mock.calls.map((c) => c[0]))).toEqual([40, 41])
  })

  it('fetches nothing for a download the survey didn’t want', async () => {
    const server = fakeOverpass(world)
    const source = createScenarioSource({ deps: server.deps, cache: null })
    const survey = await source.count(grid, { water: true })
    const onWays = vi.fn()
    await source.fetchRoads(survey, onWays)
    expect(onWays).not.toHaveBeenCalled()
    expect(server.queries).toHaveLength(1)
  })

  it('asks nothing about green land unless it is wanted (a box touching a dry region)', async () => {
    const server = fakeOverpass(world)
    const source = createScenarioSource({ deps: server.deps, cache: null })
    const survey = await source.count(grid, { ...everything, green: false })
    expect(survey.counts.green).toBe(0)
    expect(survey.parts.green).toBeUndefined()
    const green = vi.fn()
    await source.fetchGreen(survey, green)
    expect(green).not.toHaveBeenCalled()
    for (const q of server.queries) expect(q).not.toContain('"leisure"')
  })

  it('fetches the streets of each layer on the cells around the town boxes', async () => {
    const server = fakeOverpass(world)
    const source = createScenarioSource({ deps: server.deps, cache: null })
    const boxes = [{ south: 52.14, west: 5.14, north: 52.17, east: 5.17 }]
    const cells = streetCells(grid, boxes)
    expect(cells.map(cellName)).toEqual(['52,5/2212'])
    const onWays = vi.fn()
    await source.fetchStreets(grid, boxes, ['tertiary', 'residential'], onWays)
    expect(server.queries).toHaveLength(2) // the tertiary and minor layers
    expect(ids(onWays.mock.calls.map((c) => c[0]))).toEqual([4])
  })

  it('downloads nothing again from the cache, and only what a change adds', async () => {
    const cache = createMemoryStore()
    const server = fakeOverpass(world)
    const source = createScenarioSource({ deps: server.deps, cache })
    const fetchAll = async (wants: Parameters<typeof source.count>[1]) => {
      const survey = await source.count(grid, wants)
      const got = vi.fn()
      await source.fetchRoads(survey, got)
      await source.fetchWater(survey, { lines: got, areas: () => {} })
      await source.fetchForests(survey, got)
      await source.fetchZones(survey, got)
      await source.fetchGreen(survey, got)
      await source.fetchIndustries(survey, got)
      return { survey, ids: ids(got.mock.calls.map((c) => c[0])) }
    }
    const first = await fetchAll({ ...everything, roads: { includeSecondary: false } })
    const asked = server.queries.length
    expect(asked).toBeGreaterThan(1)

    // The same wants: no request at all, and the same elements.
    const again = await fetchAll({ ...everything, roads: { includeSecondary: false } })
    expect(server.queries).toHaveLength(asked)
    expect(again.ids).toEqual(first.ids)
    expect(again.survey.counts).toEqual({
      roads: 0,
      water: 0,
      forests: 0,
      zones: 0,
      green: 0,
      industries: 0,
    })
    expect(again.survey.cachedBytes.water).toBeGreaterThan(0)

    // Secondary roads: only their layer is counted and downloaded.
    await fetchAll(everything)
    const added = server.queries.slice(asked)
    expect(added).toHaveLength(2)
    for (const q of added) expect(q).toContain('"^(secondary)(_link)?$"')

    // Streets on the main road layer come from the roads' coarser cells.
    const before = server.queries.length
    await source.fetchStreets(
      grid,
      [{ south: 52.14, west: 5.14, north: 52.17, east: 5.17 }],
      ['primary'],
      () => {},
    )
    expect(server.queries).toHaveLength(before)
  })

  it('fails on an answer it can’t read', async () => {
    const fetch = vi.fn<FetchDeps['fetch']>(
      async () => new Response(JSON.stringify({ elements: [] })),
    )
    const source = createScenarioSource({
      deps: { fetch, sleep: vi.fn<FetchDeps['sleep']>(async () => {}) },
      cache: null,
    })
    await expect(source.count(grid, { forests: true })).rejects.toMatchObject({ kind: 'invalid' })
  })
})
